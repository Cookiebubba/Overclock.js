import {HalfFloatType} from "../../node_modules/three/build/three.webgpu.js"
import {Fn,If,nodeObject,rtt,vec3,vec4,uv} from "../../node_modules/three/build/three.tsl.js"
import BloomNode from "../../node_modules/three/examples/jsm/tsl/display/BloomNode.js"
import {fxaa} from "../../node_modules/three/examples/jsm/tsl/display/FXAANode.js"
import {steppedGlow} from './glow.js'

// Only the final fullscreen triangle is presented directly. The actual
// scene, mirrors and shadow maps own their depth and sample settings.
export function presentation(mode){
  const stock=mode==='stock'
  return {depth:stock,antialias:stock}
}
export function postProfile(profile,mode){
  const apple=profile?.tier==='unified'&&profile.vendor==='apple'&&!profile.isFallbackAdapter
  // steps: the bloom in one pass (glow.js). Not measured on Apple's yet, which
  // keep the form that was. Every named mode but `steps` is a form to compare with.
  return {lean:mode!=='stock',paired:mode==='paired'||(!mode&&apple),steps:mode==='steps'||(!mode&&!apple)}
}

export function blurKernel(radius,paired){
  if(!Number.isInteger(radius)||radius<2||radius>32||radius%2)throw RangeError('Invalid blur radius')
  const sigma=radius/3
  const weight=i=>.39894*Math.exp(-.5*i*i/(sigma*sigma))/sigma
  const taps=[]
  for(let i=0;i<radius;i+=paired?2:1){
    const a=weight(i)*(i===0?.5:1),b=paired?weight(i+1):0
    taps.push({offset:i+b/(a+b),weight:a+b})
  }
  return taps
}

// All five levels must have at least one pixel on a small canvas.
class SceneBloom extends BloomNode{
  setSize(width,height){
    const min=Math.ceil(2**(this._nMips-1)/this.getResolutionScale())
    super.setSize(Math.max(width,min),Math.max(height,min))
  }
}

class PairedBloom extends SceneBloom{
  // Keep Three's stage ordering, ping-pong targets, colour management
  // and uniforms. Specialize just the separable fragment expression.
  _getSeparableBlurMaterial(sharedContext,radius){
    const mat=super._getSeparableBlurMaterial(sharedContext,radius)
    const {colorTexture:map,direction,invSize}=mat
    const fragment=Fn(()=>{
      const sum=vec3(0).toVar(),coord=uv(),step=direction.mul(invSize)
      const sample=p=>map.sample(p).level(0).rgb
      const accumulate=paired=>{
        for(const {offset,weight} of blurKernel(radius,paired)){
          if(!offset){sum.addAssign(sample(coord).mul(weight*2));continue}
          const delta=step.mul(offset)
          sum.addAssign(sample(coord.add(delta)).add(sample(coord.sub(delta))).mul(weight))
        }
      }
      // Downsampling changes the spacing of horizontal taps after
      // level zero. Vertical input and output always share an extent.
      if(radius===6)accumulate(true)
      else If(direction.y.greaterThan(.5),()=>accumulate(true)).Else(()=>accumulate(false))
      return vec4(sum,1)
    })
    // r187 sets the shared context on the material itself.
    mat.fragmentNode=fragment()
    return mat
  }
}

const SteppedBloom=steppedGlow(SceneBloom)

export function glowFilter(input,strength,radius,threshold,profile){
  const Filter=profile?.steps?SteppedBloom:profile?.paired?PairedBloom:SceneBloom
  return new Filter(nodeObject(input),strength,radius,threshold)
}

export function resolveColour(color,profile){
  return fxaa(profile?.lean?rtt(color,null,null,{type:HalfFloatType,depthBuffer:false}):color)
}
