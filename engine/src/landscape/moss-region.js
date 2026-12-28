import {MeshStandardNodeMaterial} from "../../node_modules/three/build/three.webgpu.js"
import {attribute,mix,positionGeometry,positionLocal,positionWorld,smoothstep,texture,varying,vec3} from "../../node_modules/three/build/three.tsl.js"
import {detailRadius} from '../render/detail.js'
import {projectedNormal,projectedSlope,tilePattern,layerSample} from '../render/layer-sample.js'
import {pageWorkers} from './region.js'
import {groundPatches} from './ground-patches.js'
import {mossSettings,mossSize} from './moss.js'

export function mossRegion(ground,stand,floor,options,{renderer,loader,skyView,maps,rest=0,turf}){
  const settings=mossSettings(options)
  const depth=settings.turfDepth
  if(depth&&typeof turf!=='function')throw Error('Moss edges need a turf material')
  const {size=.45,tint=[1,1,1]}=options.surface??{}
  if(!Number.isFinite(size)||size<=0||!Array.isArray(tint)||tint.length!==3||
      !tint.every(v=>Number.isFinite(v)&&v>=0&&v<=6))throw RangeError('Invalid moss surface')
  // Keep the support under loose pieces until they have sunk out of sight.
  const near=Math.max(settings.reach*.65,rest,detailRadius(renderer,'moss'))
  const far=near+settings.reach*.35
  const spawn=()=>new Worker(new URL('./moss-worker.js',import.meta.url),{type:'module'})
  const material=new MeshStandardNodeMaterial({roughness:.91})
  const p=positionWorld.xz,st=p.div(size),pattern=tilePattern(p,size*.71)
  const sample=m=>layerSample(texture(m),st,null,pattern)
  const leaf=sample(maps.diffuse).rgb
  let colour=leaf.mul(vec3(...tint))
  let slope=projectedSlope(sample(maps.normal),vec3(1,0,0),vec3(0,0,1))
  if(depth){
    // The soil starts at a different height at each vertex. Include
    // retraction of this patch in the thickness reaching the pixel.
    const margin=attribute('uv','vec2')
    const thickness=varying(margin.x.sub(.5).add(positionLocal.y.sub(positionGeometry.y)))
    const growth=smoothstep(0,depth,thickness.mul(leaf.g.mul(1.37).add(.65)))
    const edge=margin.y.mul(growth.oneMinus())
    const base=turf(positionWorld,edge)
    colour=mix(colour.mul(attribute('color','vec3')),base.c,edge)
    slope=mix(slope,base.b,edge)
  }
  material.colorNode=colour
  material.normalNode=projectedNormal(slope)
  if(skyView)material.aoNode=skyView.pow(1.75)
  return groundPatches({name:'Moss',size:mossSize,renderer,extent:-ground.manifest.origin[0],
    near,far,uv:depth?'unorm16':false,vertexColors:!depth,materials:new Map([['moss',material]]),counters:[],
    loader:loader??pageWorkers(spawn,{terrain:ground.recipe,stand,floor,settings})})
}
