import {biomeBlend} from '../blend.js'
import {noise,hash} from '../../landscape/noise.js'

export function ramp(a,b,x){
  const t=Math.max(0,Math.min(1,(x-a)/(b-a)))
  return t*t*(3-2*t)
}
const mix=(a,b,t)=>a+(b-a)*t
const wetland=(n,x,z)=>{
  // A broad floodplain enclosed by low rises. Old channels still drain
  // the gaps between islands. Only shallow ground builds peat hummocks.
  const plain=n(0,165,x,z)+.37*n(1,76,x,z)
  const creek=Math.abs(n(2,49,x+11*n(3,32,x,z),z))
  const bank=ramp(.025,.21,creek)
  const peat=.58*plain+.64*n(4,14,x,z)+.24*n(5,5,x,z)
  const bed=peat-.49*(1-bank)+.13+6*ramp(.22,.78,plain)
  return bed+(.15*n(6,1.95,x,z)+.056*n(7,.67,x,z))*ramp(-.52,.03,bed)
}

function jungle(n,x,z){
  const range=n(0,246,x,z)*28+n(1,78,x,z)*9
  const tributary=n(2,88,x+19*n(3,61,x,z),z)
  const terrace=ramp(.012,.23,Math.abs(tributary))
  const hill=6+range*.47+3.6*n(4,25,x,z)
  const debris=n(5,7,x,z)*.8+n(6,1.8,x,z)*.21+n(7,.66,x,z)*.071
  return hill*terrace+debris-.68+.47*n(8,56,x,z)
}

function autumn(n,x,z){
  const hills=n(0,187,x,z)*19+n(1,67,x,z)*8
  const wash=ramp(.15,.008,Math.abs(n(2,63,x,z)+.17*n(3,18,x,z)))
  const loam=.61*n(4,6,x,z)+.14*n(5,1.6,x,z)+.041*n(6,.61,x,z)
  return 5+hills+2.8*n(7,22,x,z)+loam-2.7*wash
}

// Windblown slopes. The crest sheds snow and feeds the lee pockets.
// Low saturated soil freezes in shallow polygonal nets.
function tundra(n,x,z,state){
  const ridge=n(0,315,x,z),shoulder=n(1,94,x,z)
  const y=12+ridge*52+shoulder*18+n(2,32,x,z)*3.4
  const outcrop=ramp(-.06,.28,n(3,17,x,z)+.14*n(4,4,x,z)+.33*shoulder)
  const shelter=n(5,31,x*.61,z)-.93*shoulder+.34*n(6,5,x,z)
  const drift=ramp(.23,.46,shelter+y*.006-.27*outcrop+.09*n(7,1.17,x,z))
  const ice=ramp(10,1,y)*ramp(-.21,.14,n(8,7,x,z))*(1-drift)
  const crack=ramp(.063,.004,Math.abs(n(9,2.4,x,z)+.22*n(10,.51,x,z)))
  if(state)Object.assign(state,{snow:drift,ice,crack,rock:outcrop})
  const rubble=n(11,5,x,z)*1.07+n(12,1.7,x,z)*.5+n(13,.6,x,z)*.138
  return y+rubble*(.22+.87*outcrop)*(1-.8*drift)+drift*.34-ice*crack*.081
}

const forms={wetland,jungle,autumn,tundra}
export const greenBiomes=Object.freeze(Object.keys(forms))

