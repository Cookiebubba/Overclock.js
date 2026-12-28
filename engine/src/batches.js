import {movingObject} from './scene/motion.js'
import * as T from "../node_modules/three/build/three.webgpu.js"

// Batch only rigid, opaque instances sharing the exact geometry and material.
// Parent transforms and the selected GLB LOD remain data-driven. Skins and
// negative scales stay on the normal draw path.
export function staticBatches(root,own) {
  const groups=new Map(),batches=[]
  root.updateMatrixWorld(true)
  root.traverse(o=>{
    if(!o.isMesh || o.userData.streamLOD || movingObject(o) || o.isInstancedMesh ||
       o.matrixWorld.determinant()<=0 || o.material.transparent || Array.isArray(o.material)) return
    const key=[o.geometry.uuid,o.material.uuid,o.castShadow,o.receiveShadow].join('/')
    if(!groups.has(key)) groups.set(key,[])
    groups.get(key).push(o)
  })
  for(const sources of groups.values()) {
    if(sources.length<2) continue
    const first=sources[0]
    const mesh=own(new T.InstancedMesh(first.geometry,first.material,sources.length))
    mesh.castShadow=first.castShadow
    mesh.receiveShadow=first.receiveShadow
    mesh.name='Instances / '+first.name
    mesh.visible=false
    root.add(mesh)
    batches.push({mesh,sources,last:[]})
  }
  let hidden=[]
  return {
    batches,
    restore() {
      for(const o of hidden) o.visible=true
      hidden.length=0
    },
    update(enabled) {
      for(const {mesh,sources,last} of batches) {
        mesh.visible=enabled
        if(!enabled) continue
        let count=0,dirty=false
        for(const source of sources) {
          let visible=true
          for(let o=source;o!==root;o=o.parent) if(!o.visible) {visible=false;break}
          if(!visible || source.userData.fade<1) continue
          source.visible=false
          hidden.push(source)
          if(last[count]!==source) {
            dirty=true
            mesh.setMatrixAt(count,source.matrixWorld)
            last[count]=source
          }
          count++
        }
        if(dirty || count!==mesh.count) {
          mesh.count=count
          mesh.instanceMatrix.needsUpdate=true
          if(count) mesh.computeBoundingSphere()
        }
        mesh.visible=count>0
      }
    }
  }
}

export function detailFade(distance,limit,enabled,wasVisible) {
  if(!enabled) return distance<limit+(wasVisible?1:0)?1:0
  const width=Math.min(3.5,limit*.2)
  const t=T.MathUtils.clamp((limit+.5-distance)/Math.max(.01,width)+.5,0,1)
  return t*t*(3-2*t)
}
