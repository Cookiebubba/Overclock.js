import {Group} from "../../node_modules/three/build/three.webgpu.js"
import {If,positionWorld,float} from "../../node_modules/three/build/three.tsl.js"
import {lampShadows} from '../lamp-shadows.js'
import {pointBatch} from './point-batch.js'

// Shadow slots refer to one static bake. A light moved away from its
// origin, or enlarged beyond its caster set, must never use the old data.
export function shadowSources(lights,{names,ignore=[],resolution=128,panes={}}={}){
  if(!Number.isSafeInteger(resolution)||resolution<8||resolution%8||resolution>256||
    !panes||typeof panes!=='object'||Array.isArray(panes)||Object.values(panes).some(r=>!Number.isFinite(r)||r<0||r>.6)||
    ![names??[],ignore].every(a=>Array.isArray(a)&&Array.from(a).every(n=>typeof n==='string')))
    throw RangeError('Invalid point shadow settings')
  const include=names?new Set(names):null
  const slots=new Map(),sources=[],skipped={}
  function skip(reason){skipped[reason]=(skipped[reason]??0)+1}
  for(const p of lights){
    if(include&&!include.has(p.name))continue
    if(!(p.distance>0&&p.distance<=16)){skip('unbounded or over 16 m');continue}
    const h=Object.hasOwn(panes,p.name)?panes[p.name]:0
    slots.set(p,sources.length)
    sources.push({limit:16,pane:[...p.position.toArray(),h],radius:p.distance})
  }
  function slot(p){
    const i=slots.get(p)
    if(i==null)return -1
    const {pane,radius}=sources[i],{x,y,z}=p.position
    return x===pane[0]&&y===pane[1]&&z===pane[2]&&p.distance>0&&p.distance<=radius?i:-1
  }
  function invalid(){
    let count=0
    for(const p of slots.keys())if(slot(p)<0)count++
    return count
  }
  return {sources,slot,skipped,invalid,resolution,options:{skip,ignore:new Set(ignore)}}
}

// Soften the inverse square falloff at a finite source. Three clamps its
// denominator to .01. Cancel that term once, leaving the cutoff untouched.
export function sourceSpread(distance2,radius2){
  return distance2.max(.01).div(distance2.add(radius2).max(.01))
}

// Supply free world-space PointLights. Add group to the scene and give
// the same lights to createWorld for bounce. When requested, bake before
// replacing static sources with draw proxies. Recreate on geometry edits.
export function pointSet(renderer,lights,{grid=false,root,shadows=null,sourceRadius=0}={}){
  if(!Number.isFinite(sourceRadius)||!Number.isFinite(Math.fround(sourceRadius**2))||sourceRadius<0||
     sourceRadius>0&&lights.some(p=>p?.decay!==2))
    throw RangeError('Expected a non-negative source radius and inverse square falloff')
  if(new Set(lights).size!==lights.length||lights.some(p=>!p?.isPointLight||p.parent||p.castShadow||!p.position.toArray().every(Number.isFinite)))
    throw TypeError('Expected distinct unparented point lights without individual shadows')
  const group=new Group(),batches=[]
  const plan=shadows?shadowSources(lights,shadows):null
  let cache
  if(plan?.sources.length){
    if(!root?.isObject3D||!renderer?.backend?.isWebGPUBackend)
      throw Error('Point shadows require a static root and WebGPU')
    root.updateWorldMatrix(true,true)
    cache=lampShadows(plan.resolution,plan.sources.length)
    try{
      cache.load(renderer,{root,casterOptions:plan.options},plan.sources,{lampShadows:true})
    }catch(error){cache.dispose();throw error}
  }
  function shade(power,position,slot){
    const visible=float(1).toVar()
    If(slot.greaterThanEqual(0),()=>{
      visible.assign(cache.sample(positionWorld.sub(position),slot))
    })
    return power.mul(visible)
  }
  for(let k=0;k<lights.length;k+=64){
    const part=lights.slice(k,k+64)
    const cast=!!cache&&part.some(p=>plan.slot(p)>=0)
    const b=pointBatch(renderer,part.length,cast?shade:null,
      {grid:grid&&part.length>16,activeOnly:true,sourceRadius,parameter:cast?plan.slot:null})
    for(let i=0;i<part.length;i++)b.points[i]=part[i]
    group.add(b)
    batches.push(b)
  }
  function stats(){
    return {
      count:lights.length,batches:batches.length,sourceRadius,
      grid:batches.filter(b=>b.grid).map(b=>b.grid.stats()),
      shadows:plan?{count:0,...cache?.info,skipped:plan.skipped,invalid:plan.invalid()}:null
    }
  }
  return {group,lights,stats,dispose(){
    group.removeFromParent()
    cache?.dispose()
    for(const b of batches)b.dispose()
  }}
}
