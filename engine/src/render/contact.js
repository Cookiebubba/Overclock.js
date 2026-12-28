import {REVISION,UnsignedByteType} from "../../node_modules/three/build/three.webgpu.js"
import GTAONode from "../../node_modules/three/examples/jsm/tsl/display/GTAONode.js"
import {contactDepth} from './contact-depth.js'
import {contactIntegral,plainContact} from './contact-integral.js'
import {Fn,If,texture,uv,vec2,vec4,float,rtt,isBackgroundDepth,getViewPosition,projectionDepth,mix,smoothstep} from "../../node_modules/three/build/three.tsl.js"

export function contactMode(profile,request,post){
  if(REVISION!=='187'||request==='separate')return null
  if(['compare','full','inline','reference'].includes(request))return request
  return !request&&!post&&profile?.tier==='unified'&&profile.vendor==='apple'&&
    !profile.isFallbackAdapter?'inline':null
}

export const contactRadius=.845

// Physical radii and view depth in metres. Zero strength disables the
// near contribution without a discontinuity at the end of the range.
export function closeContact(value){
  if(value==null||value==='off')return null
  if(value==='on')value={}
  if(typeof value!=='object'||Array.isArray(value))throw RangeError('Invalid close contact')
  for(const key of Object.keys(value))if(!['radius','reach','strength'].includes(key))
    throw RangeError('Unknown close contact setting '+key)
  const {radius=.05,reach=7.5,strength=.58}=value
  if(!Number.isFinite(radius)||radius<.0001||radius>contactRadius||
     !Number.isFinite(reach)||reach<.0001||!Number.isFinite(Math.fround(reach))||!Number.isFinite(strength)||strength<0||strength>1)
    throw RangeError('Invalid close contact radius, reach or strength')
  return Object.freeze({radius,reach,strength})
}

// The depth already has the requested pixel count. GTAO's own
// resolutionScale reduces *relative to depth* and changes its sampling.
export class SceneContact extends GTAONode{
  constructor(depth,camera,input){
    super(depth,null,camera)
    this.inputTarget=input
    this.reference=false
    this.thin=this.thinned=null
  }
  // The far samples of the pass of its own from thinned copies of the depth.
  thinOut(renderer){
    this.thin=contactDepth(renderer)
    this.thinned=texture(this.thin.map)
  }
  // A fixed metre-scale disk misses centimetre crevices near the
  // camera. Keep the sample count. Contract the disk at each receiver
  // and restore the original support by the authored distance.
  focus({radius,reach}){
    const depth=projectionDepth(this.depthNode.sample(uv()).r,this._cameraNear,this._cameraFar)
    const z=getViewPosition(uv(),depth,this._cameraProjectionMatrixInverse).z.negate()
    const blend=smoothstep(0,reach,z)
    this.radius=mix(radius,this.radius,blend)
    this.thickness=this.thickness.min(this.radius)
    return blend
  }
  // The same integral in the form that takes less work, where the camera
  // allows it. With `reference` the pass of its own stays as Three has it.
  setup(builder){
    const result=super.setup(builder),whole=this._ao
    this.integral=thinned=>plainContact(this,builder.renderer)?contactIntegral(this,thinned):whole()
    this._ao=()=>this.reference?whole():this.integral(this.thinned)
    this._material.fragmentNode=this._ao()
    return result
  }
  setSize(width,height){
    const input=this.inputTarget
    super.setSize(input?.width??width,input?.height??height)
  }
  updateBefore(frame){
    if(this.thin&&plainContact(this,frame.renderer)&&this.thin.update(this.depthNode.value))this.thinned.value=this.thin.map
    super.updateBefore(frame)
  }
  dispose(){
    this.thin?.dispose()
    super.dispose()
  }
}

// The inline graph skips r187's GTAONode.updateBefore. Give it the
// same phase as the ordinary pass with temporal filtering disabled.
// setSize updates both the resolution and the depth sampling mode.
export function sizeContact(reference,width,height){
  reference.setSize(width,height)
  reference._temporalOffset.value=1
  reference._temporalDirection.value=0
}

// GTAO setup builds the integral as a full-screen material.
// Evaluate it in the grade. Its discard on clear depth
// must never run for a sky fragment in the combined pass.
export function inlineContact(reference){
  return Fn(builder=>{
    reference.setup(builder)
    const value=reference.integral?.()??reference._material.fragmentNode
    // r187 assigns the sampler on first use. GTAO includes a depth
    // gather so register it here too. A quarter texel towards +xy
    // puts this pixel safely in the fourth component, even at edges.
    const at=uv().add(vec2(.25).div(reference._resolution))
    const z=reference.depthNode.gather().sample(at).w.toVar()
    const visibility=float(1).toVar()
    If(isBackgroundDepth(z).not(),()=>{
      visibility.assign(value.r.mul(255).round().div(255))
    })
    return visibility
  })()
}

// Optional side-by-side channel comparison in one GPU pass on the same
// input depth. Only the diagnostic path allocates or reads back a target.
export function compareContact(renderer,reference,integral,input){
  const pair=rtt(vec4(reference,integral,0,1),input?1:null,input?1:null,{depthBuffer:false,type:UnsignedByteType})
  const read=async()=>{
    const t=pair.renderTarget,{width,height}=t
    const bytes=await renderer.readRenderTargetPixelsAsync(t,0,0,width,height)
    let changed=0,aboveOne=0,peak=0,delta=0,shaded=0
    if(bytes.length!==width*height*4)throw Error('Bad contact readback')
    for(let i=0;i<bytes.length;i+=4){
      const d=Math.abs(bytes[i]-bytes[i+1])
      if(d>0)changed++
      if(d>1)aboveOne++
      if(bytes[i]<254)shaded++
      peak=Math.max(peak,d)
      delta+=d
    }
    return {width,height,changed,aboveOne,peak,mean:delta/(width*height),shaded}
  }
  return {node:pair.r,read,resize:()=>{if(input)pair.setSize(input.width,input.height)},dispose:()=>pair.dispose()}
}
