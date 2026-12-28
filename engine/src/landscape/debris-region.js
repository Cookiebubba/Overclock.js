import {DoubleSide,MeshStandardNodeMaterial} from "../../node_modules/three/build/three.webgpu.js"
import {detailRadius} from '../render/detail.js'
import {pageWorkers} from './region.js'
import {groundPatches} from './ground-patches.js'
import {debrisSize,debrisSettings} from './forest-debris.js'

export function debrisRegion(ground,stand,floor,options,{renderer,loader,skyView,cushion}){
  const settings=debrisSettings(options)
  const near=Math.max(settings.reach*.6,detailRadius(renderer,'debris'))
  const far=near+settings.reach*.4
  const spawn=()=>new Worker(new URL('./debris-worker.js',import.meta.url),{type:'module'})
  const litter=new MeshStandardNodeMaterial({side:DoubleSide,roughness:.8})
  if(skyView)litter.aoNode=skyView.pow(1.75)
  return groundPatches({name:'Fallen needles',size:debrisSize,renderer,extent:-ground.manifest.origin[0],
    near,far,materials:new Map([['litter',litter]]),counters:['needles','pairs','twigs','forks'],
    loader:loader??pageWorkers(spawn,{terrain:ground.recipe,stand,floor,settings,cushion})})
}
