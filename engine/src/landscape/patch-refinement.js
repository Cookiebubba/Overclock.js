import {patchGeometry} from './patch-geometry.js'

export function patchBytes(patch){
  return Object.values(patch).reduce((sum,a)=>sum+(a?.byteLength??0),0)
}

// Keep the ordinary mesh until the worker answers. Reconsider the
// closest candidate after every answer, even if a page arrived during
// the job. All swaps and GPU disposals happen at the update boundary.
export function patchRefinement({radius,fade,load,dispose,lead=1.6,keep=1.8},positionNode){
  if(![radius,fade].every(n=>Number.isFinite(n)&&n>0)||
    ![lead,keep].every(n=>Number.isFinite(n)&&n>=0))throw RangeError('Invalid patch refinement distance')
  const patches=new Map(),materials=new Map()
  const start=radius+fade+lead,retain=start+keep
  let busy,result,error,closed=false
  let bytes=0,triangles=0,refined=0,loaded=0,discarded=0

  function raisedMaterial(material){
    if(!materials.has(material)){
      const raised=material.clone()
      raised.positionNode=positionNode
      raised.name=material.name+' relief'
      materials.set(material,raised)
    }
    return materials.get(material)
  }
  function add(mesh,patch){
    if(!patch.strength&&!patch.refine)return
    const {geometry,material}=mesh
    patches.set(mesh,{mesh,patch,geometry,material})
  }
  function release(entry){
    const {mesh,geometry,material}=entry
    if(mesh.geometry===geometry)return false
    bytes-=entry.bytes
    triangles-=mesh.geometry.index.count/3-geometry.index.count/3
    refined--
    mesh.geometry.dispose()
    mesh.geometry=geometry
    mesh.material=material
    return true
  }
  function remove(mesh){
    const entry=patches.get(mesh)
    if(entry)release(entry)
    patches.delete(mesh)
  }
  // Returns false or, if a mesh was exchanged, the boxes of those whose shape
  // is another one with that (render/changes.js).
  function update(eye){
    if(error)throw error
    let changed=false
    const shapes=[]
    if(result){
      const {mesh,geometry,material}=busy
      if(patches.get(mesh)===busy&&geometry.boundingBox.distanceToPoint(eye)<=retain){
        mesh.geometry=patchGeometry(result)
        mesh.material=raisedMaterial(material)
        busy.bytes=patchBytes(result)
        bytes+=busy.bytes
        triangles+=mesh.geometry.index.count/3-geometry.index.count/3
        refined++
        loaded++
        changed=true
        if(geometry.boundingBox.distanceToPoint(eye)<radius+fade)shapes.push(geometry.boundingBox)
      }else discarded++
      busy=result=null
    }
    let next,closest=start
    for(const entry of patches.values()){
      const {mesh,geometry}=entry
      const d=geometry.boundingBox.distanceToPoint(eye)
      if(mesh.geometry!==geometry){
        if(d>retain)changed=release(entry)||changed
      }else if(!busy&&d<closest){
        next=entry
        closest=d
      }
    }
    if(next){
      busy=next
      Promise.resolve(load(next.patch)).then(data=>{
        if(!data?.rise||!data?.raisedNormal)throw Error('Incomplete patch relief')
        if(!closed)result=data
      }).catch(e=>{error=e})
    }
    return changed&&shapes
  }
  return {add,remove,update,raisedMaterial,
    get settled(){
      if(error)throw error
      return !busy
    },
    stats:()=>({radius,fade,refined,loaded,discarded,busy:!!busy,bytes,extraTriangles:triangles}),
    dispose(){
      closed=true
      for(const entry of patches.values())release(entry)
      for(const m of materials.values())m.dispose()
      patches.clear()
      busy=result=null
      dispose?.()
    }}
}
