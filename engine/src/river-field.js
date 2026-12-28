import {movingObject} from './scene/motion.js'
import * as T from "../node_modules/three/build/three.webgpu.js"
import {vec3,vec4,float,If,Loop,Break,uniform,mix,smoothstep} from "../node_modules/three/build/three.tsl.js"
import {volumeGrid} from './volume-grid.js'
import {surfaceVoxels} from './indirect.js'

// One byte per cell, three separable sweeps. Distance in the L1 metric
// permits skipping empty cells without allocating a second GPU texture.
export function taxicab(values,[w,h,d]){
  if(values.length!==w*h*d)throw RangeError('Invalid distance field dimensions')
  function scan(first,stride,n){
    let best=252
    for(let i=first,end=first+n*stride;i<end;i+=stride){
      best=Math.min(values[i],best+1)
      values[i]=best
    }
    best=252
    for(let i=first+(n-1)*stride;i>=first;i-=stride){
      best=Math.min(values[i],best+1)
      values[i]=best
    }
  }
  for(let j=0;j<h*d;j++)scan(j*w,1,w)
  for(let z=0;z<d;z++)for(let x=0;x<w;x++)scan(x+z*w*h,w,h)
  for(let i=0;i<w*h;i++)scan(i,w*h,d)
}

const dimensions=ultra=>ultra?[176,128,544]:[128,96,384]
// Paving has a separate, coarser volume. Keep the finer canal grid
// intact and allow towns without a river to trace the wet ground.
const landSize=ultra=>ultra?[448,112,320]:[288,72,208]
export function pavingBox(limits,ultra){
  const [l,r,t,b]=limits??[-50,50,-50,50]
  const size=landSize(ultra)
  const step=Math.max((r-l+6)/size[0],(b-t+6)/size[2],22/size[1])
  const extent=size.map(n=>step*n)
  const min=[(l+r-extent[0])*.5,-3,(t+b-extent[2])*.5]
  return {size,min,extent,step}
}

export function fieldBox(channel,limits,ultra){
  const [,,start,end]=limits??[0,0,channel.start,channel.end]
  const size=dimensions(ultra)
  const step=Math.max(.12,(channel.right-channel.left+12)/size[0],17/size[1],(end-start+12)/size[2])
  const extent=size.map(n=>step*n)
  const min=[(channel.left+channel.right-extent[0])*.5,channel.level+.045,(start+end-extent[2])*.5]
  return {size,min,extent,step}
}

// Both the worker snapshot and synchronous fallback use this filter.
// The worker reconstructs detached meshes from the accepted records.
export function reflectionSource(o,water,distant){
  if(!o.isMesh||water&&(o===water||o.parent===water)||o.userData.riverSurface||
    o.material.transparent||o.geometry.isInstancedBufferGeometry||o.isInstancedMesh||
    movingObject(o)||o.userData.noField)return false
  if(distant?.size)for(let p=o;p;p=p.parent)if(distant.has(p))return false
  return true
}

export function encodeField(town,box,grid){
  const [w,h,d]=box.size
  const data=new Uint8Array(grid.width*grid.height*4)
  const distance=new Uint8Array(w*h*d)
  surfaceVoxels(town.root,box,grid,data,o=>reflectionSource(o,town.water,town.distant))
  for(let y=0;y<h;y++)for(let z=0;z<d;z++){
    const offset=grid.index(0,z,y)*4+3
    const base=w*(y+z*h)
    for(let x=0;x<w;x++)distance[base+x]=data[offset+4*x]?0:252
  }
  taxicab(distance,box.size)
  for(let y=0;y<h;y++)for(let z=0;z<d;z++){
    const offset=grid.index(0,z,y)*4+3
    const base=w*(y+z*h)
    for(let x=0;x<w;x++){
      const a=offset+4*x
      // Reserve two codes to toggle light from virtual rooms without
      // rebuilding the field or changing travel through empty cells.
      data[a]=data[a]===0?Math.min(249,distance[base+x]):data[a]===156?250:
        data[a]===144?251:data[a]===254?252:252+data[a]/85
    }
  }
  return data
}

