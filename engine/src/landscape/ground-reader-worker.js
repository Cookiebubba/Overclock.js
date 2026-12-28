import {worldGround} from './world-ground.js'
import {readGround} from './ground-reader.js'
import {keeping} from '../kept-answers.js'

// The recipe comes once; after that one grid at a time.
let ground=null
keeping(self)
self.onmessage=({data})=>{
  try{
    if(data.terrain){ground=worldGround(data.terrain,data.terrain.seed);return}
    const heights=readGround(ground,data)
    self.postMessage({heights},[heights.buffer])
  }catch(error){self.postMessage({error:String(error?.message??error)})}
}
