import {Group} from "../../../node_modules/three/build/three.webgpu.js"
import {terrainHorizon} from '../../lighting/horizon.js'
import {sharedWind} from '../../render/shared-wind.js'
import {together} from '../../render/changes.js'
import {dryLand,dryLightGrid} from './land.js'
import {dryCover} from './cover.js'

export {dryWorld,dryBiomes} from './world.js'
export {biomeBlend} from '../blend.js'

// Make ground, shadow casters and the lighting and water inputs for
// createWorld. Supply an already placed camera and directional sun.
// Optional material maps are owned by the caller. They can load in
// parallel with the elevation grid.
export async function dryLandscape(world,{renderer,camera,sun,maps=null,detail=true,cover=true,
  wind=sharedWind({velocity:world.wind.map(d=>d*5)}),shadowChanged}){
  const object=new Group()
  object.name='Dry country'
  const [terrain,layers]=await Promise.all([dryLightGrid(world),maps])
  const horizon=sun.castShadow?await terrainHorizon(renderer,sun,terrain):null
  const skyView=horizon?.skyView
  let land,growth,closed=false
  function dispose(){
    if(closed)return
    closed=true
    object.removeFromParent()
    object.clear()
    growth?.dispose()
    land?.dispose()
    horizon?.dispose()
  }
  try{
    horizon?.update()
    const build=await dryLand(renderer,world,{skyView,detail,maps:layers})
    land=build.land
    object.add(land.object)
    if(cover){
      growth=dryCover(world,{camera,renderer,sun,wind,skyView,maps:layers,grain:build.grain,detail})
      object.add(growth.object)
      growth.update(camera.position,0)
    }
    do{
      draw(0)
      if(!land.settled)await new Promise(resolve=>setTimeout(resolve,8))
    }while(!land.settled)
    land.news()
  }catch(e){dispose();throw e}
  const settled=()=>land.settled&&(!growth||growth.settled())
  function draw(time){
    const height=renderer.domElement?.height||1080
    // Bound angular demand at high zoom with the landscape pixel dial.
    land.pixels=Math.max(9,camera.projectionMatrix.elements[5]*height/(2*74))
    land.update(camera,height,{time})
  }
  function update(time){
    horizon?.update()
    const moved=growth?.update(camera.position,time)
    draw(time)
    const news=together(land.news(),moved)
    if(news)shadowChanged?.(news)
  }
  const pool=world.settings.pool
  let water
  if(pool){
    const [x,z]=pool.at,d=pool.radius*3.2
    water={ground:world.height,bodies:[world.lake],within:[x-d,z-d,x+d,z+d],
      skyline:terrain,windShare:.48,seed:world.settings.seed}
  }
  return {object,world,wind,water,update,settled,dispose,
    lumen:{terrain,sky:'environment',populations:growth?.fields??[]},
    stats:()=>({land:land.stats(),cover:growth?.stats(),horizon:horizon?.stats(),settled:settled()})}
}
