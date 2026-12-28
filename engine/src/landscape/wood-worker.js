import {worldGround} from './world-ground.js'
import {woodSource} from './deadwood.js'
import {keeping} from '../kept-answers.js'

let source
keeping(self)
self.onmessage=({data:{terrain,settings,stand,stones,x,z}})=>{
  try{
    source??=woodSource(worldGround(terrain,terrain.seed),{settings,stand,stones})
    const page=source.page(x,z)
    self.postMessage({page},[page.buffer])
  }catch(error){self.postMessage({error:String(error?.message??error)})}
}
