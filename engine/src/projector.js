import * as T from "../node_modules/three/build/three.webgpu.js"
import { Fn,uniform,vec4,screenUV,texture,smoothstep,cameraWorldMatrix,cameraProjectionMatrixInverse,
  modelWorldMatrixInverse,modelWorldMatrix } from "../node_modules/three/build/three.tsl.js"

// Draw only the back faces of a containing box. This remains valid when the
// eye enters a large projector. The receiver comes from the actual visible
// surface, including skinning and displacement in the pre-effect depth pass.
export function projector(frame,stain,{texture:map,material,blend='additive'}){
  if(map && !map.isTexture)throw TypeError('Expected decal texture')
  if(material && typeof material!=='function')throw TypeError('Expected a decal material function')
  if(!['alpha','additive'].includes(blend))throw TypeError('Expected alpha or additive decal')
  const color=uniform(stain.material.color)
  const opacity=uniform(1),progress=uniform(0),style=uniform(0),seconds=uniform(0)
  const m=new T.NodeMaterial()
  m.side=T.BackSide
  m.depthTest=m.depthWrite=false
  m.transparent=true
  m.blending=blend==='alpha'?T.NormalBlending:T.AdditiveBlending
  m.fragmentNode=Fn(()=>{
    const z=frame.depthNode
    const ndc=screenUV.mul(2).sub(1)
    const ray=cameraProjectionMatrixInverse.mul(vec4(ndc.x,ndc.y.negate(),1,1))
    const camera=ray.xyz.mul(z.div(ray.z.negate()))
    const p=cameraWorldMatrix.mul(vec4(camera,1)).xyz.toVar()
    const n=p.dFdx().cross(p.dFdy()).normalize()
    const axis=modelWorldMatrix.mul(vec4(0,0,1,0)).xyz.normalize()
    const local=modelWorldMatrixInverse.mul(vec4(p,1)).xyz.toVar()
    const uv=local.xy.mul(.5).add(.5)
    const ink=map?texture(map,uv):vec4(1)
    const rgba=material?material({uv,local,position:p,normal:n,progress,style,seconds,color,ink}):ink.mul(vec4(color,1))
    if(!rgba?.isNode)throw TypeError('Expected decal material to return a vec4 node')
    const d=local.abs()
    const volume=smoothstep(.94,1,d.x.max(d.y).max(d.z)).oneMinus()
    const weight=smoothstep(.23,.68,axis.dot(n).abs()).mul(volume).mul(z.greaterThan(.001).toFloat())
    return vec4(rgba.rgb,rgba.a.mul(weight).mul(opacity).mul(frame.receiverNode??1))
  })()
  const mesh=new T.Mesh(new T.BoxGeometry(2,2,2),m)
  function sync(){
    const data=stain.userData
    seconds.value=data.time
    opacity.value=stain.material.opacity
    progress.value=data.progress
    style.value=data.style
    mesh.position.copy(data.center)
    mesh.quaternion.copy(stain.quaternion)
    mesh.scale.set(stain.scale.x,stain.scale.y,data.depth)
  }
  function dispose(){
    mesh.removeFromParent()
    mesh.geometry.dispose()
    m.dispose()
  }
  sync()
  return {mesh,sync,dispose}
}
