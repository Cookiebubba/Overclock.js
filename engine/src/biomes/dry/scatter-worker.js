import {dryScatter} from './scatter.js'
import {dryWorld} from './world.js'
import {keeping} from '../../kept-answers.js'
let source
keeping(self)
self.onmessage=({data:{settings,kind,detail,x,z,pages}})=>{
  try{
    if(!source)source=dryScatter(dryWorld(settings),kind,detail)
    const page=pages?pages.map(([i,j])=>source.page(i,j)):source.page(x,z)
    self.postMessage({page},pages?page.map(p=>p.buffer):[page.buffer])
  }catch(e){self.postMessage({error:String(e.stack??e)})}
}
