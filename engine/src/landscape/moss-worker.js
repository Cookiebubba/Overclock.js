import {forestPatchWorker} from './forest-patch-worker.js'
import {underCanopy} from './forest-floor.js'
import {moss} from './moss.js'

forestPatchWorker((ground,trees,{floor,settings})=>moss(ground,trees&&underCanopy(trees,floor),settings))
