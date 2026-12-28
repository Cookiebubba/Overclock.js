import {worldGround} from './world-ground.js'
import {looseSoil} from './loose-soil.js'
import {stoneGrit} from './stone-grit.js'
import {keeping} from '../kept-answers.js'

let source
keeping(self)
self.onmessage=({data:{x,z,terrain,settings,shells}})=>{
  try{
    if(!source){
      const ground=worldGround(terrain,terrain.seed)
      source=shells?stoneGrit(ground,settings,shells):looseSoil(ground,settings)
    }
    const page=source.page(x,z)
    const transfer=page.flatMap(p=>Object.values(p).filter(ArrayBuffer.isView).map(a=>a.buffer))
    self.postMessage({page},transfer)
  }catch(error){self.postMessage({error:String(error?.message??error)})}
}
