// One mesh per message: the cluster DAG cook of the scene core, off the
// main thread. In: {positions, normals, uvs, indices, materials} typed
// arrays and optionally field: {voxel, maxDim}. Out: {hierarchy, pages,
// ms} and with a field {field, fieldMs}: the in-memory form of what
// tools/dag-cook.js writes to disk (plain pages, not packed).
import {browserSceneCore,cookOne,packMesh} from './dag.js'

const core=browserSceneCore()
self.onmessage=async({data:mesh})=>{
  try{
    if(mesh.field?.only){
      const runtime=await core,t=performance.now()
      const field=runtime.field(packMesh(mesh),mesh.field.voxel,mesh.field.maxDim)
      self.postMessage({field,fieldMs:performance.now()-t},[field.buffer])
      return
    }
    const out=cookOne(await core,mesh)
    out.builder='rust'
    self.postMessage(out,[out.hierarchy.buffer,...out.pages.map(p=>p.buffer),...(out.field?[out.field.buffer]:[])])
  }catch(error){
    self.postMessage({error:error.message})
  }
}