// Filled once per map. The stored RGB represents material reflectance.
// Evaluate light clusters at the hit so moving sources can light unseen walls.
const canalData=new WeakMap(),pavingData=new WeakMap()
export function riverField(settings,lights,paving=false){
  const cache=paving?pavingData:canalData
  const ultra=settings.preset==='ultra'
  const [w,h,d]=paving?landSize(ultra):dimensions(ultra)
  const grid=volumeGrid(w,d,h)
  const field=new T.DataTexture(new Uint8Array(4),1,1)
  field.needsUpdate=true
  const origin=uniform(new T.Vector3()),size=vec3(w,h,d),scale=uniform(0)
  const sun=uniform(0),warm=uniform(0),fixtureEnabled=uniform(0),active=uniform(0),fog=uniform(0)
  const occupied=uniform(0)
  let current
  function capture(town){
    sun.value=settings.sun?(settings.twilight?.84:2.4):.23
    warm.value=+settings.lanterns
    occupied.value=+settings.windowInteriors
    const control=town?.fieldLightControl
    fixtureEnabled.value=+(!control||!!settings[control])
    fog.value=+(settings.volumetrics&&settings.froxelFog)
    active.value=+(settings.worldReflections && (!paving||settings.puddleReflections && settings.wetOptics && settings.wetness && !settings.snowfall))
    const staged=town?.fields
    const prepared=staged?.[paving?'paving':'canal']
    if(staged&&staged.ultra===ultra&&!staged.done&&!prepared){active.value=0;return}
    if(current===town)return
    if(!active.value){current=null;return}
    current=town
    scale.value=0
    if(!town || (!paving&&!town.materials.channel))return
    const box=paving?pavingBox(town.materials.limits,ultra):fieldBox(town.materials.channel,town.materials.limits,ultra)
    let data=cache.get(town)
    if(!data||data.length!==4*grid.width*grid.height){
      data=prepared?.length===4*grid.width*grid.height?prepared:encodeField(town,box,grid)
      cache.set(town,data)
    }
    origin.value.fromArray(box.min)
    scale.value=1/box.step
    if(field.image.width!==grid.width)field.dispose()
    field.image={data,width:grid.width,height:grid.height}
    field.needsUpdate=true
  }
  // Filter radiance after decoding each neighbouring occupancy code.
  // Interpolating the IDs themselves could turn an unlit wall into a pane.
  function filteredEmission(hit,rough){
    const at=hit.sub(.5)
    const base=at.floor().toVar(),f=at.fract().toVar()
    const energy=(x,y,z)=>{
      const id=grid.load(field,base.add(vec3(x,y,z)).xzy).a.mul(255).round().toVar()
      const pane=id.equal(250).select(occupied,id.equal(251).select(occupied.oneMinus(),id.equal(254).toFloat()))
      const fixture=id.equal(252).select(fixtureEnabled,id.equal(255).toFloat())
      return pane.mul(.68).add(fixture.mul(2.23))
    }
    const row=(y,z)=>mix(energy(0,y,z),energy(1,y,z),f.x)
    const slice=z=>mix(row(0,z),row(1,z),f.y)
    return mix(slice(0),slice(1),f.z).mul(smoothstep(.135,.36,rough).mul(.72).oneMinus())
  }
  function sample(start,dir,rough){
    const result=vec4(0).toVar()
    If(scale.greaterThan(0).and(dir.y.greaterThan(.001)),()=>{
      const ray=dir.toVar()
      // Lift street hits out of their own voxels, including sloped
      // bridge decks. River rays enter from just below the field.
      const lift=paving?vec3(0,1.08,0):vec3(0)
      const from=start.sub(origin).mul(scale).add(lift).toVar()
      // Account for up to one voxel of rounding on each axis when
      // converting centre-to-centre distance into a safe travel bound.
      const rate=float(1).div(ray.abs().dot(vec3(1))).toVar()
      const t=from.y.negate().add(.001).div(ray.y.max(.001)).max(.37).toVar()
      Loop(paving?(ultra?40:29):(ultra?52:38),()=>{
        const p=from.add(ray.mul(t)).toVar()
        const room=p.min(size.sub(p)).toVar()
        If(room.x.min(room.y).min(room.z).lessThan(0),()=>{Break()})
        const cell=grid.load(field,p.floor().xzy).toVar()
        const value=cell.a.mul(255).round().toVar()
        const lantern=value.equal(252)
        If(value.greaterThanEqual(250).and(lantern.not().or(fixtureEnabled.greaterThan(0))),()=>{
          const hit=p.div(scale).add(origin).toVar()
          const local=lights?lights.scatter(hit,float(1)).min(5):vec3(0)
          const dusk=vec3(.078,.142,.225).mul(sun).mul(smoothstep(0,34,p.y).mul(.84).add(.37))
          const diffuse=cell.rgb.mul(local.mul(.43).add(dusk))
          const pane=value.equal(250).select(occupied,value.equal(251).select(occupied.oneMinus(),value.greaterThan(253).toFloat()))
          const lamp=paving?filteredEmission(p,rough):value.greaterThan(254).or(lantern).select(7.7,pane.mul(1.22))
          const radiance=diffuse.add(vec3(1,.349,.068).mul(lamp).mul(warm))
          const haze=t.div(scale).mul(-.026).exp()
          const color=mix(vec3(.028,.064,.103),radiance,haze)
          const confidence=paving?smoothstep(.23,1.4,t.div(scale)):float(1)
          result.assign(vec4(color,confidence))
          Break()
        })
        t.addAssign(lantern.select(.76,value.sub(3).mul(rate).max(.76)))
      })
    })
    return result
  }
  return {capture,sample,active,fog,dispose:()=>field.dispose()}
}
