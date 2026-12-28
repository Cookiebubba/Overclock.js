import {DirectionalLight,Vector3} from "../node_modules/three/build/three.webgpu.js"
import {mix,positionWorld,shadow,smoothstep,uniform} from "../node_modules/three/build/three.tsl.js"

const direction=new Vector3(-.56,.6,.57).normalize()
const right=new Vector3(0,1,0).cross(direction).normalize()
const up=direction.clone().cross(right)
const radius=11

// Snap in the plane of the light. Camera translation along its normal
// changes depth without moving the raster footprint in either map axis.
export function snapTarget(point,texel){
  for(const axis of [right,up]){
    const n=point.dot(axis)
    point.addScaledVector(axis,Math.round(n/texel)*texel-n)
  }
  return point
}

export function cascades(sun,actors,settings,getStream=()=>null){
  const local=new DirectionalLight()
  local.castShadow=true
  const s=local.shadow
  const size=()=>Math.min(settings.shadowSize/2,settings.preset==='ultra'?3072:2048)
  let res=size()
  s.mapSize.set(res,res)
  Object.assign(s.camera,{left:-radius,right:radius,top:radius,bottom:-radius,near:.1,far:128})
  s.camera.updateProjectionMatrix()
  s.normalBias=.012
  s.bias=-.000045
  s.radius=1.8
  s.autoUpdate=false
  const centre=uniform(new Vector3())
  const on=uniform(0)
  const near=shadow(local),far=shadow(sun)
  const delta=positionWorld.sub(centre)
  const influence=smoothstep(radius*.69,radius*.96,delta.length()).oneMinus().mul(on)
  sun.shadow.shadowNode=mix(far,near,influence)
  // Keep animated meshes out of the persistent far map. Standard actors
  // need no caller-side edits to cast into the moving inner map.
  for(const node of [near,far]){
    const renderShadow=node.updateShadow
    node.updateShadow=function(frame){
      // r180 updates the light matrix before its first render of this
      // camera. Give that matrix the backend's depth range from frame one.
      const camera=node.shadow.camera
      if(camera.coordinateSystem!==frame.renderer.coordinateSystem){
        camera.coordinateSystem=frame.renderer.coordinateSystem
        camera.updateProjectionMatrix()
      }
      // Three invokes the shadow node inside the camera render, after
      // updating the whole scene. Only visibility, coverage and shadow
      // flags change below. Let the shadow camera update normally, but
      // avoid traversing every bone and terrain tile again for each split.
      const saved=[],scene=frame.scene,auto=scene.matrixWorldAutoUpdate
      try{
        scene.matrixWorldAutoUpdate=false
        actors.traverseVisible(o=>{
          if(!o.isMesh)return
          const cast=node===near && !o.material?.transparent
          if(o.castShadow!==cast){saved.push([o,o.castShadow]);o.castShadow=cast}
        })
        const stream=node===far&&getStream()
        if(stream)stream.coarse(()=>renderShadow.call(this,frame))
        else renderShadow.call(this,frame)
      }finally{
        scene.matrixWorldAutoUpdate=auto
        for(const [o,value] of saved)o.castShadow=value
      }
    }
  }
  const forward=new Vector3()
  function update(camera,eye){
    if(res!==size()){res=size();s.mapSize.set(res,res)}
    const enabled=settings.shadows&&settings.sun&&settings.cascadedShadows
    on.value=+enabled
    s.needsUpdate=enabled||!near.shadowMap
    if(!s.needsUpdate)return
    camera.getWorldDirection(forward)
    centre.value.copy(eye).addScaledVector(forward,5.6)
    snapTarget(centre.value,radius*2/res)
    local.target.position.copy(centre.value)
    local.position.copy(centre.value).addScaledVector(direction,64)
    local.updateMatrixWorld()
    local.target.updateMatrixWorld()
    s.updateMatrices(local)
  }
  return {update,dispose(){
    delete sun.shadow.shadowNode
    s.dispose()
  }}
}
