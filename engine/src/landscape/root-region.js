import {detailRadius} from '../render/detail.js'
import {pageWorkers} from './region.js'
import {groundPatches} from './ground-patches.js'
import {standingRoots} from './standing-roots.js'
import {rootCollar} from './root-collar.js'

function barkRefinement(renderer,{radius=2.4,fade=1.5}={},sources){
  if(![radius,fade].every(v=>Number.isFinite(v)&&v>0&&v<=64))throw RangeError('Invalid root relief')
  let worker
  return {
    radius:Math.max(radius,detailRadius(renderer,'rootbark')),fade,
    load(patch){
      const first=!worker
      worker??=new Worker(new URL('./root-relief-worker.js',import.meta.url),{type:'module'})
      return new Promise((ok,fail)=>{
        worker.onerror=e=>fail(Error('Root relief worker failed. '+e.message))
        worker.onmessageerror=()=>fail(Error('Unreadable root relief'))
        worker.onmessage=({data})=>data.error?fail(Error(data.error)):ok(data)
        worker.postMessage(first?{patch,sources}:{patch})
      })
    },
    dispose(){worker?.terminate()}
  }
}

// The trunk already covers these trees in the lighting field. Small
// forks are visible geometry and shadow casters, like individual herbs.
export function rootRegion(ground,stand,{reach=26,profiles,relief},{renderer,materials,loader,models,scans}){
  if(!Number.isFinite(reach)||reach<6||reach>128)throw RangeError('Invalid root reach')
  const size=standingRoots(ground,stand,profiles).size
  const collars=stand.models.map(({asset},i)=>{
    const profile=profiles[asset]
    if(!profile?.fit)return null
    const model=models?.[i],stem=model?.levels[0].find(p=>p.stem)
    if(!stem)throw Error('Missing stem for root fit on '+asset)
    return rootCollar(stem.geometry,model.height,profile)
  })
  const refine=scans?[...scans.keys()]:[]
  const refinement=refine.length?{...barkRefinement(renderer,relief,scans),assets:refine}:null
  const near=Math.max(reach*.62,detailRadius(renderer,'roots'),refinement?refinement.radius+refinement.fade:0)
  const far=near+reach*.38
  const spawn=()=>new Worker(new URL('./root-worker.js',import.meta.url),{type:'module'})
  const bark=new Map()
  for(const [name,base] of materials)bark.set(name,renderer.library.fromMaterial(base).clone())
  return groundPatches({name:'Standing roots',size,renderer,extent:-ground.manifest.origin[0],
    near,far,uv:true,materials:bark,counters:['trees','limbs'],refinement,
    loader:loader??pageWorkers(spawn,{terrain:ground.recipe,stand:stand.recipe,profiles,collars,refine})})
}
