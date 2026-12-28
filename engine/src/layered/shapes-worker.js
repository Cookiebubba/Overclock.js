// Makes patches of meshes, one after the other, for shapes.js.
import {browserMeshoptCore} from '../scene/meshopt-core.js'
import {levelsOf} from './patches.js'
import {meshLike} from './shapes.js'

const simplifier=browserMeshoptCore()
self.onmessage=async({data:{options,...given}})=>{
  try{
    const levels=levelsOf(meshLike(given),options,await simplifier)
    self.postMessage({levels},levels.flatMap(({shape:{corners,patches,seams,bends}})=>[corners,patches,seams,...bends?[bends]:[]].map(a=>a.buffer)))
  }catch(e){self.postMessage({error:e.message})}
}
