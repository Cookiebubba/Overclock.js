// cook-worker.js with meshoptimizer on board: for each mesh, core:
// 'meshopt' | 'auto' (or either with '-position', any with '-square' or '-max': dagJoin, '-relaxed': dagLoose) says who builds the cluster DAG (dag.js dagBuilder).
// A worker of its own so that the usual one does not load the library.
import {browserSceneCore,cookOne,dagBuilder,dagClaim,dagJoin} from './dag.js'
import {cookMeshopt} from './dag-meshopt.js'
import {browserMeshoptCore} from './meshopt-core.js'

const core=browserSceneCore(),lib=browserMeshoptCore()
self.onmessage=async({data:mesh})=>{
  try{
    const builder=dagBuilder(mesh,mesh.core),options={lib:await lib,claim:dagClaim(mesh.core),join:dagJoin(mesh.core)}
    const out=cookOne(await core,mesh,builder==='meshopt'?(core,mesh)=>cookMeshopt(core,mesh,options):undefined)
    out.builder=builder
    self.postMessage(out,[out.hierarchy.buffer,...out.pages.map(p=>p.buffer),...(out.field?[out.field.buffer]:[])])
  }catch(error){
    self.postMessage({error:error.message})
  }
}