// All seed offsets are integer hashes. No RNG stream or transcendental
// functions between a world coordinate and a gameplay height.
export function greenCountry({biome='wetland',seed=1,datum=0,level=datum,size=8192,scale=1,relief=1,water=0}={},neighbours={}){
  const {from,to,weight:blend}=biomeBlend(biome,seed)
  const weight=from===to?()=>0:blend
  if(![level,scale,relief,water,size].every(Number.isFinite)||scale<=0||relief<0||size<=0)
    throw RangeError('Invalid country dimensions')
  const n=(k,size,x,z)=>noise(x/size+ox[k],z/size+oz[k],seed+k)
  const offsets=i=>Array.from({length:32},(_,k)=>hash(i,k,seed)/2**24)
  const ox=offsets(51),oz=offsets(91)
  function source(id){
    if(Object.hasOwn(forms,id)){
      const form=forms[id]
      return (x,z,state)=>level+relief*form(n,x/scale,z/scale,state)
    }
    if(Object.hasOwn(neighbours,id)&&typeof neighbours[id].height==='function')
      return (x,z)=>neighbours[id].height(x,z)
    throw RangeError('Unknown country '+id)
  }
  const a=source(from),b=source(to)
  function height(x,z){
    const t=weight(x,z)
    return t===0?a(x,z):t===1?b(x,z):mix(a(x,z),b(x,z),t)
  }
  const waterline=level+water
  const forests=['jungle','autumn'].some(id=>id===from||id===to)
  function sample(x,z){
    const state={snow:0,ice:0,crack:0,rock:0}
    const t=weight(x,z)
    const y=t===0?a(x,z,state):t===1?b(x,z,state):mix(a(x,z,state),b(x,z,state),t)
    const d=y-waterline
    const patch=n(19,4.6,x,z),grain=n(20,1.32,x,z)
    const reeds=ramp(-.47,-.16,d)*ramp(.34,.04,d)*ramp(-.24,.12,patch+.35*grain)
    const moss=ramp(-.06,.13,d)*ramp(.88,.22,d)*ramp(-.44,.13,grain-.6*patch)
    const wet=from==='wetland'?1-t:to==='wetland'?t:0
    const cold=from==='tundra'?1-t:to==='tundra'?t:0
    const {snow,ice,crack,rock}=state
    const grove=forests?ramp(-.35,.15,n(16,22,x,z)+.56*patch)*ramp(.03,.55,d):0
    return {height:y,y,t,depth:Math.max(0,-d),patch,grain,grove,reeds:reeds*wet,moss:moss*wet,
      snow:snow*cold,ice:ice*cold,crack:crack*cold,rock:rock*cold}
  }
  function gradient(x,z,h=.125){
    return [(height(x+h,z)-height(x-h,z))/(2*h),(height(x,z+h)-height(x,z-h))/(2*h)]
  }
  function slope(x,z,h=.25){
    const [dx,dz]=gradient(x,z,h)
    return Math.sqrt(dx*dx+dz*dz)
  }
  // The footprint tells a game which portion of the infinite field it
  // wants to play in. An extra shadow tile outside it still has ground.
  const settings=structuredClone({biome,seed,datum:level,size,scale,relief,water})
  return {from,to,seed,level,waterline,height,sample,groundAt:sample,weight,gradient,slope,settings,
    bounds:[-size/2,-size/2,size/2,size/2]}
}

// A landscape source. The ordinary height, normal and control atlases
// share the same tile borders and the same interpolation across levels.
// The four habitat bytes carry brightness, frozen ground, snow and the
// country's mixing weight. The ground shader reads those same channels.
export function greenSource(recipe,country=greenCountry(recipe)){
  const {level,settings:{relief,scale}}=country
  const row=new Float64Array(8)
  function sample(x,z,step=.25){
    const s=country.sample(x,z)
    row[0]=s.y
    row[3]=relief*Math.min(110,step*1.8/scale)
    row[4]=Math.max(.08,Math.min(1,.38+.325*s.grain+.155*s.patch))*(1-.47*s.reeds)
    row[5]=s.ice*(1-.82*s.crack)
    row[6]=s.snow
    row[7]=s.t
    return row
  }
  function weights(s,page,at){
    for(let i=0;i<4;i++)page[at+i]=Math.round(255*s[i+4])
  }
  const local=[country.from,country.to].every(id=>greenBiomes.includes(id))
  return {recipe,sample,weights,height:country.height,
    range:local?[level-128*relief-1,level+128*relief+1]:[-1e6,1e6]}
}
