import {worldGround} from './world-ground.js'
import {roundedGravel} from './gravel-relief.js'

let ground
self.onmessage=({data:{terrain,patch,shape}})=>{
  try{
    ground??=worldGround(terrain,terrain.seed)
    const {x,z,side}=patch
    const height=ground.heightWindow(x-.1,z-.1,side+.2)
    const result=roundedGravel(patch,shape,height)
    self.postMessage(result,Object.values(result).map(a=>a.buffer))
  }catch(error){self.postMessage({error:String(error?.message??error)})}
}
