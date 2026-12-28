import {worldGround} from './world-ground.js'
import {forest} from './forest.js'
import {underCanopy} from './forest-floor.js'
import {mossShoots} from './moss.js'
import {herbs} from './herbs.js'
import {depositLayer} from './deposits.js'
import {underBoulders} from './boulder-beds.js'
import {woodSource,underWood} from './deadwood.js'
import {keeping} from '../kept-answers.js'

let source
keeping(self)
self.onmessage=({data:{terrain,settings,wood,stones,canopy,cushion,x,z}})=>{
  try{
    if(!source){
      const ground=worldGround(terrain,terrain.seed)
      const logs=wood&&underWood(woodSource(ground,wood),wood.clearance)
      const blocks=stones&&underBoulders(depositLayer(ground,stones.settings,'boulders'),
        {...stones.clearance,sparse:settings?.sparse})
      const small=stones?.clearance?.cobbles
      const fine=stones?.clearance?.pebbles
      const chips=small&&underBoulders(depositLayer(ground,stones.settings,'cobbles'),small,fine)
      const grit=fine&&underBoulders(depositLayer(ground,stones.settings,'pebbles'),fine)
      const occupied=logs||blocks||chips||grit?
        (x,z,pad)=>logs?.(x,z,pad)||blocks?.(x,z,pad)||chips?.(x,z,pad)||grit?.(x,z,pad):null
      const shelter=canopy&&underCanopy(forest(ground,canopy.stand),canopy.floor)
      source=cushion?mossShoots(ground,shelter,cushion,occupied):herbs(ground,settings,occupied,shelter)
    }
    const page=source.page(x,z)
    self.postMessage({page},[page.buffer])
  }catch(error){self.postMessage({error:String(error?.message??error)})}
}
