import {worldGround} from './world-ground.js'
import {forest} from './forest.js'
import {keeping} from '../kept-answers.js'

let source
keeping(self)
self.onmessage=({data:{terrain,trees,x,z,pages}})=>{
  try{
    source??=forest(worldGround(terrain,terrain.seed),trees)
    const page=pages?pages.map(([i,j])=>source.page(i,j)):source.page(x,z)
    self.postMessage({page},pages?page.map(p=>p.buffer):[page.buffer])
  }catch(error){self.postMessage({error:String(error?.message??error)})}
}
