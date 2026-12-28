import {worldGround} from './world-ground.js'
import {depositLayer} from './deposits.js'
import {prepareFootprints} from './boulder-beds.js'
import {keeping} from '../kept-answers.js'

let source,raster,weather

function build(x,z,transfer){
  const out=weather?[]:null
  const stones=source.page(x,z,out)
  const baked=raster?.(stones),ages=out&&new Float32Array(out)
  transfer.push(stones.buffer)
  if(baked)transfer.push(baked.values.buffer)
  if(ages)transfer.push(ages.buffer)
  return baked||ages?{stones,baked,ages,length:stones.length}:stones
}

keeping(self)
self.onmessage=({data:{terrain,settings,kind,prepare,x,z,pages}})=>{
  try{
    if(!source){
      const ground=worldGround(terrain,terrain.seed,settings[kind]?.stream)
      source=depositLayer(ground,settings,kind)
      weather=settings.lichen&&kind!=='pebbles'
      if(prepare)raster=prepareFootprints(prepare.clearance,source,prepare.maskScale)
    }
    const transfer=[]
    const page=pages?pages.map(([i,j])=>build(i,j,transfer)):build(x,z,transfer)
    self.postMessage({page},transfer)
  }catch(error){self.postMessage({error:String(error?.message??error)})}
}
