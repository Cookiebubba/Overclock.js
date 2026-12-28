import {watershed} from './watershed.js'
import {terrainFall,terrainStrip} from './terrain-maps.js'
import {keeping} from '../kept-answers.js'

// First the recipe with a strip of the maps, then more strips, and once all
// of them are together the rockfall (terrainMapsFrom).
let ground,options
keeping(self)
self.onmessage=({data})=>{
  try{
    if(data.recipe){ground=watershed(data.recipe);options=data.options}
    if(data.terrain){
      const {terrain,loose}=data,fall=terrainFall(ground,options.fall,terrain,loose)
      return self.postMessage({terrain,fall},[terrain.heights.buffer,...terrain.slots?[terrain.slots.buffer]:[],fall.pixels.buffer])
    }
    const strip=terrainStrip(ground,options,data.from,data.to)
    self.postMessage(strip,[strip.heights.buffer,...strip.slots?[strip.slots.buffer]:[],...strip.loose?[strip.loose.buffer]:[]])
  }catch(error){self.postMessage({error:String(error?.message??error)})}
}
