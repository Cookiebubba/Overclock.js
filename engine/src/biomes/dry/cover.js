import {Group,MeshStandardMaterial,MeshStandardNodeMaterial,DoubleSide,FrontSide} from "../../../node_modules/three/build/three.webgpu.js"
import {positionGeometry,smoothstep,texture,uv,vec2,vec3} from "../../../node_modules/three/build/three.tsl.js"
import {crownField} from '../../crown-field.js'
import {together} from '../../render/changes.js'
import {plantWind} from '../../render/wind.js'
import {distanceTaper} from '../../render/placement-motion.js'
import {instancePages} from '../../landscape/instance-pages.js'
import {pageWorkers} from '../../landscape/region.js'
import {stoneForm} from '../../landscape/stone-form.js'
import {stoneSurface} from '../../landscape/stone-material.js'
import {leafVeins} from '../../landscape/leaf-veins.js'
import {straw,thorn} from './plants.js'
import {populations,scatterRows,dryScatter} from './scatter.js'

const cuts={bunch:[96,31],shrub:[102,25],acacia:[170,54],block:[135,38],scree:[57,15]}
const bend={
  acacia:{height:8,response:.098,motion:.26},
  shrub:{height:.89,response:.36,motion:.18},
  bunch:{height:.73,response:.81,motion:.36}
}

export function dryModels(kind,skyView,maps,grain){
  const stone=!bend[kind],coarse=kind==='block'
  // Keep a common grain scale across boulders and small fragments.
  // The stone shader reads the joint and bed stored by stoneForm.
  const ambient=skyView?.mul(.64).add(.36)
  const material=stone&&maps?stoneSurface({
    grain:{...maps.sandy_gravel,size:.32},
    block:{...maps.rock_face_03,size:3.6,tint:[1.15,1.12,1.04],
      minerals:{size:1.79,mean:[.29,.208,.153],contrast:.68,grain:.46,relief:.87}}
  },null,ambient?.pow(1/1.75)):new MeshStandardNodeMaterial({
    name:kind,vertexColors:!stone,side:stone?FrontSide:DoubleSide,
    roughness:stone?.93:.84
  })
  if(stone&&maps)material.colorNode=material.colorNode.mul(vec3(.96,.62,.4))
  if(grain&&(kind==='acacia'||kind==='shrub')){
    // The first texture coordinate carries branch radius. Sample in
    // model space so the bark moves with a swaying trunk.
    const p=positionGeometry
    const a=texture(grain,vec2(p.x.add(p.z.mul(.57)),p.y.mul(.28)).mul(6.8)).sub(.5)
    const b=texture(grain,vec2(p.z.sub(p.x.mul(.42)),p.y.mul(.44)).mul(8.2)).sub(.5)
    const veins=a.g.add(b.r).abs()
    const wood=smoothstep(.0001,.008,uv().x)
    const tone=smoothstep(.015,.12,veins).mul(.67).sub(.58)
      .add(a.b.mul(.66)).add(b.g.mul(.48)).add(b.a.mul(.36))
    material.colorNode=vec3(tone.mul(wood).add(1).max(.19))
  }
  const veins=kind==='shrub'?leafVeins({style:'silky',contrast:1.24}):null
  if(veins){
    const pattern=texture(veins.map,vec2(uv().x.negate().max(0),uv().y)).rgb
    material.colorNode=material.colorNode?.mul(pattern)??pattern
  }
  if(stone&&!maps)material.color.setRGB(...(coarse?[.28,.166,.092]:[.34,.213,.128]))
  if(ambient&&!material.aoNode)material.aoNode=ambient
  const light=coarse||kind==='acacia'?new MeshStandardMaterial({color:coarse?0x916744:0x526031}):null
  const models=Array.from({length:populations[kind].forms},(_,i)=>{
    const seed=populations[kind].salt*73+i
    const shape=stone&&stoneForm(seed,.07+i*.068)
    const levels=[0,1,2].map(lod=>{
      const geometry=stone?shape.shell((coarse?[7,4,2]:[3,2,1])[lod]):
        kind==='bunch'?straw(seed,lod):thorn(seed,lod,kind==='acacia')
      return [{geometry,material}]
    })
    const detail={thresholds:cuts[kind],minPixels:.7,minShadowPixels:2}
    // The trees are built in unit space, then scaled at placement.
    // Keep open sky between their branches even when drawn far away.
    const blocker=coarse?levels[2][0].geometry:light?
      crownField(levels[0][0].geometry,{cell:.19,margin:.014,minRadius:.027,leafArea:.76}):null
    return {id:'dry-'+kind+'-'+i,tinted:true,levels,detail,
      field:blocker?[{geometry:blocker,material:light}]:[]}
  })
  function dispose(){
    for(const m of models)for(const [part] of m.levels)part.geometry.dispose()
    if(!coarse)for(const m of models)for(const part of m.field)part.geometry.dispose()
    light?.dispose()
    veins?.map.dispose()
    veins?.normalMap.dispose()
    material.dispose()
  }
  return {models,dispose}
}

// Use the same placements for the eye, mirrors, depth and sunlight. Let
// every projection choose detail independently. Wind samples shared time.
export function dryCover(world,{camera,renderer,sun,wind,skyView,maps,grain,detail=true}){
  const object=new Group(),bands=[]
  const types=[world.blend.from,world.blend.to]
  const active=kind=>{
    if(kind==='acacia')return types.includes('savanna')
    if(kind==='block'||kind==='scree')return types.some(id=>id!=='dunes')
    if(kind==='bunch')return types.some(id=>id!=='dunes')||world.lake
    return true
  }
  for(const [kind,{size,reach}] of Object.entries(populations)){
    if(!active(kind))continue
    const {models,dispose}=dryModels(kind,skyView,maps,grain)
    const taper=distanceTaper(.69*reach,reach)
    const flow=bend[kind]?plantWind({from:wind,speed:5,strength:.29,size:19},bend[kind],taper):null
    const spawn=()=>new Worker(new URL('./scatter-worker.js',import.meta.url),{type:'module'})
    const local=world.external.size?dryScatter(world,kind,detail):null
    const sources=local?{
      load:(x,z)=>local.page(x,z),
      async loadBatch(pages){
        await new Promise(r=>setTimeout(r,0))
        return pages.map(p=>local.page(p.x,p.z))
      }
    }:pageWorkers(spawn,{settings:world.settings,kind,detail})
    const pages=instancePages(models,{
      renderer,sun,camera,system:'plants',size,reach,extent:Math.max(512,world.scenery),
      rows:scatterRows,initialBatch:32,streamBatch:8,localFrame:true,
      ...(flow?{wind:flow}:{taper}),
      ...sources
    })
    pages.object.name='Dry '+kind
    object.add(pages.object)
    bands.push({pages,flow,kind,dispose})
  }
  return {object,fields:bands.map(b=>b.pages.field).filter(Boolean),
    update(eye,time){
      let changed=false
      for(const {pages,flow} of bands){
        flow?.at(time,eye)
        changed=together(changed,pages.update(eye))
      }
      return changed
    },
    settled:()=>bands.every(b=>b.pages.settled),
    stats:()=>Object.fromEntries(bands.map(({kind,pages})=>{
      const s=pages.stats()
      return [kind,{count:s.count,resident:s.resident,queued:s.queued,revision:s.revision}]
    })),
    dispose(){
      for(const b of bands){b.pages.dispose();b.dispose()}
      object.clear()
    }}
}
