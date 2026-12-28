import {Group,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {uniform} from "../../node_modules/three/build/three.tsl.js"
import {plantPopulation} from '../plant-stand.js'
import {detailRadius} from '../render/detail.js'
import {together} from '../render/changes.js'
import {treeMeshMask} from '../render/tree-transition.js'
import {crownSky} from '../render/tree-cards.js'
import {plantBounds} from '../render/plant-atlas.js'
import {virtualOf} from '../virtual/index.js'
import {treeStride} from './forest.js'

// Use the same metre cutoff for a 3D tree and its distant silhouette.
// Treat even the smallest trees as solid in walking distance. Tall trees
// have to hold up for longer. The far cap also bounds the incoming pages.
export function treeDetail({minimum=36,ratio=6,maximum=175,fade=0,temporalFade=false}={}){
  if(![minimum,ratio,maximum].every(n=>Number.isFinite(n)&&n>0)||maximum<minimum||!Number.isFinite(fade)||fade<0)
    throw RangeError('Invalid tree detail range')
  if(typeof temporalFade!=='boolean')throw RangeError('Invalid temporal tree fade')
  return {minimum,ratio,maximum,fade,temporalFade}
}

export function treeCells(page,models,detail){
  const {minimum,ratio,maximum,fade=0}=detail
  const rows=new Map(),a=page.data
  for(let i=0;i<a.length;i+=treeStride){
    const x=a[i],y=a[i+1],z=a[i+2],height=a[i+3],model=a[i+6]
    const cell=Math.floor(x/16)+','+Math.floor(z/16)
    if(!rows.has(cell))rows.set(cell,[])
    rows.get(cell).push({id:page.key+'/'+i/treeStride,position:[x,y,z],model,
      scale:height/models[model].height,girth:a[i+5],yaw:a[i+4]*2*Math.PI,
      reach:Math.min(maximum,Math.max(minimum,height*ratio))+fade})
  }
  return [...rows.values()]
}

const SOFTLY=1500
// detail.clusters: another range for when the trees are virtual geometry.
// As clusters a tree costs less the smaller it is seen, so it can stay one
// until its picture can hardly be told from it. It applies once they are.
export function forestMeshes(source,models,options){
  const {region,size}=source
  const {attachments}=options
  const focus=new Vector3()
  const system=options.system??'trees'
  // Extend the solid part for an explicit request before building
  // either representation. At the outermost page no fade is needed.
  const minimum=Math.max(detailRadius(options.renderer,system),attachments?.far??0)
  if(minimum>source.radius)throw RangeError('Tree detail extends outside the forest region')
  const rangeOf=settings=>{
    const detail=treeDetail(settings)
    if(detail.fade&&detail.maximum+detail.fade>source.radius)throw RangeError('Tree fade extends outside the forest region')
    detail.minimum=Math.max(detail.minimum,minimum)
    detail.maximum=Math.max(detail.maximum,minimum)
    if(detail.fade)detail.fade=Math.min(detail.fade,source.radius-detail.maximum)
    return detail
  }
  const {clusters:longer,...given}=options.detail??{},detail=rangeOf(given)
  let later=longer?rangeOf({...given,...longer}):null,coming=null
  // What the shaders of trees and of their pictures compare with.
  const fades=detail.fade>0||later?.fade>0,least=(k,v)=>k==='fade'?Math.max(v,.01):v
  const band=fades?Object.fromEntries(Object.entries(detail).map(([k,v])=>[k,uniform(least(k,v))])):null
  // Trees that stay themselves for longer hand over to pictures that look
  // like them (tree-cards.js). Where others have been seen it takes SOFTLY ms.
  if(band&&later)band.alike=uniform(0)
  let since=null
  // Reuse the shader for shapes of one height, including shared bark.
  const masks=new Map()
  // Beyond the probes of the lighting a tree has the sky of its picture.
  const sky=longer&&options.crowns&&virtualOf(options.renderer)?({height,levels})=>crownSky(height,plantBounds(levels[0],height,0).width*height,options):()=>null
  const live=fades?models.map(model=>{
    const {height}=model
    if(!masks.has(height))masks.set(height,treeMeshMask(height,focus,band))
    return {...model,visibilityNode:masks.get(height),skyBeyond:sky(model)}
  }):models
  const plants=plantPopulation(live,{...options,system,focus,track:true,first:true})
  let cx,cz,loaded=-1,pages=new Map()
  const step=Math.min(size,64)
  // A lighting cube can see farther than the near mesh. Include its
  // corners and the crowns of trees with a root just outside the cube.
  const radiusOf=detail=>Math.max(detail.maximum+detail.fade,plants.field?228:0)+step*.72
  function* around(x,z,radius){
    for(let j=Math.floor((z-radius)/size);j<=Math.floor((z+radius)/size);j++)
      for(let i=Math.floor((x-radius)/size);i<=Math.floor((x+radius)/size);i++){
        const dx=Math.max(0,Math.abs(x-(i+.5)*size)-size/2)
        const dz=Math.max(0,Math.abs(z-(j+.5)*size)-size/2)
        if(dx*dx+dz*dz>radius*radius)continue
        const key=i+','+j,page=region.resident.get(key)
        if(page?.data.length)yield [key,page]
      }
  }
  // The trees of the longer range, some pages a frame. When all are there,
  // they and the pictures change over together.
  function extend(x,z){
    coming??=new Map()
    const next=new Map()
    let fresh=0
    for(const [key,page] of around(x,z,radiusOf(later))){
      let item=coming.get(key)
      if(item?.page!==page){
        if(++fresh>6)return false
        coming.set(key,item={page,cells:treeCells(page,models,later).map(plants.prepare)})
      }
      next.set(key,item)
    }
    Object.assign(detail,later)
    if(band)for(const [k,v] of Object.entries(later))band[k].value=least(k,v)
    since=plants.relieved?performance.now():-Infinity
    later=coming=null
    plants.replace([...next.values()].flatMap(v=>v.cells))
    pages=next
    return true
  }
  function refresh(eye){
    const moved=!focus.equals(eye)&&'walked'
    focus.copy(eye)
    const x=Math.round(eye.x/step)*step,z=Math.round(eye.z/step)*step
    const count=region.stats().loaded
    if(later&&plants.clusters&&extend(x,z)){cx=x;cz=z;loaded=count;return true}
    if(cx===x&&cz===z&&count===loaded)return moved
    cx=x;cz=z;loaded=count
    const next=new Map()
    let changed=false
    for(const [key,page] of around(x,z,radiusOf(detail))){
      let item=pages.get(key)
      if(item?.page!==page){
        item={page,cells:treeCells(page,models,detail).map(plants.prepare)}
        changed=true
      }
      next.set(key,item)
    }
    if(!changed&&next.size===pages.size)return moved
    const news=plants.replace([...next.values()].flatMap(v=>v.cells))
    pages=next
    return news.length?news:moved
  }
  const object=attachments?new Group().add(plants.group,attachments.object):plants.group
  return {focus,detail,band,object,field:plants.field,get settled(){return plants.settled&&!(later&&plants.clusters)},
    // Returns what that changes (render/changes.js).
    update(eye){
      let news=refresh(eye)
      if(since!==null&&band?.alike){
        band.alike.value=Math.min(1,(performance.now()-since)/SOFTLY)
        if(band.alike.value===1)since=null
        news=true
      }
      return together(news,attachments?.update(eye,pages,detail)??false)
    },
    measure:()=>({eye:plants.selection(options.camera,true),shadows:plants.shadows()}),
    stats:()=>({...plants.stats(),detail:{...detail},pages:pages.size,eye:plants.selection(options.camera),sun:plants.selection(options.sun.shadow.camera),shadows:plants.shadows()}),
    dispose(){
      attachments?.dispose()
      plants.dispose()
      object.removeFromParent()
    }}
}
