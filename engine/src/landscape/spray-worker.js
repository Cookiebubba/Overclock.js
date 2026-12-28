import {growSprays,sprayBuffers} from './spray-library.js'
import {keeping} from '../kept-answers.js'

keeping(self)
self.onmessage=({data:recipe})=>{
  try{
    const library=growSprays(recipe)
    self.postMessage({library},sprayBuffers(library))
  }catch(error){self.postMessage({error:String(error?.message??error)})}
}
