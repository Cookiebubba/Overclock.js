import * as T from "../../../node_modules/three/build/three.webgpu.js"
import {instancePages} from '../../landscape/instance-pages.js'
import {plantWind} from '../../render/wind.js'
import {distanceTaper} from '../../render/placement-motion.js'
import {crownField} from '../../crown-field.js'
import {hash} from '../../landscape/noise.js'
import {shortFescue} from '../../landscape/short-fescue.js'
import {featherMoss} from '../../landscape/feather-moss.js'
import {reed,lily,reedBed} from './reed.js'
import {ramp} from './country.js'
import {broadleaf,twigTexture} from './woods.js'
import {tundra} from './tundra.js'
import {autumn,jungle} from './forest.js'
import {detailSurface} from './surface.js'
import {canopy} from './canopy.js'

const wetland=[
  {name:'alder',salt:732,n:2,range:191,lods:[22,58],forms:4,bend:.004,wood:true,canopy:true,shape:broadleaf,
    grow:(s,d)=>ramp(.23,.64,d)*(.42+.32*s.patch)},
  {name:'reeds',salt:131,n:16,range:69,lods:[7,25],bend:.055,shape:reed,weighted:true,
    grow:(s,d)=>s.reeds*.93},
  {name:'outer beds',salt:132,n:6,range:162,lods:[7,25,48],bend:.047,shape:(i,l)=>l===3?reedBed(i):reed(i,l),weighted:true,
    grow:s=>s.reeds},
  {name:'lilies',salt:203,n:5,range:30,lods:[],shape:lily,floating:true,
    grow:s=>ramp(.15,.36,s.depth)*ramp(.68,.4,s.depth)*ramp(-.07,-.28,s.patch)},
  {name:'moss',salt:202,side:2,n:16,range:5,lods:[1.2,2.3],scale:1.9,weighted:true,rest:true,
    shape:(i,l)=>featherMoss(i).shape(l+1),grow:s=>s.moss},
  {name:'rushes',salt:325,n:28,range:23,lods:[4,9],bend:.56,scale:4.5,
    shape:(i,l)=>shortFescue(i).shape(l),grow:(s,d)=>ramp(-.09,.11,d)*(.62+.54*s.patch)*(1-.6*s.moss)}
]
const habitats={wetland,tundra,autumn,jungle}

// Each stratum has its own persistent grid. The same square of ground
// always gets the same candidates, even across a change of detail.
export function populate(country,row,a,b,density=1){
  const out=[],{n,salt,id,forms=3,side=8}=row
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const k=hash(a*n+i,b*n+j,country.seed+salt)
    const r=q=>hash(k,salt,q)/4294967296
    const x=side*(a+(i+r(1))/n),z=side*(b+(j+r(2))/n)
    const s=country.sample(x,z),d=s.y-country.waterline
    const weight=row.weighted?1:id===country.from?1-s.t:s.t
    if(r(3)>=density*weight*row.grow(s,d,x,z))continue
    const size=(row.scale??1)*(.62+.72*r(4))
    const y=row.floating?country.waterline:s.y
    const yaw=r(5)*Math.PI*2
    out.push({x,y,z,size,yaw,shade:.68+r(6)*.55,form:k%forms})
  }
  return out
}

function material(row,maps){
  const m=new T.MeshStandardNodeMaterial({name:row.name,vertexColors:true,side:T.DoubleSide,
    roughness:row.floating?.48:.83})
  const scan=row.wood?maps?.bark:row.stone?maps?.stone:null
  if(scan)detailSurface(m,scan,row.wood)
  return m
}

