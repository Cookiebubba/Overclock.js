// Shared WebGPU view of local media. Games own the volumes, events and
// explicit simulation time. Only the drawn noise reads layer.time.
import * as T from "../../node_modules/three/build/three.webgpu.js"
import {positionWorld,uniform} from "../../node_modules/three/build/three.tsl.js"
import {gpuMedia} from '../scene/gpu-media.js'
import {mediaHaze} from '../scene/three-media.js'
import {mediaExtent,MEDIA_SLOTS} from '../scene/media-wgsl.js'

export function mediaPlan({froxels=[160,90,64],slot=[64,32,64],near=.5,reach=96,keep=.9,cast=false,moments=false,detail=false}={},limit=2048){
  const triple=v=>Array.isArray(v)&&v.length===3&&v.every(n=>Number.isSafeInteger(n)&&n>0&&n<=limit)
  if(!triple(froxels)||mediaExtent(froxels,moments)[2]>limit)throw RangeError('Invalid media froxels')
  if(!triple(slot)||slot[0]*MEDIA_SLOTS>limit)throw RangeError('Invalid media slot')
  if(!Number.isFinite(near)||!Number.isFinite(reach)||near<=0||reach<=near)throw RangeError('Invalid media distance')
  if(!Number.isFinite(keep)||keep<0||keep>=1)throw RangeError('Invalid media history weight')
  if(typeof cast!=='boolean'||typeof moments!=='boolean'||typeof detail!=='boolean')throw TypeError('Invalid media switches')
  return {froxels:[...froxels],slot:[...slot],near,reach,keep,cast,moments,detail}
}

// Allocate the nodes before compiling the finish. createWorld supplies
// the actual light field after its own construction.
export function mediaLayer(renderer,settings={}){
  const device=renderer.backend.device
  const plan=mediaPlan(settings,device.limits.maxTextureDimension3D)
  const haze=mediaHaze(renderer,{...plan,slot:plan.cast?plan.slot:null})
  const towards=new T.Vector3(),target=new T.Vector3(),eye=new T.Vector3()
  const seen=new T.Matrix4(),unseen=new T.Matrix4()
  let source,original,shade,gpu,camera,sun,fill,last,lit=false
  function shadeSun(light){
    if(!light||!plan.cast||source===light)return
    if(source)throw Error('Media already bound to a sun')
    source=light
    original=source.colorNode
    const direct=uniform(new T.Color()).onRenderUpdate(()=>direct.value.copy(source.color).multiplyScalar(source.intensity))
    shade=(original??direct).mul(haze.shadow(positionWorld))
    source.colorNode=shade
  }
  async function connect(view){
    if(gpu)throw Error('Media already attached to a world')
    camera=view.camera
    sun=view.sun
    fill=view.fill
    lit=!!view.light
    gpu=await gpuMedia(device,{...plan,light:view.light})
  }
  function draw(){
    if(!haze.enabled){
      gpu.resetHistory()
      haze.sync(null,gpu,camera,false)
      return
    }
    if(sun)sun.getWorldPosition(towards).sub(sun.target.getWorldPosition(target)).normalize()
    else towards.set(0,1,0)
    eye.setFromMatrixPosition(camera.matrixWorld)
    seen.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
    unseen.copy(seen).invert()
    const k=fill?fill.intensity/Math.PI:.2,up=fill?.color??{r:1,g:1,b:1},down=fill?.groundColor??up
    const encoder=device.createCommandEncoder()
    last={viewProj:seen.elements,invViewProj:unseen.elements,eye:eye.toArray(),time:haze.time,
      sun:{direction:towards.toArray(),colour:sun?[sun.color.r*sun.intensity,sun.color.g*sun.intensity,sun.color.b*sun.intensity]:[0,0,0]},
      ambient:[(up.r+down.r)*k/2,(up.g+down.g)*k/2,(up.b+down.b)*k/2]}
    const drawn=gpu.render(encoder,last)
    haze.aim(towards)
    haze.sync(encoder,gpu,camera,drawn)
    device.queue.submit([encoder.finish()])
  }
  const destroy=haze.dispose
  function dispose(){
    if(source&&source.colorNode===shade)source.colorNode=original
    gpu?.destroy()
    destroy()
  }
  function stats(){
    return {...plan,volumes:gpu.count,traces:gpu.traces,field:lit,foreground:!!haze.foreground,
      casting:!!haze.casting.value&&!!source,active:!!haze.on.value}
  }
  Object.defineProperties(haze,{gpu:{get:()=>gpu},last:{get:()=>last}})
  return Object.assign(haze,{plan,shadeSun,connect,enabled:true,time:0,draw,dispose,stats,resetHistory:()=>gpu?.resetHistory()})
}
