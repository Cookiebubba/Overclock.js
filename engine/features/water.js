import {groundReader} from '../src/landscape/ground-reader.js'
import {waterLook} from '../src/water/looks.js'
export {createWater,waterLevel,WATER_QUALITY} from '../src/water/water.js'
export {waterPlan} from '../src/water/plan.js'
export {sharedWater} from '../src/water/shared.js'
export {waterChanges} from '../src/water/changes.js'
export {waterLook,WATER_LOOKS,bodyLooks} from '../src/water/looks.js'
export {waterForces,waterFloats,floatStep} from '../src/water/floating.js'
export {seaState,seaAt} from '../src/water/sea.js'
export {gnoise} from '../src/water/noise.js'

// Follow the courses of a worldGround watershed. Pass the result as water
// to createWorld and call result.dispose() after world disposal (also on
// failed setup) to stop its height workers. Looks are keyed by type or name.
export function watershedWater(ground,{look,looks={},far=4096,skyline=null,windShare=.39,surface={reach:15e3},reader}={}){
  const edge=-ground.manifest.origin[0],{spacing}=ground.recipe.range,{depth,lakeWidth,lakeLength}=ground.recipe.drainage
  const count=Math.floor(edge/spacing+.23),bodies=[]
  if(lakeWidth){
    const c=ground.watercourse(-.56*lakeLength,0)
    bodies.push({type:'lake',name:'lake',at:[c.centre,c.z],level:ground.recipe.datum})
  }
  for(let k=-count;k<=count;k++){
    const path=[]
    for(let z=-edge;z<=edge;z+=8){const {x,level,radius}=ground.watercourse(z,k);path.push({x,y:level,z,width:2*radius})}
    bodies.push({type:'river',name:'river'+k,path,depth})
  }
  for(const [key,value] of Object.entries(looks)){
    const selected=bodies.filter(b=>b.name===key||b.type===key)
    if(!selected.length)throw RangeError('Unknown water body '+key)
    waterLook(value)
    for(const body of selected)body.look=value
  }
  const heights=groundReader(ground,reader)
  return {far,ground:heights,bodies,within:[-edge,-edge,edge,edge],look,windShare,skyline,surface,
    dispose:()=>heights.dispose()}
}
