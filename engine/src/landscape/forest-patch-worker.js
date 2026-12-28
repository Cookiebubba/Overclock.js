import {worldGround} from './world-ground.js'
import {forest} from './forest.js'
import {keeping} from '../kept-answers.js'

// Each worker owns its reconstruction. Receive the recipe once and
// transfer the meshes, including every typed attribute, without copies.
export function forestPatchWorker(build){
  let source
  keeping(self)
  self.onmessage=({data})=>{
    try{
      const {terrain,stand,x,z}=data
      if(!source){
        const ground=worldGround(terrain,terrain.seed)
        source=build(ground,stand===null?null:forest(ground,stand),data)
      }
      const page=source.page(x,z)
      const transfer=page.flatMap(p=>Object.values(p).filter(ArrayBuffer.isView).map(a=>a.buffer))
      self.postMessage({page},transfer)
    }catch(error){self.postMessage({error:String(error?.message??error)})}
  }
}
