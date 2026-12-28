import {transformNormalToView} from "../../../node_modules/three/build/three.tsl.js"
import {landscape} from '../../landscape/landscape.js'
import {generator} from '../../landscape/generate.js'
import {tileRequest} from '../../landscape/tile-worker.js'
import {staticPlacement} from '../../render/static-placement.js'
import {workerTask} from '../../worker-task.js'
import {drySource,dryManifest,lightGrid} from './source.js'
import {drySurface} from './surface.js'

const worker=()=>new Worker(new URL('./patch-worker.js',import.meta.url),{type:'module'})

export async function dryLightGrid(world){
  return world.external.size?lightGrid(world):
    (await workerTask(worker(),{lighting:world.settings})).grid
}

// A game callback cannot cross a structured clone. Execute the same
// engine requests on this thread, yielding between requests.
function localWorker(field){
  const timers=new Set()
  let closed=false
  return {
    postMessage(message){
      const id=setTimeout(()=>{
        timers.delete(id)
        tileRequest(message,data=>{if(!closed)this.onmessage({data})},()=>field)
      },0)
      timers.add(id)
    },
    terminate(){closed=true;for(const id of timers)clearTimeout(id);timers.clear()}
  }
}

export async function dryLand(renderer,world,{skyView=null,detail=true,maps=null}={}){
  const manifest=dryManifest(world,detail),source=drySource(world)
  const ripples=detail&&(world.blend.from==='dunes'||world.blend.to==='dunes')
  if(world.external.size){
    const field=generator(manifest.generate,source)
    source.hire=()=>localWorker(field)
    source.cache=false
  }else source.hire=worker

  let surface
  function shade({normal,habitat,vertexPosition,eye}){
    surface=drySurface(world,normal,habitat,detail,maps)
    return {
      ...(ripples&&{positionNode:staticPlacement(surface.displace(vertexPosition,normal,surface.sand,eye))}),
      normalNode:transformNormalToView(surface.normal),colorNode:surface.colour,
      roughnessNode:surface.roughness,
      ...(skyView&&{aoNode:skyView.mul(.64).add(.36)})
    }
  }
  shade.dispose=()=>surface.dispose()
  const land=await landscape(renderer,manifest,{source,shade,cells:32,coarsen:1,
    slots:1024,workers:world.external.size?1:4,pages:false,tileRefill:true,
    cullPatches:true,reusePatches:true,includeRadius:320,loadAhead:2})
  land.object.name='Dry landscape'
  return {land,grain:surface.grain}
}
