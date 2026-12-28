import {movingObject} from './scene/motion.js'
import * as T from "../node_modules/three/build/three.webgpu.js"
import {Fn,positionLocal,positionPrevious,positionGeometry,buffer,instanceIndex,vec4} from "../node_modules/three/build/three.tsl.js"

// r180 transforms positionLocal for instancing but leaves positionPrevious
// in mesh space. A static member would otherwise carry a large velocity.
const staticPosition=Fn(builder=>{
  const mesh=builder.object
  if(mesh.userData.tierBatch&&builder.renderer.getMRT()?.has('velocity')){
    const matrix=buffer(mesh.instanceMatrix.array,'mat4',mesh.instanceMatrix.count).element(instanceIndex)
    positionPrevious.assign(matrix.mul(vec4(positionGeometry,1)).xyz)
  }
  return positionLocal
})()

// Share a draw only within one imported LOD. Its dither fraction, lifetime,
// material, geometry and shadow policy are identical across the whole batch.
// Keep the original nodes for animation, picking and auxiliary captures.
export function tierBatches(group,leaves,own,reuse=true){
  if(leaves.length<3)return []
  const groups=new Map()
  const x=new T.Vector3(),y=new T.Vector3(),z=new T.Vector3()
  for(const o of leaves){
    const m=o.material
    if(!m||!m.isNodeMaterial||Array.isArray(m)||m.transparent||m.transmission||!m.visible||
      m.userData.engine?.glass||o.userData.riverSurface||movingObject(o)||
      o.isInstancedMesh||o.children.length||
      !o.frustumCulled||o.geometry.attributes.tangent||o.matrixWorld.determinant()<=0)continue
    // Instanced normals use reciprocal axis lengths, which requires an
    // orthogonal frame. Never approximate a skewed modelling transform.
    o.matrixWorld.extractBasis(x,y,z)
    x.normalize();y.normalize();z.normalize()
    if(Math.max(Math.abs(x.dot(y)),Math.abs(y.dot(z)),Math.abs(x.dot(z)))>1e-5)continue
    const key=[o.geometry.id,m.id,o.castShadow,o.receiveShadow,o.layers.mask,o.renderOrder].join('/')
    const bucket=groups.get(key)??[]
    bucket.push(o)
    groups.set(key,bucket)
  }
  const batches=[]
  for(const sources of groups.values()){
    // r180 switches to vertex attributes above 1000. The paired previous
    // transforms would then exceed a minimum-size uniform buffer.
    if(sources.length<3||sources.length>1000)continue
    const first=sources[0]
    if(first.material.positionNode&&first.material.positionNode!==staticPosition)continue
    first.material.positionNode=staticPosition
    // r180 specialises WGSL matrix arrays by capacity. Use the same
    // layout for different small batches, keeping the live count exact.
    const n=sources.length
    const capacity=reuse?Math.min(1000,2**Math.ceil(Math.log2(Math.max(16,n)))):n
    const mesh=new T.InstancedMesh(first.geometry,first.material,capacity)
    mesh.count=n
    mesh.userData.sharedTierLayout=reuse
    own(mesh)
    mesh.name='Static copies / '+first.name
    mesh.castShadow=first.castShadow
    mesh.receiveShadow=first.receiveShadow
    mesh.layers.mask=first.layers.mask
    mesh.renderOrder=first.renderOrder
    mesh.userData.streamLOD=mesh.userData.tierBatch=true
    mesh.visible=false
    mesh.matrixAutoUpdate=mesh.matrixWorldAutoUpdate=false
    const transforms=sources.map((o,i)=>{
      mesh.setMatrixAt(i,o.matrixWorld)
      return o.matrixWorld.clone()
    })
    mesh.computeBoundingSphere()
    group.add(mesh)
    batches.push({mesh,sources,transforms,group})
  }
  return batches
}

function intact({mesh,sources,transforms,group}){
  if(mesh.parent!==group||mesh.material.transparent||mesh.material.transmission||mesh.material.positionNode!==staticPosition)return false
  for(let i=0;i<sources.length;i++){
    const o=sources[i]
    if(o.geometry!==mesh.geometry||o.material!==mesh.material||
       o.castShadow!==mesh.castShadow||o.receiveShadow!==mesh.receiveShadow||
       o.layers.mask!==mesh.layers.mask||o.renderOrder!==mesh.renderOrder||
       !o.matrixWorld.equals(transforms[i])||o.matrixAutoUpdate||o.matrixWorldAutoUpdate||
       o.onBeforeRender!==T.Object3D.prototype.onBeforeRender) return false
    for(let p=o;p!==group;p=p.parent)if(!p?.visible)return false
  }
  return true
}

// No external hook sees a permanently hidden primitive. In particular,
// reflection probes and the static map query index see all the source meshes.
export function drawBatches(batches,stats,draw){
  const active=[]
  stats.instancedGroups=stats.instancedParts=0
  try{
    for(const batch of batches){
      const {group,sources,mesh}=batch
      if(!group.visible||!intact(batch))continue
      mesh.userData.coverage=sources[0].userData.coverage
      for(const o of sources)o.visible=false
      mesh.visible=true
      active.push(batch)
      stats.instancedGroups++
      stats.instancedParts+=sources.length
    }
    return draw()
  }finally{
    for(const {mesh,sources} of active){
      mesh.visible=false
      for(const o of sources)o.visible=true
    }
  }
}
