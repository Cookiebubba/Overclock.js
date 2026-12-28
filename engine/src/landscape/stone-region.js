import {pageWorkers} from './region.js'
import {FrontSide,Group,MeshStandardNodeMaterial} from "../../node_modules/three/build/three.webgpu.js"
import {float,mix,uv,positionWorld,vec2,vec3,vec4} from "../../node_modules/three/build/three.tsl.js"
import {layerPair,projectedNormal,projectedSlope,tilePattern} from '../render/layer-sample.js'
import {distanceTaper} from '../render/placement-motion.js'
import {detailRadius} from '../render/detail.js'
import {together} from '../render/changes.js'
import {groundPatches} from './ground-patches.js'
import {gravelContact} from './gravel-contact.js'
import {soilSettings,soilShading,soilSize} from './loose-soil.js'
import {gritSettings,gritSize} from './stone-grit.js'
import {instancePages} from './instance-pages.js'
import {deposits,stoneStride} from './deposits.js'
import {stoneBeds} from './boulder-beds.js'
import {stoneModels,stoneSurface} from './stone-material.js'

export function stoneRows({key,data},reach){
  const a=data.stones??data
  const rows=[]
  for(let i=0;i<a.length;i+=stoneStride){
    const scale=a[i+4]
    rows.push({id:key+'/'+i/stoneStride,position:[a[i],a[i+1],a[i+2]],
      scale,girth:a[i+3]/scale,depth:a[i+5]/scale,yaw:a[i+6]*(2*Math.PI),
      up:[a[i+7],a[i+8],a[i+9]],tint:[a[i+10],a[i+11],a[i+12]],model:a[i+13],reach,variation:data.ages?.[i/stoneStride]})
  }
  return rows
}

function grainSurface({grain,roots},skyView,{clods=false,gravel=false,film}={}){
  const material=new MeshStandardNodeMaterial({roughness:.89})
  const x=vec3(1,0,0),z=vec3(0,0,1),p=positionWorld.xz
  const plane=gravel?p.add(positionWorld.y.mul(vec2(.63,-.46))):p
  const st=plane.div(grain.size*.137)
  const tone=grain.diffuse.sample(st).rgb.mul(vec3(5.7,8.15,11.73)).clamp(.34,2.18)
  let slope=projectedSlope(grain.normal.sample(st),x,z)
  material.shadowSide=FrontSide
  if(skyView)material.aoNode=skyView.pow(1.75)
  if(gravel){
    const nodes={colorNode:tone,normalNode:projectedNormal(slope),roughnessNode:float(.79)}
    return Object.assign(material,film?film.stone(nodes,positionWorld):nodes)
  }
  let earth=tone.mul(vec3(.062,.052,.039))
  if(roots){
    const mat=layerPair(roots,p.div(roots.size),null,tilePattern(p,roots.size*.68))
    earth=mix(earth,mat.diffuse.rgb.mul(vec3(...roots.tint)),uv().y)
    const root=projectedSlope(mat.normal,x,z)
    if(clods){
      const shade=tone.r.mul(1.48).sub(.41).clamp(.22,1.86)
      earth=earth.mul(shade)
      slope=vec4(slope.xyz.mul(1.29).add(root.xyz.mul(uv().y.mul(roots.relief??1))),slope.w)
    }else slope=mix(slope,root,uv().y)
  }
  material.colorNode=mix(tone,earth,uv().x)
  material.normalNode=projectedNormal(slope)
  return material
}

const grainWorker=()=>new Worker(new URL('./stone-grit-worker.js',import.meta.url),{type:'module'})

function gritPages(ground,settings,models,maxWidth,renderer,skyView,maps){
  const {reach,spread,diameter,depth}=gritSettings(settings.grit)
  const near=Math.max(reach*.6,detailRadius(renderer,'grit')),far=near+reach*.4
  const material=grainSurface(maps,skyView)
  // Give one worker a copy of just the finest positions and indices.
  // It can follow a rounded shell and the chips in a fractured edge.
  let radius=0
  const shells=models.map(({levels})=>{
    const g=levels[0][0].geometry
    const sphere=g.boundingSphere
    radius=Math.max(radius,sphere.radius+sphere.center.length())
    return {position:g.attributes.position.array,index:g.index.array}
  })
  // Allow the largest rotated shell to extend beyond the page, plus
  // its soil and grains. Reserve another half metre for the worker.
  const padding=.5+maxWidth*radius+Math.max(spread+diameter[1],depth/.51+.02)
  return groundPatches({name:'Stone fragments',size:gritSize,renderer,extent:-ground.manifest.origin[0],
    near,far,padding,materials:new Map([['grit',material]]),uv:true,counters:['grains','support'],
    loader:pageWorkers(grainWorker,{terrain:ground.recipe,settings,shells})})
}

