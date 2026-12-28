import {biomeBlend} from '../blend.js'
import {noise} from '../../landscape/noise.js'
import {duneField,mix,ramp} from './forms.js'
import {desertField,canyonField,savannaField} from './country.js'

const fields={dunes:duneField,desert:desertField,canyon:canyonField,savanna:savannaField}
export const dryBiomes=Object.freeze(Object.keys(fields))
const valid=(x,a,b)=>Number.isFinite(x)&&x>=a&&x<=b

// Serializable settings. Size is a requested footprint in metres.
// Changing it reveals more of the very same field, including its drainage.
export function dryWorld({biome='dunes',seed=42,size=8192,margin=0,wind=[1,.19],spacing=158,relief=1,datum=0,pool=null}={},neighbours={}){
  const blend=biomeBlend(biome,seed)
  if(!valid(size,1,1e7)||!valid(margin,0,(1e7-size)/2)||!valid(spacing,32,800)||!valid(relief,.1,4)||!valid(datum,-10000,10000)||
     !Array.isArray(wind)||wind.length!==2||!wind.every(Number.isFinite))
    throw RangeError('Invalid dry landscape settings')
  const len=Math.sqrt(wind[0]*wind[0]+wind[1]*wind[1])
  if(!len||!Number.isFinite(len))throw RangeError('Invalid wind')
  if(pool&&(!Array.isArray(pool.at)||pool.at.length!==2||!pool.at.every(Number.isFinite)||
     !valid(pool.radius,4,300)||!valid(pool.depth,.1,12)))throw RangeError('Invalid pool')
  const settings=structuredClone({biome,seed,size,margin,wind,spacing,relief,datum,pool})
  const params={...settings,wind:wind.map(d=>d/len)}
  const external=new Map()
  const field=id=>{
    if(Object.hasOwn(fields,id)){
      const local=fields[id](params)
      if(!datum)return local
      // Blend absolute heights in the same order as the other provider.
      // Subtracting this datum from a neighbour and adding it back can
      // change the last bits of a networked ground query.
      return (x,z,out)=>{local(x,z,out);out.height+=datum}
    }
    if(Object.hasOwn(neighbours,id)&&typeof neighbours[id].height==='function'){
      const other=neighbours[id],colour=other.albedo??[.14,.157,.071]
      if(!Array.isArray(colour)||colour.length!==3||!colour.every(c=>valid(c,0,1)))
        throw RangeError('Invalid neighbour albedo')
      external.set(id,[...colour])
      return (x,z,out)=>{
        out.height=other.height(x,z)
        out.sand=out.grass=out.rock=out.bed=0
      }
    }
    throw RangeError('Unknown dry biome '+id)
  }
  const a=field(blend.from),b=blend.from===blend.to?a:field(blend.to)
  const other={},scratch={}
  function ground(x,z,out){
    const t=blend.weight(x,z)
    if(t===1)b(x,z,out)
    else {
      a(x,z,out)
      if(t>0){
        b(x,z,other)
        out.height=mix(out.height,other.height,t)
        out.sand=mix(out.sand,other.sand,t)
        out.bed=mix(out.bed,other.bed,t)
        out.rock=mix(out.rock,other.rock,t)
        out.grass=mix(out.grass,other.grass,t)
      }
    }
    out.weight=t
  }

  // An optional spring is cut into the local terrain. The grading includes
  // a closed rim so a lake seeded here cannot flood a distant depression.
  let level
  if(pool){
    pool=settings.pool
    ground(...pool.at,scratch)
    level=scratch.height
  }
  function sample(x,z,out={}){
    ground(x,z,out)
    out.wet=out.depth=0
    if(pool){
      const u=(x-pool.at[0])/pool.radius,v=(z-pool.at[1])/pool.radius
      const d=Math.sqrt(u*u+1.56*v*v)
      if(d<3.1){
        const r=d*(1+.19*noise(2*u,2*v,seed+22)+.08*noise(6*u,6*v,seed+23))
        const shore=1-ramp(1.24,2.35,r)
        out.height=mix(out.height,level+pool.depth*(r-1),shore)
        out.wet=1-ramp(.9,1.55,r)
        if(r<1)out.depth=level-out.height
        out.rock*=1-out.wet
        out.bed=mix(out.bed,1,out.wet)
      }
    }
    return out
  }
  const height=(x,z)=>sample(x,z,scratch).height
  function slope(x,z,step=.25){
    const dx=(height(x+step,z)-height(x-step,z))/(2*step)
    const dz=(height(x,z+step)-height(x,z-step))/(2*step)
    return Math.sqrt(dx*dx+dz*dz)
  }
  return {settings,blend,wind:params.wind,sample,height,slope,groundAt:sample,external,
    bounds:[-size/2,-size/2,size/2,size/2],scenery:size+2*margin,
    lake:pool?{type:'lake',name:'spring',at:[...pool.at],level}:null}
}
