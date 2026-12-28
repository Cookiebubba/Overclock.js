import {FrontSide,MeshStandardNodeMaterial} from "../../node_modules/three/build/three.webgpu.js"
import {normalWorldGeometry,positionWorld,normalFlat,cameraViewMatrix} from "../../node_modules/three/build/three.tsl.js"
import {detailRadius} from '../render/detail.js'
import {groundPatches} from './ground-patches.js'
import {pageWorkers} from './region.js'
import {rockShelves,shelfDistances} from './rock-shelves.js'
import {iceRelief} from './ice-relief.js'

function raisedRegion(ground,{settings,size},{renderer,loader,fineLoader,depthRadius,initialBatch=1,streamBatch=1},minimum,name,asset,surface){
  const {near,far}=shelfDistances(settings.reach,minimum,settings.hold)
  const face=normalFlat.transformNormalByInverseViewMatrix(cameraViewMatrix)
  const material=Object.assign(new MeshStandardNodeMaterial(),surface(positionWorld,normalWorldGeometry,face))
  material.shadowSide=FrontSide
  const spawn=()=>new Worker(new URL('./shelf-worker.js',import.meta.url),{type:'module'})
  const refine=asset==='stone'&&settings.grid!=='half'&&settings.fineRadius>0
  const morph=settings.grid==='collapse'
  // Only our matched pair of workers is guaranteed to cut the same
  // triangles in the same order. The fine worker can start first.
  const share=refine&&morph&&!loader&&!fineLoader
  const stream=(options,targets=false,base)=>({initialBatch,streamBatch,heightAware:asset==='stone',
    ...pageWorkers(spawn,{terrain:ground.recipe,settings:options,asset,targets,record:share&&!targets,indexed:share&&targets},
      share&&targets?(x,z)=>base.get(x+','+z)?.data[0]?.moves:null)})
  const transition=refine?{radius:settings.fineRadius,fade:settings.fineFade,centreStep:Math.min(size,settings.fineStep),morph,indexed:share,
    loader:fineLoader??(morph?base=>stream(settings,true,base):stream({...settings,grid:'half'}))}:null
  return groundPatches({name,size,renderer,extent:-ground.manifest.origin[0],
    near,far,materials:new Map([[asset,material]]),lifted:true,liftedFade:settings.fade,depthRadius,
    counters:share?['faces','moveBytes']:['faces'],
    transition,loader:loader??stream(settings)})
}

export function shelfRegion(ground,input,options){
  const minimum=detailRadius(options.renderer,'shelves')
  const source=rockShelves(ground,input)
  // The reference always cuts the finer grid, even when the viewer
  // already holds ledges open past the requested distance.
  const grid=minimum?'half':source.settings.grid
  const settings={...source.settings,grid}
  const region=raisedRegion(ground,{settings,size:source.size},options,minimum,'Rock shelves','stone',options.shade.cliff)
  const stats=region.stats
  region.stats=()=>({...stats(),grid})
  return region
}

export function iceRegion(ground,input,options){
  if(!ground.recipe.climate.glaciers)return null
  return raisedRegion(ground,iceRelief(ground,input),options,
    detailRadius(options.renderer,'ice'),'Glacier folds','ice',options.shade.ice)
}
