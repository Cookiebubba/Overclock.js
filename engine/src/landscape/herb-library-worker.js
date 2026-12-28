import {growHerbs} from './herb-library.js'
import {plantBuffers} from './plant-shape.js'
import {keeping} from '../kept-answers.js'

keeping(self)
self.onmessage=({data:recipe})=>{
  try{
    const library=growHerbs(recipe)
    self.postMessage({library},plantBuffers(library.models))
  }catch(error){self.postMessage({error:String(error?.message??error)})}
}
