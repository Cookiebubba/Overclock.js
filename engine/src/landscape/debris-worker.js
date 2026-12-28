import {forestPatchWorker} from './forest-patch-worker.js'
import {underCanopy} from './forest-floor.js'
import {moss} from './moss.js'
import {forestDebris} from './forest-debris.js'

forestPatchWorker((ground,trees,{floor,settings,cushion})=>{
  const canopy=underCanopy(trees,floor)
  return forestDebris(ground,canopy,settings,cushion&&moss(ground,canopy,cushion))
})