// instancePages handles visibility, distance transitions, shadow views,
// field templates, motion history, placement matrices and page lifetime.
// Only the rooted model, its habitat and the placement rows vary here.
function layer(country,row,name,{density,contact,maps,wind:weather,...view}){
  const m=material(row,maps),light=row.wood?new T.MeshStandardMaterial({color:0x52602e}):null
  const leaf=row.wood?new T.MeshStandardMaterial({name:row.name+' leaves',side:T.DoubleSide,
    vertexColors:true,roughness:.83,...typeof OffscreenCanvas!=='undefined'?{map:twigTexture(),alphaTest:.34}:{}}):null
  const {side=8,range,forms=3,scale=1}=row
  let height=0
  const models=Array.from({length:forms},(_,i)=>{
    const box=new T.Box3()
    const levels=Array.from({length:1+row.lods.length},(_,l)=>{
      const g=row.shape(i,l)
      const parts=leaf?[{material:m,geometry:g.wood},{material:leaf,geometry:g.leaves}]:[{material:m,geometry:g}]
      for(const {geometry} of parts){
        geometry.computeBoundingBox()
        box.union(geometry.boundingBox)
      }
      return parts
    })
    const size=box.getSize(new T.Vector3()).multiplyScalar(scale)
    height=Math.max(height,size.y)
    // Reference distances are for a 900 pixel focal length. Let the
    // engine choose detail for the actual projection, including mirrors.
    const thresholds=row.lods.map(d=>900*Math.max(size.x,size.y,size.z)/d)
    const field=light?[{geometry:crownField(levels[1][1].geometry,{leafArea:.38,margin:.16}),material:light}]:[]
    return {id:name+'/'+i,height:box.max.y,tinted:true,levels,field,detail:{thresholds,cast:!row.floating}}
  })
  const far=row.canopy&&view.renderer
  const taper=far?null:distanceTaper(.79*range,range)
  const wind=row.bend?plantWind({from:weather,speed:2.3,strength:.3},
    {height,response:Math.min(.49,row.bend*height**.7*1.32),motion:Math.min(.85,height*.24)},taper):null
  const extent=Math.max(1024,country.settings.size)
  // Group 4 x 4 planting squares per forest page. Scaling both the
  // grid and the count preserves the coordinates fed to the seed hash.
  const block=far?{...row,side:side*4,n:row.n*4}:row
  const load=(a,b)=>populate(country,block,a,b,density)
  const pages=far?canopy(models,{...view,size:block.side,reach:range,extent,wind,load})
    :instancePages(models,{...view,size:side,reach:range,extent,load,
    ...wind?{wind}:{taper},
    rows:({data,key},reach)=>data.map(({x,y,z,size,form,yaw,shade},i)=>{
      const bed=row.rest&&contact?.(x,z)
      return {id:key+'/'+i,model:form,position:[x,bed?bed.y:y,z],scale:size,yaw,reach,
        tint:[shade,shade,shade],up:bed?[-bed.dx,1,-bed.dz]:undefined}
    })})
  pages.object.name=name
  return {pages,wind,dispose(){
    pages.dispose()
    for(const model of models){
      for(const parts of model.levels)for(const p of parts)p.geometry.dispose()
      for(const part of model.field)part.geometry.dispose()
    }
    light?.dispose();leaf?.map?.dispose();leaf?.dispose();m.dispose()
  }}
}

export function populations(country,{density=1,camera=new T.PerspectiveCamera(),sun=new T.DirectionalLight(),...options}={}){
  if(!(density>=0&&density<=4))throw RangeError('Invalid plant density')
  const group=new T.Group(),layers=[]
  if(density)for(const id of new Set([country.from,country.to]))for(const row of habitats[id]??[]){
    const l=layer(country,{...row,id},id+'/'+row.name,{density,camera,sun,...options})
    layers.push(l);group.add(l.pages.object)
  }
  return {group,fields:layers.map(l=>l.pages.field).filter(Boolean),
    get settled(){return layers.every(l=>l.pages.settled)},
    get counts(){return Object.fromEntries(layers.map(({pages})=>[pages.object.name,pages.stats().count]))},
    update(eye,time){
      let changed=false
      for(const {pages,wind} of layers){
        wind?.at(time,eye)
        if(pages.update(eye))changed=true
      }
      return changed
    },
    dispose(){for(const l of layers)l.dispose();group.clear()}}
}
