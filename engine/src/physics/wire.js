// Bits in a row, and how a thing's state is packed into them (share.js,
// follow.js). Places go over in 1/1024 m, speeds in 1/64 m/s, spins in 1/32
// rad/s, turns to a fortieth of a degree. What the other one knows already is
// used: only the difference to where the thing would have got to since then
// is sent, in as many bits as it needs.
//
// Both sides work out the same whole numbers from it, on every machine: only
// + - * / and the square root are used, and the sine of turns.js.
import {WAITS} from './sim.js'
import {sinCosDegrees,turnTurn,unit} from './turns.js'

export const PLACE=1024,SPEED=64,SPIN=32
const TURN=4096,RAD=Math.PI/180

export function writer(size=1024){
  let bytes=new Uint8Array(size),at=0
  const w={
    get length(){return at},
    // Whole bytes, a copy.
    done(){return bytes.slice(0,at+7>>3)},
    clear(){bytes.fill(0,0,at+7>>3);at=0;return w},
    bits(value,count){
      if(at+count+7>>3>bytes.length){const more=new Uint8Array(bytes.length*2+8);more.set(bytes);bytes=more}
      for(value>>>=0;count>0;){
        const shift=at&7,n=Math.min(count,8-shift)
        bytes[at>>3]|=(value&(1<<n)-1)<<shift
        value>>>=n;at+=n;count-=n
      }
    },
    // From 0 up, three bits at a time: small ones take little.
    number(n){for(;n>7;n=Math.floor(n/8))w.bits(n%8|8,4);w.bits(n,4)},
    whole(n){w.number(n<0?-2*n-1:2*n)},
    // Three whole numbers of the same width.
    three(a,b,c){
      const wide=width(a,b,c)
      w.bits(wide,5);if(wide){w.bits(a,wide);w.bits(b,wide);w.bits(c,wide)}
    },
    text(s){const b=new TextEncoder().encode(s);w.number(b.length);for(const v of b)w.bits(v,8)}
  }
  return w
}

export function reader(bytes){
  let at=0
  const r={
    get left(){return bytes.length*8-at},
    bits(count){
      if(count>bytes.length*8-at)throw RangeError('This news ends too early')
      let value=0,have=0
      while(count>0){
        const shift=at&7,n=Math.min(count,8-shift)
        value|=(bytes[at>>3]>>>shift&(1<<n)-1)<<have
        have+=n;at+=n;count-=n
      }
      return value>>>0
    },
    number(){let n=0,k=1;for(;;k*=8){const v=r.bits(4);n+=(v&7)*k;if(!(v&8))return n;if(k>2**48)throw RangeError('This is no news')}},
    whole(){const n=r.number();return n%2?-(n+1)/2:n/2},
    three(){const wide=r.bits(5),one=()=>r.bits(wide)<<32-wide>>32-wide;return wide?[one(),one(),one()]:[0,0,0]},
    text(){
      const n=r.number()
      if(n*8>r.left)throw RangeError('This news ends too early')
      return new TextDecoder().decode(Uint8Array.from({length:n},()=>r.bits(8)))
    }
  }
  return r
}

// Every news begins with its number, which of a player's worlds it is for if
// his had to be made anew, and the tick it is about (share.js).
export function headOf(bytes){const r=reader(bytes);r.bits(16);return {life:r.bits(2),tick:r.number()}}

const width=(...values)=>{let w=0;for(const v of values)if(v)w=Math.max(w,33-Math.clz32(v<0?~v:v));return w}

// A state: {at, turn, speed, spin, asleep} of a thing, {at, speed, want, does,
// walks:true} of a walker. at, speed, spin and want are whole numbers of the
// units above, turn is as the other side gets it.

// What a walker does: 1 crouches, 2 flies, as he was told, 4 stands on
// something, 8 has jumped since he last stood.
export const does=(told,is)=>told>>1&3|(is&1)<<2|(is&128)>>4

