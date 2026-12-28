import * as T from "../node_modules/three/build/three.webgpu.js"
import { If, float, vec3, vec4, uniform, cubeTexture, positionView, cameraFar, smoothstep } from "../node_modules/three/build/three.tsl.js"

// Each active omnidirectional source owns a radial depth cube. Use a private
// distance material and the original scene's transforms, including skinning.
// Neither the sun's cached map nor the source materials are altered.
export function localShadows(preset='high'){
  const resolution={low:128,medium:192,high:384,ultra:512}[preset]??384
  const slots=Array.from({length:preset==='ultra'?2:1},()=>{
    const target=new T.CubeRenderTarget(resolution,{
      type:T.HalfFloatType,format:T.RedFormat,generateMipmaps:false,
      minFilter:T.LinearFilter,magFilter:T.LinearFilter})
    return {target,camera:new T.CubeCamera(.04,1,target),index:uniform(-1,'int'),light:null}
  })
  const depth=new T.NodeMaterial()
  depth.side=T.DoubleSide
  depth.fog=false
  depth.fragmentNode=vec4(positionView.length().div(cameraFar).min(1),0,0,1)
  let active=0
  function reset(){
    active=0
    for(const slot of slots){slot.index.value=-1;slot.light=null}
  }
  function claim(light,index){
    if(active===slots.length||!light.shadow||light.radius<.1||light.intensity<=0)return
    const slot=slots[active++]
    slot.light=light
    slot.index.value=index
  }
  const clear=new T.Color()
  function draw(r,scene,actors){
    if(!active)return
    const previous=r.getRenderTarget(),face=r.getActiveCubeFace(),level=r.getActiveMipmapLevel()
    const prior=r.getRenderObjectFunction()
    const {background,backgroundNode,fogNode}=scene
    const alpha=r.getClearAlpha(),xr=r.xr.enabled
    r.getClearColor(clear)
    try{
      scene.background=null
      scene.backgroundNode=null
      scene.fogNode=null
      r.setClearColor(0xffffff,1)
      r.setRenderObjectFunction((o,world,camera,geometry,material,group,lights,clip)=>{
        if(!o.isMesh||material.transparent)return
        if(!o.castShadow){
          let parent=o.parent
          while(parent&&parent!==actors)parent=parent.parent
          if(!parent)return
        }
        r.renderObject(o,world,camera,geometry,depth,group,lights,clip,'local shadow')
      })
      for(let i=0;i<active;i++){
        const {light,camera}=slots[i]
        camera.position.copy(light.pos)
        for(const lens of camera.children){
          if(lens.far!==light.radius){lens.far=light.radius;lens.updateProjectionMatrix()}
        }
        camera.update(r,scene)
      }
    }finally{
      r.setRenderObjectFunction(prior)
      scene.background=background
      scene.backgroundNode=backgroundNode
      scene.fogNode=fogNode
      r.xr.enabled=xr
      r.setRenderTarget(previous,face,level)
      r.setClearColor(clear,alpha)
    }
  }
  function visibility(index,delta,inverseRadius2,soft=true){
    const v=float(1).toVar()
    for(const slot of slots) If(index.equal(slot.index),()=>{
      const range=delta.length().max(.001)
      const direction=delta.negate().div(range)
      const inv=inverseRadius2.sqrt()
      const receiver=range.mul(.993).sub(.022).mul(inv)
      const read=dir=>{
        const blocker=cubeTexture(slot.target.texture,dir).level(0).r
        return smoothstep(-.003,.003,blocker.sub(receiver))
      }
      const center=read(direction)
      if(!soft){v.assign(center);return}
      const up=direction.y.abs().lessThan(.94).select(vec3(0,1,0),vec3(0,0,1))
      const x=direction.cross(up).normalize().mul(2.1/resolution)
      const y=direction.cross(x)
      const sum=read(direction.add(x)).add(read(direction.sub(x)))
        .add(read(direction.add(y))).add(read(direction.sub(y)))
      v.assign(center.mul(2).add(sum).div(6))
    })
    return v
  }
  return {reset,claim,draw,visibility,slots,get active(){return active},
    dispose(){reset();depth.dispose();for(const slot of slots)slot.target.dispose()}}
}
