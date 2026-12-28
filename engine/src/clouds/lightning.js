import {GRID} from './space-wgsl.js'
import {CELL as STORM} from './wind.js'

// Lightning. Like the clouds it is a plain function of the storms, the seed
// and the shared time, so every player sees the same flash in the same
// cloud, and a game can ask for the ones it should let thunder follow.
export const BEAT=3.1
const MOST=5
function mix(...v){
  let h=0x9e3779b9
  for(const x of v){h=Math.imul(h^(x>>>0),0x85ebca6b);h^=h>>>13;h=Math.imul(h,0xc2b2ae35);h^=h>>>16}
  return h>>>0
}
// A number from 0 to 1 that belongs to a flash, or to anything with a name.
export const share=(h,k)=>(mix(h,k)>>>8)/16777216
// Storms move and change. What happens in a beat follows from how they are
// when it begins, so it does not matter at what moment a machine asks.
const rate=.42

// What one tower of a storm does in one beat of time: nothing, or flashes of
// a few strokes each somewhere in its lower half. "h" is the name of one,
// from which all else about it follows. cells: the towers as the core gives
// them. A strong one may flash several times in a beat. From x, y, z each
// runs on through the cloud, "span" says how far and where to. "size" is how
// far its light goes: some light all of a tower, others a part of it.
function* beat(cells,k,seed,i){
  const at=k*STORM,often=rate*cells[at+6],voices=Math.min(MOST,Math.ceil(often))
  for(let v=0;v<voices;v++){
    const h=v?mix(seed,k,i,v):mix(seed,k,i)
    if(share(h,1)>=often/voices)continue
    const ground=share(h,4)<.25,size=cells[at+5],around=(a,b,most)=>{
      const turn=share(h,a)*2*Math.PI,far=Math.sqrt(share(h,b))*size*most
      return [Math.cos(turn)*far,Math.sin(turn)*far]
    }
    const [x,z]=around(2,3,.3),[u,w]=around(9,10,ground?.3:.45),high=cells[at+3],y=high*(ground?.06:.12+.4*share(h,8)),up=high*(ground?.3+.25*share(h,11):.42+.38*share(h,11))
    yield {time:i*BEAT+share(h,5)*(BEAT-1),strokes:2+Math.floor(share(h,6)*3),h,ground,power:.5+.5*share(h,7),
      x:cells[at]+x,z:cells[at+1]+z,y:cells[at+2]+y,base:cells[at+2],span:[u-x,up-y,w-z],size:Math.max(.7,Math.min(2,size/6000))*(.45+.8*share(h,12))}
  }
}
// How bright a flash is at a moment, from 0 to 1, and how bright its side
// branches are. They only carry the first stroke. "soft" gives a single
// slow swell for people who should not see flicker.
function glowAt(f,time,soft){
  if(soft){
    const s=(time-f.time)/.9,v=s>0&&s<1?.45*f.power*Math.sin(Math.PI*s)**2:0
    return [v,v]
  }
  let first=0,glow=0,t=f.time
  for(let j=0;j<f.strokes&&time>=t;j++){
    const v=Math.exp((t-time)/.075)*(j?.55+.45*share(f.h,20+j):1)
    if(!j)first=v
    glow=Math.max(glow,v)
    t+=.06+.13*share(f.h,30+j)
  }
  return [glow*f.power,first*f.power]
}
// The flash that shows most at a moment, or null. "storms" gives those of
// a time, on the weather square. With "eye", an [x,z] on it, a near flash
// goes first. One that begins within "ahead" seconds comes with no glow yet,
// so that its light can be made ready.
export function flashAt(storms,seed,time,{soft=false,eye=null,ahead=0}={}){
  const near=v=>v-GRID.tile*Math.round(v/GRID.tile)
  let best=null,most=0
  for(let i=Math.floor(time/BEAT);i<=Math.floor((time+ahead)/BEAT);i++){
    const cells=storms(i*BEAT)
    for(let k=0;k*STORM<cells.length;k++){
      for(const f of beat(cells,k,seed,i)){
        if(f.time>time+ahead)continue
        const [glow,limbs]=f.time>time?[0,0]:glowAt(f,time,soft)
        if(f.time<=time&&glow<.004)continue
        const shows=(glow+.001)/(eye?1+(near(f.x-eye[0])**2+near(f.z-eye[1])**2)/4e8:1)
        if(shows>most){most=shows;best={...f,glow,limbs}}
      }
    }
  }
  return best
}
// Every flash that began after "from" up to "to".
export function flashesBetween(storms,seed,from,to){
  const out=[]
  for(let i=Math.floor(from/BEAT);i<=Math.floor(to/BEAT);i++){
    const cells=storms(i*BEAT)
    for(let k=0;k*STORM<cells.length;k++)
      for(const f of beat(cells,k,seed,i))if(f.time>from&&f.time<=to)out.push(f)
  }
  return out.sort((a,b)=>a.time-b.time)
}
