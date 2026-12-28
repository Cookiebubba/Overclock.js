import {forestPatchWorker} from './forest-patch-worker.js'
import {standingRoots} from './standing-roots.js'

forestPatchWorker((ground,trees,{profiles,collars,refine})=>standingRoots(ground,trees,profiles,collars,refine))
