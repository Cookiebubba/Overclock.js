import {Group} from "../../../node_modules/three/build/three.webgpu.js"
import {greenCountry} from './country.js'
import {landscape} from '../../landscape/landscape.js'
import {greenGround} from './source.js'
import {soil} from './surface.js'
import {populations} from './plants.js'
export {greenCountry,greenBiomes} from './country.js'

// Games may query a country on the server without loading a renderer.
// On the client add object to the scene, give water and lumen to the
// world's setup, await stream(renderer), then update with the game camera.
export function greenLandscape(settings={}, {maps,neighbours,renderer,camera,sun,wind}={}){
  const country=greenCountry(settings,neighbours)
  const {radius=512,density=1}=settings
  if(!Number.isFinite(radius)||radius<16)throw RangeError('Invalid lighting radius')
  const ground=greenGround(country),plants=populations(country,{density,contact:ground.contact,maps,renderer,camera,sun,wind})
  const object=new Group()
  object.name='Green landscape'
  object.add(plants.group)
  let land
  async function stream(renderer){
    land=await landscape(renderer,ground.manifest,{source:ground.source,shade:soil(country,maps),
      cells:32,pixels:7,coarsen:1,slots:400,workers:3,loadAhead:16,includeRadius:34,reusePatches:true})
    land.object.castShadow=true
    land.object.userData.noDag=land.object.userData.noField=true
    object.add(land.object)
  }
  // A level across disconnected basins. A sea with its own wind or
  // swell would opt in to ocean wave breaking, even for an empty list.
  const water={ground:country.height,seed:country.seed,windShare:.14,fetch:18,
    bodies:[{type:'sea',level:country.waterline,
      look:{of:'forest',absorption:[2.7,3.4,5.6],scattering:[.005,.004,.002]}}]}
  function lighting(x,z){
    return {terrain:ground.lighting(x,z,radius),sky:'environment',populations:plants.fields}
  }
  return {object,country,ground,stream,lighting,water,
    update(camera,time,height){
      land?.update(camera,height)
      const news=land?.news()
      return plants.update(camera.position,time)||!!news
    },
    get settled(){return (land?.settled??true)&&plants.settled},
    stats:()=>({terrain:land?.stats(),plants:plants.counts,layers:plants.group.children.length}),
    dispose(){object.removeFromParent();land?.dispose();plants.dispose()}}
}
