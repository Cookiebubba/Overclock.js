import {GRID} from './space-wgsl.js'

// An eye that goes on by more than so many metres in one frame has not
// travelled, it is somewhere else.
export const LEAP=500

// Which parts of a volume of clouds to fill next. The volume repeats, so
// each place in it stands for the copy that is nearest to the eye, and half
// the volume's width away from the eye runs an edge where the copies change.
// The edge moves along with the eye. What it has passed stands for another
// place from then on, though nobody looks so far out: a part is due once the
// edge has gone on by "slack" from there. It is also due when the weather
// has moved on by so much that it would show: a cloud top climbs about ten
// metres a second, which near the eye is a pixel in a quarter of a second
// and far away in several seconds. Where the volume is as wide as the
// weather itself, all copies of a place are the same and none ever needs to
// change. "wraps" is the width of the square on which the eye is given.
// A part that the camera does not look at may be BEHIND times as old. It
// still throws its shadow, and is the first to be filled after a turn.
const BEHIND=2.5
export function cloudSchedule({across,span,soonest=.3,latest=6,perMetre=.00018,alike=false,slack=span*.045,wraps=GRID.tile}){
  const n=across*across,size=span/across
  const held=new Float64Array(n).fill(-Infinity),seat=new Float64Array(n*2),urgent=new Float64Array(n),order=Array.from({length:n},(_,i)=>i)
  const near=v=>v-span*Math.round(v/span),mod=v=>v-span*Math.floor(v/span)
  // How far the edge has gone on since it passed the first place of a part
  // that begins at "low", while the eye went from one place to another.
  function passed(low,then,now){
    const way=now-then-wraps*Math.round((now-then)/wraps),edge=then+span/2
    const ahead=way>0?mod(low-edge):mod(edge-low-size)
    return Math.abs(way)-(ahead+size>span?0:ahead) // the edge may have begun inside
  }
  // eye: its place in the repeating square, gap: metres between the eye and
  // the height of the clouds, set: the weather time of the newest clouds.
  // Returns at most "most" part numbers, the most urgent first, and no more
  // than "share" of those that are due, so that the work of a new set is
  // spread over the frames until the next one. "all" fills everything now.
  // "rush" is how many times faster than usual clouds grow and fade now,
  // "ease" how many times slower than the tallest their tops climb, and
  // "gaze" where the camera looks, see gazeOf.
  function pick(out,{eye,gap=0,set,most=n,share=1,all=false,rush=1,ease=1,gaze=null}){
    out.length=0
    let due=0
    for(let k=0;k<n;k++){
      const x=(k%across+.5)*size,z=(Math.floor(k/across)+.5)*size
      const moved=!alike&&(passed(x-size/2,seat[k*2],eye[0])>slack||passed(z-size/2,seat[k*2+1],eye[1])>slack)
      const far=Math.hypot(Math.max(0,Math.hypot(near(x-eye[0]),near(z-eye[1]))-size*.7),gap)
      // The weather may also be set back, as in a replay.
      urgent[k]=all||held[k]===-Infinity||moved?1e6-far:rush*Math.abs(set-held[k])/Math.max(soonest,Math.min(latest,far*perMetre*ease))
      if(gaze&&urgent[k]>=1&&urgent[k]<BEHIND&&!sees(gaze,near(x-eye[0]),near(z-eye[1]),size*.71))urgent[k]=0
      if(urgent[k]>=1)due++
    }
    if(!due)return out
    order.sort((a,b)=>urgent[b]-urgent[a]||a-b)
    for(let i=0,end=all?n:Math.min(due,most,Math.max(1,Math.ceil(due*share)));i<end;i++){
      const k=order[i]
      out.push(k)
      held[k]=set
      seat[k*2]=eye[0];seat[k*2+1]=eye[1]
    }
    return out
  }
  return {pick,
    // The oldest weather any part still shows.
    get oldest(){let v=Infinity;for(const h of held)v=Math.min(v,h);return v}}
}

// The part of the horizon that a camera looks at: its middle in x and z, and
// how far it reaches to either side, in radians. Nothing when that is all of
// it, as in a look straight up. "world" and "lens" are the camera's matrix in
// the world and its projection, sixteen numbers each.
export function gazeOf(world,lens,margin=.12){
  const across=1/lens[0],up=1/lens[5],x=-world[8],z=-world[10],l=Math.hypot(x,z)
  const steep=Math.asin(Math.min(1,Math.abs(world[9])/Math.hypot(x,world[9],z)))+Math.atan(Math.abs(up)*Math.hypot(1,across))
  if(!(steep<1.45)||!(l>0))return null
  let wide=0
  for(const i of [-1,1])for(const j of [-1,1]){
    const cx=x+i*across*world[0]+j*up*world[4],cz=z+i*across*world[2]+j*up*world[6]
    wide=Math.max(wide,Math.abs(Math.atan2(x*cz-z*cx,x*cx+z*cz)))
  }
  return wide+margin<Math.PI?{x:x/l,z:z/l,wide:wide+margin}:null
}
// Whether something as wide as "size" to either side stands in there.
function sees({x,z,wide},dx,dz,size){
  const d=Math.hypot(dx,dz)
  return d<=size||(dx*x+dz*z)/d>=Math.cos(Math.min(Math.PI,wide+Math.asin(size/d)))
}
