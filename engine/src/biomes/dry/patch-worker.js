import {tileRequest} from '../../landscape/tile-worker.js'
import {generator} from '../../landscape/generate.js'
import {drySource,lightGrid} from './source.js'
import {dryWorld} from './world.js'

let field
const make=recipe=>field??=generator(recipe,drySource(dryWorld(recipe.settings)))
self.onmessage=({data})=>{
  if(!data.lighting)return tileRequest(data,self.postMessage.bind(self),make)
  try{
    const grid=lightGrid(dryWorld(data.lighting))
    self.postMessage({grid},[grid.heights.buffer,grid.slots.buffer])
  }catch(e){self.postMessage({error:String(e.stack??e)})}
}