// How a thing is now, as a state. turn is not rounded yet.
export function stateOf(sim,ref){
  const {x,f32,f64,u32,i32}=sim.core,mind=x.px_mind(ref),r=Math.round
  // What waits for its ground stands where it is until that has come (pages.js).
  if(mind){
    const d=mind>>3,p=mind>>2
    if(sim.waits(ref))return {walks:true,at:[r(f64[d]*PLACE),r(f64[d+1]*PLACE),r(f64[d+2]*PLACE)],speed:[0,0,0],want:[0,0,0],does:does(u32[p+18],u32[p+19]),asleep:false}
    return {walks:true,at:[r(f64[d]*PLACE),r(f64[d+1]*PLACE),r(f64[d+2]*PLACE)],speed:[r(f32[p+6]*SPEED),r(f32[p+7]*SPEED),r(f32[p+8]*SPEED)],want:[r(f32[p+15]*SPEED),r(f32[p+16]*SPEED),r(f32[p+17]*SPEED)],does:does(u32[p+18],u32[p+19]),asleep:false}
  }
  const o=x.px_state(ref)
  if(!o)return null
  const d=o>>3,p=o>>2,asleep=!u32[p+21]||i32[p+20]===0||!!(u32[p+23]&WAITS)
  return {walks:false,at:[r(f64[d]*PLACE),r(f64[d+1]*PLACE),r(f64[d+2]*PLACE)],turn:[f32[p+6],f32[p+7],f32[p+8],f32[p+9]],
    speed:asleep?[0,0,0]:[r(f32[p+10]*SPEED),r(f32[p+11]*SPEED),r(f32[p+12]*SPEED)],spin:asleep?[0,0,0]:[r(f32[p+13]*SPIN),r(f32[p+14]*SPIN),r(f32[p+15]*SPIN)],asleep}
}

// A new thing's state from its description, the same for both sides.
export function stateFrom({type='loose',at=[0,0,0],turn=[0,0,0,1],speed=[0,0,0],spin=[0,0,0],asleep=false}){
  const whole=(v,k)=>v.map(c=>Math.round(c*k)),state={walks:type==='walker',at:whole(at,PLACE),speed:whole(speed,SPEED),asleep:type==='still'||asleep}
  if(state.walks)return {...state,asleep:false,want:[0,0,0],does:0}
  return {...state,turn:unit(turn),speed:state.asleep?[0,0,0]:state.speed,spin:state.asleep?[0,0,0]:whole(spin,SPIN)}
}

const round=(v,k)=>Math.round(v*k)/k
// A joint as another world can make it: its ends as places in the two things,
// which are called by their numbers here.
export function jointOf(sim,ref){
  const link=sim.link(ref),is=sim.joint(ref)
  if(!link||!is)return null
  const {end,turn,releases,...rest}=link.made,frames=is.frames.map(f=>({at:f.at.map(v=>round(v,1e5)),turn:f.turn.map(v=>round(v,1e6))}))
  return {thing:link.thing,to:link.to||null,...rest,frames,...turn!=null&&{turn:frames[1].turn},...releases&&sim.joint(releases)&&{releases}}
}
// A thing as another world can make it, where it is now.
export function thingOf(sim,ref){
  const s=sim.get(ref),out={...sim.thing(ref)}
  if(s.type!=='loose')out.type=s.type
  // What goes along a path is where the path says, from where it was given.
  if(out.path)return out
  out.at=s.at.map(v=>round(v,1e4))
  if(s.type==='walker')delete out.turn;else out.turn=s.turn.map(v=>round(v,1e6))
  if(s.type!=='still')out.speed=s.speed.map(v=>round(v,1e3))
  if(s.type==='loose'){out.spin=s.spin.map(v=>round(v,1e3));if(s.awake)delete out.asleep;else out.asleep=true}
  return out
}

// Numbers of parts that are missing from a pack, in rising order, for a line: of
// those that follow one another the first, and the last as a number below 0.
export function runs(list){
  const out=[]
  for(let i=0;i<list.length;i++){
    let j=i
    while(list[j+1]===list[j]+1)j++
    out.push(list[i]);if(j>i+1){out.push(-list[j]);i=j}
  }
  return out
}
export const unrun=list=>list.flatMap((n,i)=>n<0?Array.from({length:-n-list[i-1]},(_,k)=>list[i-1]+1+k):[n])

// What was part of a pack needs no shape on a line, if it has the one it had
// there: whoever reads that takes it out of the pack he has himself. And back:
// from is the number of that here.
export function lessFrom(sim,thing){
  const {from,...rest}=thing,part=from&&sim.has(from.thing)&&!sim.thing(from.thing).page?sim.kept({...sim.item(from.thing,from.item),type:rest.type}):null
  if(!part||!alike(part.shape,rest.shape))return rest
  const {shape,...less}=rest
  return {...less,from}
}
export function withFrom(sim,said,from){
  if(!said.from||!sim.has(from))return said
  return {...said,shape:sim.item(from,said.from.item).shape,from:{...said.from,thing:from}}
}

