import {forest} from './forest.js'
import {pageRegion,pageWorkers} from './region.js'

// Keep only the pages around the visitor. The placement function used
// for a synchronous query can reproduce any one of them without a GPU.
export function forestRegion(ground,settings,{radius=4096,workers=4,initialBatch=1}={}){
  const {recipe,models,size}=forest(ground,settings)
  const spawn=()=>new Worker(new URL('./forest-worker.js',import.meta.url),{type:'module'})
  const region=pageRegion({size,radius,extent:-ground.manifest.origin[0],workers,initialBatch,
    ...pageWorkers(spawn,{terrain:ground.recipe,trees:recipe})})
  return {region,recipe,models,size,radius}
}
