import {MeshStandardMaterial} from "../../node_modules/three/build/three.webgpu.js"
import {pageWorkers} from './region.js'
import {instancePages} from './instance-pages.js'
import {deadwood,woodStride,woodClearance,woodRadius} from './deadwood.js'
import {woodMaterial} from './wood-material.js'
import {castsWhole} from '../render/bare-shadows.js'
import {woodForm} from './wood-form.js'

// Assets arrive as a unit-length log centred on zero. Store them at
// about their natural proportions. Mesh fields are cooked BEFORE
// instancing. A unit cube stretched to ten metres by the instance would
// have just four field samples along the wood and a huge distance band.
export const woodAspect=20

// Roll round +Y first, then carry that axis onto the supported line.
export function woodRows({key,data:a},reach){
  const rows=[]
  for(let i=0;i<a.length;i+=woodStride){
    const up=[a[i+3],a[i+4],a[i+5]]
    const scale=Math.hypot(...up)/woodAspect,tint=a[i+9]
    rows.push({id:key+'/'+i/woodStride,position:[a[i],a[i+1],a[i+2]],up,
      scale,girth:a[i+6]/scale,yaw:a[i+7]*Math.PI*2,model:a[i+8],
      tint:[tint,.84*tint+.16,.65*tint+.35],reach})
  }
  return rows
}

export function woodModels(source,material,light,library={}){
  return source.models.map(({kind,asset,form,forms})=>{
    const wash=source.recipe?.[kind]?.wash
    const shape=Object.hasOwn(library,asset)?library[asset](form,forms,wash):woodForm(asset,form,wash)
    const levels=[0,1,2,3].map(n=>[{geometry:shape.shell(n).scale(1,woodAspect,1),material}])
    const detail={thresholds:[626,226,83],shadowThresholds:[825,302,103],minShadowPixels:6}
    // Indirect light needs the coarse closed silhouette, without the
    // custom broken-surface attribute only the visible shader reads.
    const field=light?[{geometry:levels.at(-1)[0].geometry.clone().deleteAttribute('wood'),material:light}]:[]
    return {id:kind+'-'+form,tinted:true,levels,detail,field}
  })
}

// Project the actual display transforms, including the lean and
// taper. Reuse the published placement lists even when GI is off.
export function woodFootprints(field,settings){
  const {margin,edge}=woodClearance(settings)
  function print(data,stroke){
    for(let i=0;i<data.length;i+=16){
      const d=Math.hypot(data[i],data[i+1],data[i+2])
      const x=data[i+12],z=data[i+14],a=data[i+4]*woodAspect*.5,b=data[i+6]*woodAspect*.5
      stroke(x-a,z-b,x+a,z+b,woodRadius(d,0)+margin,woodRadius(d,1)+margin,edge)
    }
  }
  return stroke=>{
    for(const pages of new Set(field.matrices.values()))for(const data of pages){
      if(stroke.page)stroke.page(data,print)
      else print(data,stroke)
    }
  }
}

export function woodRegion(ground,settings,{stand,stones,maps,film,skyView,library,...options}){
  const source=deadwood(ground,settings)
  if(!source.models.length)return null
  const material=castsWhole(woodMaterial({...maps,film,skyView,...settings.surface}))
  const light=new MeshStandardMaterial({color:0x706354})
  const models=woodModels(source,material,light,library)
  const spawn=()=>new Worker(new URL('./wood-worker.js',import.meta.url),{type:'module'})
  const pages=instancePages(models,{system:'wood',...options,size:source.size,reach:source.reach,
    extent:-ground.manifest.origin[0],rows:woodRows,
    ...pageWorkers(spawn,{terrain:ground.recipe,settings:source.recipe,stand,stones})})
  pages.object.name='Fallen wood'
  return {object:pages.object,field:pages.field,update:pages.update,stats:pages.stats,
    get settled(){return pages.settled},
    dispose(){
      pages.dispose()
      for(const model of models)for(const parts of [...model.levels,model.field])for(const p of parts)p.geometry.dispose()
      material.dispose();light.dispose()
    }}
}