// Descriptions that both sides have, by the name of a thing: of a new thing
// goes over only what is different from the one of its name (null: it has none
// of that). And back.
export function lessKnown(thing,known){
  const has=known?.[thing.name]
  if(!has)return thing
  const out={name:thing.name}
  for(const k of new Set([...Object.keys(has),...Object.keys(thing)]))if(!alike(thing[k],has[k]))out[k]=thing[k]??null
  return out
}
function alike(a,b){
  if(a===b)return true
  if(!a||!b||typeof a!=='object'||typeof b!=='object')return false
  if(a.length!==b.length)return false
  if(a.length!==undefined){for(let i=0;i<a.length;i++)if(!alike(a[i],b[i]))return false;return true}
  const keys=Object.keys(a)
  return keys.length===Object.keys(b).length&&keys.every(k=>alike(a[k],b[k]))
}
// As a world keeps them: what is a mesh in something that moves is in pieces.
export const asKept=(sim,known)=>known&&Object.fromEntries(Object.entries(known).map(([name,thing])=>[name,sim.kept(thing)]))
export function withKnown(said,known){
  const has=known?.[said.name]
  if(!has)return said
  const out={...has,...said}
  for(const k in out)if(out[k]===null)delete out[k]
  return out
}

const NEW={at:[0,0,0],turn:[0,0,0,1],speed:[0,0,0],spin:[0,0,0],want:[0,0,0],asleep:true}
// Where a thing in that state would be after so many seconds if nothing met it.
function ahead(base,seconds){
  if(base.asleep||!(seconds>0))return base
  const {at,speed,turn,spin}=base,go=PLACE/SPEED*seconds,out={...base,at:at.map((v,i)=>v+Math.round(speed[i]*go))}
  if(turn&&(spin[0]||spin[1]||spin[2])){
    const fast=Math.sqrt(spin[0]*spin[0]+spin[1]*spin[1]+spin[2]*spin[2]),[s,c]=sinCosDegrees(fast/SPIN*seconds/RAD/2)
    out.turn=turnTurn([spin[0]/fast*s,spin[1]/fast*s,spin[2]/fast*s,c],turn)
  }
  return out
}

// The turn from one to the other as the largest of its four numbers, which is
// left out, and the other three.
function turnBetween(from,to){
  const q=turnTurn([-from[0],-from[1],-from[2],from[3]],to)
  let most=3
  for(let i=0;i<3;i++)if(Math.abs(q[i])>Math.abs(q[most]))most=i
  const k=q[most]<0?-TURN:TURN,rest=[]
  for(let i=0;i<4;i++)if(i!==most)rest.push(Math.round(q[i]*k))
  return {most,rest}
}
function turnedBy(from,most,rest){
  const q=[0,0,0,0]
  let sum=0,k=0
  for(let i=0;i<4;i++)if(i!==most){q[i]=rest[k++]/TURN;sum+=q[i]*q[i]}
  q[most]=Math.sqrt(Math.max(0,1-sum))
  return unit(turnTurn(from,q))
}

// What has to be sent of a state when the other one has `base` from so many
// seconds ago, or nothing: whole numbers to write, how many bits they take,
// and the state as the other one will have it.
export function packed(state,base,seconds,near){
  const from=base?ahead(base,seconds):{...NEW,at:near},threes=[state.at.map((v,i)=>v-from.at[i])]
  let bits=2+5+3*width(...threes[0]),most=0,turn=null
  if(state.walks)threes.push(state.speed.map((v,i)=>v-from.speed[i]),state.want.map((v,i)=>v-from.want[i]))
  else{
    const t=turnBetween(from.turn,state.turn)
    most=t.most;turn=turnedBy(from.turn,most,t.rest);threes.push(t.rest)
    if(!state.asleep)threes.push(state.speed.map((v,i)=>v-from.speed[i]),state.spin.map((v,i)=>v-from.spin[i]))
    bits+=2
  }
  for(let i=1;i<threes.length;i++)bits+=5+3*width(...threes[i])
  return {threes,most,bits:bits+(state.walks?4:0),state:state.walks?state:{...state,turn}}
}
export function write(w,{state,threes,most}){
  w.bits(state.walks?1:0,1);w.bits(state.asleep?1:0,1)
  threes.forEach((t,i)=>{if(i===1&&!state.walks)w.bits(most,2);w.three(...t)})
  if(state.walks)w.bits(state.does,4)
}
export function read(r,base,seconds,near){
  const walks=!!r.bits(1),asleep=!!r.bits(1),from=base?ahead(base,seconds):{...NEW,at:near},plus=a=>r.three().map((v,i)=>v+a[i]),at=plus(from.at)
  if(!!from.walks!==walks&&base)throw RangeError('This news does not fit what came before')
  if(walks){const speed=plus(from.speed),want=plus(from.want);return {walks,asleep,at,speed,want,does:r.bits(4)}}
  const most=r.bits(2),turn=turnedBy(from.turn,most,r.three())
  return {walks,asleep,at,turn,speed:asleep?[0,0,0]:plus(from.speed),spin:asleep?[0,0,0]:plus(from.spin)}
}
