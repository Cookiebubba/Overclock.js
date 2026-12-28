import * as T from "../../node_modules/three/build/three.webgpu.js"
import {Fn,asin,atan,ivec2,mix,positionWorld,texture,textureLoad,uniform,uv,vec2,vec4} from "../../node_modules/three/build/three.tsl.js"
import {skyKey,beam} from './moon.js'
import {liveDomeSchedule} from '../cloud-field.js'
import {drawStrip} from '../cloud-texture.js'
import {cloudRows,cloudShadowNode,cloudVolume,cloudySkyNode} from './cloud-radiance.js'
import {cloudSettings,shadowSpan,sunPlane} from './weather.js'
import {projectClouds} from './cloud-shadow.js'
import {sunLight} from './sun-light.js'
import {perRender} from '../render/per-render.js'

// Use one more texture but no extra sampler in forward materials. A
// combined material can already be at WebGPU's sixteen sampler limit.
function visibility(target,u,v){
  const n=target.width
  return Fn(([p])=>{
    const q=vec4(p,1)
    const xy=vec2(u.dot(q),v.dot(q)).mul(n).sub(.5).clamp(0,n-1).toVar()
    const ij=ivec2(xy.floor().min(n-2)).toVar()
    const f=xy.sub(vec2(ij)).toVar()
    const tap=(x,y)=>textureLoad(target.texture,ij.add(ivec2(x,y))).r
    return mix(mix(tap(0,0),tap(1,0),f.x),mix(tap(0,1),tap(1,1),f.x),f.y)
  })
}

