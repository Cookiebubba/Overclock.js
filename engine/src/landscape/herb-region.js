import {MeshStandardMaterial} from "../../node_modules/three/build/three.webgpu.js"
import {leafMaterial} from '../render/leaf.js'
import {surfaceGather} from '../render/surface-gather.js'
import {detailRadius} from '../render/detail.js'
import {distanceTaper as herbTaper} from '../render/placement-motion.js'
import {plantWind} from '../render/wind.js'
import {pageWorkers} from './region.js'
import {instancePages} from './instance-pages.js'
import {herbs,herbStride} from './herbs.js'
import {leafVeins} from './leaf-veins.js'
import {mossShoots} from './moss.js'
import {herbModels} from './herb-library.js'
import {keptTask} from '../kept-answers.js'

export {herbModels,herbTaper}

// Begin alongside asset loading. The prepared data is optional and
// reusable across regions with the same built-in plant shapes.
export async function prepareHerbs(ground,settings,spawn){
  const {models}=herbs(ground,settings)
  if(!models.length)return null
  return (await keptTask(spawn??(()=>new Worker(new URL('./herb-library-worker.js',import.meta.url),{type:'module'})),models)).library
}

export function herbRows({key,data:a},reach,models,fixedReach=false){
  const rows=[]
  for(let i=0;i<a.length;i+=herbStride){
    const model=a[i+6],q=a[i+7],sx=a[i+8],sz=a[i+9]
    rows.push({id:key+'/'+i/herbStride,position:[a[i],a[i+1],a[i+2]],
      scale:a[i+3]/models[model].height,girth:a[i+5],yaw:a[i+4]*Math.PI*2,up:sx||sz?[sx,1,sz]:undefined,
      tint:[q,.91*q+.09,.71*q+.29],model,reach:fixedReach?reach:reach*(.73+.27*a[i+4])})
  }
  return rows
}

// Broad leaves shade the grass beneath them. Report only published
// shoots, including the ones just over the owning colony's page edge.
// The dimensions below are multiples of the actual height and girth.
export function herbBeds(source,settings){
  const profiles=source.models.map(({id})=>{
    const {radius=0,edge=0,shade=1}=settings.species[id].bed??{}
    if(![radius,edge,shade].every(v=>Number.isFinite(v)&&v>=0)||radius>4||edge>4||shade>1)
      throw RangeError('Invalid herb bed for '+id)
    return shade&&(radius||edge)?{radius,edge,shade}:null
  })
  if(!profiles.some(Boolean))return null
  let active=[],revision=0
  function publish(resident){
    active=Array.from(resident.values(),p=>p.data).filter(data=>data.length)
    revision++
  }
  function stamp(a,stroke){
    for(let i=0;i<a.length;i+=herbStride){
      const p=profiles[a[i+6]]
      if(!p)continue
      const x=a[i],z=a[i+2],size=a[i+3]*a[i+5],r=size*p.radius
      stroke(x,z,x,z,r,r,size*p.edge,p.shade)
    }
  }
  function paint(stroke){
    for(const page of active)if(stroke.page)stroke.page(page,stamp)
    else stamp(page,stroke)
  }
  return {publish,paint,get revision(){return revision}}
}

// Extend the start of the transition when an offline close-up
// requests the finest leaves beyond their usual range.
export function herbRegion(ground,settings,{wind:weather,skyView,library,wood,stones,canopy,...options}){
  const source=herbs(ground,settings)
  if(!source.models.length)return null
  const system=options.system??'herbs'
  const taper=herbTaper(settings.taper,source.reach,detailRadius(options.renderer,system))
  if(taper)source.reach=taper.far
  const tallest=Math.max(...source.models.map(({id})=>settings.species[id].height[1]))
  return shoots(ground,source,settings.species,{skyView,library,wind:plantWind(weather,{...settings.bend,tallest},taper),
    worker:{settings,wood,stones,canopy},fixedReach:!!taper,system,...options})
}

export function mossShootRegion(ground,settings,{canopy,stones,...options}){
  const source=mossShoots(ground,null,settings)
  // The close shadow can fill several hundred slots in one level
  // while most of the resident shoots remain outside every view.
  return shoots(ground,source,{shoots:settings.shoots},{worker:{cushion:settings,canopy,stones},
    system:'shoots',capacity:512,...options})
}

function shoots(ground,source,species,{skyView,library,prepared,wind,worker,fixedReach,...options}){
  const materials=new Map()
  function surface(id){
    const {roughness=.79,filter=[.84,.84,.74],veins,lightPass=0}=species[id].surface??{}
    if(!Number.isFinite(roughness)||roughness<0||roughness>1)throw RangeError('Invalid leaf roughness for '+id)
    const key=JSON.stringify([roughness,filter,veins,lightPass])
    if(!materials.has(key)){
      const detail=veins?leafVeins(veins):null
      const standard=new MeshStandardMaterial({roughness,vertexColors:true,...detail})
      const material=leafMaterial(standard,{filter,indirect:true,lightPass})
      material.name='Flowers and stems '+key
      if(skyView)material.aoNode=skyView.pow(1.5)
      surfaceGather(material,.56,{filter:'linear'})
      materials.set(key,material)
    }
    return materials.get(key)
  }
  const models=herbModels(source,surface,library,prepared),beds=herbBeds(source,{species})
  const spawn=()=>new Worker(new URL('./herb-worker.js',import.meta.url),{type:'module'})
  const pages=instancePages(models,{localFrame:true,...options,wind,publish:beds?.publish,size:source.size,reach:source.reach,
    extent:-ground.manifest.origin[0],rows:(p,r)=>herbRows(p,r,models,fixedReach),
    ...pageWorkers(spawn,{terrain:ground.recipe,...worker})})
  pages.object.name=worker.cushion?'Moss shoots':'Wildflowers'
  return {object:pages.object,reach:Math.max(source.reach,pages.full),wind,beds,stats:pages.stats,get settled(){return pages.settled},
    update(eye,time){wind?.at(time,eye);return pages.update(eye)},
    dispose(){
      pages.dispose()
      for(const model of models)for(const parts of model.levels)for(const part of parts)part.geometry.dispose()
      for(const m of materials.values()){
        m.dispose()
        m.map?.dispose()
        m.normalMap?.dispose()
      }
    }}
}