function gravelDetail(terrain,shape,near){
  let worker
  // patchRefinement keeps only one outstanding request. Keep the
  // original arrays on the main thread until the eye moves away.
  // Finish rolling back the edges before a short-range soil layer
  // starts to retract the grains.
  const fit=Math.min(1,near/(shape.radius+shape.fade))
  return {radius:shape.radius*fit,fade:shape.fade*fit,lead:.31,keep:.37,assets:['gravel'],
    load(patch){
      worker??=new Worker(new URL('./gravel-worker.js',import.meta.url),{type:'module'})
      return new Promise((ok,fail)=>{
        worker.onerror=e=>fail(Error('Gravel worker failed. '+e.message))
        worker.onmessage=({data})=>data.error?fail(Error(data.error)):ok(data)
        const {print,...mesh}=patch
        worker.postMessage({terrain,patch:mesh,shape})
      })
    },
    dispose(){worker?.terminate()}}
}

function soilPages(ground,settings,renderer,skyView,maps,film){
  const options=soilSettings(settings.fines),shade=soilShading(options)
  const {reach,diameter,gravel}=options
  const near=Math.max(reach*.55,detailRadius(renderer,'fines')),far=near+reach*.45
  const materials=new Map([['grit',grainSurface(maps,skyView,{clods:true})]])
  if(gravel?.density)materials.set('gravel',grainSurface(maps,skyView,{gravel:true,film}))
  const refinement=gravel?.density&&gravel.smoothing?.amount?gravelDetail(ground.recipe,gravel.smoothing,near):null
  const contact=shade?gravelContact(soilSize,shade,near,far,renderer?.backend):null
  const pages=groundPatches({name:'Loose soil',size:soilSize,renderer,extent:-ground.manifest.origin[0],refinement,publish:contact?.publish,
    near,far,padding:.5+Math.max(diameter[1],gravel?.diameter[1]??0)*.5,materials,uv:true,counters:['grains','support'],
    loader:pageWorkers(grainWorker,{terrain:ground.recipe,settings})})
  return {pages,contact}
}

export function stoneRegion(ground,settings,{maps,film,skyView,groundHeight,clearance,maskScale,...options}){
  const object=new Group(),surface={groundHeight,soilContact:settings.soilContact}
  const material=stoneSurface(maps,film,skyView,surface)
  const aged=settings.lichen?stoneSurface(maps,film,skyView,{...surface,lichen:settings.lichen}):null
  const bands=[],geometries=[]
  const sources={}
  for(const kind of ['boulders','cobbles','pebbles'])
    sources[kind]=deposits(ground,{...settings[kind],kind,tint:settings.tint})
  const beds=clearance?stoneBeds(clearance,sources):null
  for(const [kind,{size,reach,recipe,shards}] of Object.entries(sources)){
    if(!recipe.density)continue
    const growth=aged&&kind!=='pebbles'
    const models=stoneModels(recipe,growth?aged:material,shards,!!maps.block.minerals)
    if(growth)for(const model of models)model.variation=true
    for(const model of models){
      for(const parts of model.levels)for(const p of parts)geometries.push(p.geometry)
      for(const p of model.field)geometries.push(p.geometry)
    }
    const spawn=()=>new Worker(new URL('./deposit-worker.js',import.meta.url),{type:'module'})
    const prepare=kind==='boulders'&&clearance?.stemHeight!==undefined&&maskScale!==undefined?
      {clearance,maskScale}:null
    const taper=distanceTaper(recipe.taper,reach,detailRadius(options.renderer,'stones'))
    // Some centres are above the soil. Contract into the buried part
    // of the tilted stone instead of leaving its last few pixels aloft.
    if(taper)taper.pivot=-Math.max(0,(kind==='boulders'?.81:.66)-recipe.burial)
    const pages=instancePages(models,{system:'stones',...options,size,taper,reach:taper?.far??reach,
      initialBatch:recipe.stream?.initialBatch,streamBatch:recipe.stream?.batch,
      shadowSlack:recipe.shadowSlack,publish:beds?.[kind],extent:-ground.manifest.origin[0],rows:stoneRows,
      ...pageWorkers(spawn,{terrain:ground.recipe,settings,kind,prepare})})
    object.add(pages.object)
    bands.push({kind,pages,stream:recipe.stream,light:models[0].field[0]?.material})
    if(kind==='boulders'&&settings.grit){
      const grit=gritPages(ground,settings,models,sources.boulders.maxWidth,options.renderer,skyView,maps)
      object.add(grit.object)
      bands.push({kind:'grit',pages:grit})
    }
  }
  const soil=settings.fines&&soilPages(ground,settings,options.renderer,skyView,maps,film)
  if(soil){object.add(soil.pages.object);bands.push({kind:'fines',pages:soil.pages})}
  const contact=soil?.contact
  object.name='Deposits'
  return {object,beds,contact,fields:bands.map(b=>b.pages.field).filter(Boolean),
    get settled(){return bands.every(b=>b.pages.settled)},
    update(eye){
      let news=false
      for(const b of bands)news=together(news,b.pages.update(eye))
      contact?.update(eye)
      return news
    },
    stats:()=>({...Object.fromEntries(bands.map(({kind,pages,stream})=>
      [kind,stream?{...pages.stats(),stream}:pages.stats()])),...contact&&{contact:contact.stats()}}),
    dispose(){
      for(const b of bands){b.pages.dispose();b.light?.dispose()}
      for(const g of geometries)g.dispose()
      material.dispose();aged?.dispose();contact?.dispose()
      object.removeFromParent()
    }}
}