export function cloudLayer({renderer,camera,sun,own,settings,light,air,night,altitude,atEye}){
  if(!camera?.isCamera)throw TypeError('A cloud layer needs an observer')
  const {above,below,bend}=cloudRows
  const width=2048,height=above+below,size=129
  const signal=()=>uniform(new T.Vector3())
  const moon=night?.settings.moon
  const view={altitude,eye:signal(),solar:signal(),key:signal(),direct:signal(),indirect:signal(),
    coverage:uniform(0),offset:uniform(new T.Vector2())}
  const plane={...view,right:signal(),up:signal()}
  const row=()=>uniform(new T.Vector4())
  // Materials read these two, also those of things that never move.
  const [u,v]=[0,1].map(()=>perRender(new T.Vector4())),priorU=row(),priorV=row(),centre=signal()
  const strips=16,live=liveDomeSchedule(strips)
  const previous=new T.Vector3()
  let travel=0,wide=0
  const blend=uniform(0)
  const targets=Array.from({length:3},()=>own(new T.RenderTarget(width,height,
    {type:T.HalfFloatType,depthBuffer:false,wrapS:T.RepeatWrapping})))
  const shadowTarget=()=>own(new T.RenderTarget(size,size,{depthBuffer:false}))
  const shadow=shadowTarget(),masks=targets.map(shadowTarget)
  // Even textureLoad claims a sampler in r187 on filterable targets.
  // The material interpolates manually. The raw field supplies a sampler.
  shadow.texture.minFilter=shadow.texture.magFilter=T.NearestFilter
  const before=texture(masks[0].texture),after=texture(masks[1].texture)
  const front=texture(targets[0].texture),back=texture(targets[1].texture)
  function quad(fragment){
    const material=own(new T.NodeMaterial())
    material.depthTest=material.depthWrite=false
    material.fragmentNode=fragment
    return new T.QuadMesh(material)
  }
  const volume=cloudVolume(own,settings)
  const skyQuad=quad(cloudySkyNode(volume,view,air,light))
  const shadowQuad=quad(cloudShadowNode(volume,plane))
  // Project the previous shadow onto the new plane before blending.
  // This keeps a moving observer from dragging the shade with them.
  const fadeQuad=quad(Fn(()=>{
    const delta=uv().sub(.5).mul(shadowSpan)
    const p=vec4(centre.add(plane.right.mul(delta.x)).add(plane.up.mul(delta.y)),1)
    const prior=vec2(priorU.dot(p),priorV.dot(p))
    return mix(before.sample(prior).level(0),after.sample(uv()).level(0),blend)
  })())
  const at=visibility(shadow,u,v)
  const original=sun.colorNode
  const shaded=(original??sunLight(sun)).mul(at(positionWorld))
  sun.colorNode=shaded
  const observer=new T.Vector3(),captured=new T.Vector3(),published=new T.Vector3()
  let state=settings,changed=true,shadows=0,revision=0
  function setWeather(change){
    if(!change||typeof change!=='object'||Array.isArray(change)||Object.keys(change).some(k=>!['coverage','offset'].includes(k)))
      throw RangeError('Weather updates take coverage and X,Z offset')
    const {coverage=state.coverage,offset=state.offset}=change
    const next=cloudSettings({...state,coverage,offset})
    if(state.coverage!==coverage||offset.some((x,i)=>x!==state.offset[i]))changed=true
    state=next
  }
  function copy(source,target){
    renderer.initRenderTarget(target)
    renderer.copyTextureToTexture(source.texture,target.texture)
  }
  function publishShadow(step){
    const basis=sunPlane(view.key.value.toArray(),captured.toArray())
    centre.value.copy(captured)
    plane.right.value.fromArray(basis.right)
    plane.up.value.fromArray(basis.up)
    priorU.value.copy(u.value)
    priorV.value.copy(v.value)
    u.value.fromArray(basis.u)
    v.value.fromArray(basis.v)
    if(step.fresh){
      priorU.value.copy(u.value)
      priorV.value.copy(v.value)
    }
    drawStrip(renderer,shadowQuad,masks[step.back],0,0,size,size)
    if(step.fresh)copy(masks[step.back],masks[step.front])
    before.value=masks[step.front].texture
    after.value=masks[step.back].texture
    shadows++
  }
  function update(now,key,dirty,cut=false){
    camera.getWorldPosition(observer)
    const moved=observer.distanceToSquared(captured)>(cut?0:4**2)
    const change=dirty||changed||moved||key.distanceToSquared(view.solar.value)>1e-12
    // Only spend more after two successive large moves. A cut to a
    // stationary camera or a walking pace still gets one strip.
    const distance=shadows&&!cut?observer.distanceTo(previous):0
    const batch=Math.max(1,Math.min(4,Math.ceil(Math.min(distance,travel)/4)))
    travel=distance
    previous.copy(observer)
    const step=live.advance(now,change,batch,cut)
    if(!step.fresh&&step.writes.some(w=>w.end-w.start>1/strips))wide++
    changed=false
    if(step.snapshot){
      view.solar.value.copy(key)
      skyKey(key,moon,view.key.value)
      atEye?.(observer)
      view.eye.value.copy(observer).multiplyScalar(.001)
      view.coverage.value=state.coverage
      view.offset.value.fromArray(state.offset).multiplyScalar(.001)
      captured.copy(observer)
      const mid=volume.low+volume.thickness*.5
      view.direct.value.fromArray(beam(air,moon,mid,key.y))
      const fill=air.indirect.sample(mid,key.y)
      night?.addFill(fill,key.y,.36,mid)
      view.indirect.value.fromArray(fill)
    }
    // Both visible slots start at the same instant. Only march it once.
    if(step.fresh){
      drawStrip(renderer,skyQuad,targets[step.back],0,0,width,height)
      copy(targets[step.back],targets[step.front])
    }else for(const {slot,start,end} of step.writes)
      drawStrip(renderer,skyQuad,targets[slot],start*width,0,(end-start)*width,height)
    const fade=blend.value!==step.blend&&shadows>1
    blend.value=step.blend
    if(step.publish){
      published.copy(view.solar.value)
      front.value=targets[step.front].texture
      back.value=targets[step.back].texture
      publishShadow(step)
    }
    if(step.publish||fade){
      drawStrip(renderer,fadeQuad,shadow,0,0,size,size)
      revision++
    }
    if(step.publish){
      const resource=renderer.backend.get(shadow.texture).texture
      const rows=new Float32Array([...u.value.toArray(),...v.value.toArray()])
      projectClouds(sun,{texture:resource,rows,at,get revision(){return revision}})
    }
    return step.publish
  }
  function sample(dir,latest=false){
    // Invert each quadratic without cancellation near the horizon.
    const rise=asin(dir.y.clamp(-1,1)).mul(4/Math.PI)
    const q=rise.div(rise.max(rise.mul(-bend)).add(.25).sqrt().add(.5))
    const y=q.mul(above/height).add(below/height)
    const st=vec2(atan(dir.z,dir.x).div(2*Math.PI).add(.5),y)
    const current=back.sample(st).level(0)
    return latest?current:mix(front.sample(st).level(0),current,blend)
  }
  function dispose(){
    projectClouds(sun,null)
    if(sun.colorNode===shaded)sun.colorNode=original
  }
  return {update,setWeather,dispose,sample,published,shadow,at,
    stats:()=>({...state,light:view.key.value.toArray(),offset:[...state.offset],width,height,below,shadows,size,wide,blend:blend.value,anchor:centre.value.toArray(),...live.stats()})}
}
