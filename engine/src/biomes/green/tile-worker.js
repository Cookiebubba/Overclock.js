import {tileRequest} from '../../landscape/tile-worker.js'
import {generator} from '../../landscape/generate.js'
import {greenSource} from './country.js'

// Each landscape owns its workers and fixes its recipe at creation.
let field
self.onmessage=({data})=>tileRequest(data,self.postMessage.bind(self),
  recipe=>field??=generator(recipe,greenSource(recipe)))
