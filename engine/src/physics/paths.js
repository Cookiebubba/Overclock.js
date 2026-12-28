// Ways along which things go by themselves: lifts, platforms, fans, doors
// that open and close. Plain data, and where a thing is depends on nothing
// but the tick, so every machine has it in the same place and a saved world
// needs nothing for it.
//
//   path:{through:[[0,0,0],[0,4,0]],seconds:6}             there and back in 6 s
//   path:{through:[[0,0,0],[8,0,0],[8,0,8]],seconds:12,way:'round'}
//   path:{turning:[0,30,0]}                                degrees a second,
//                                                          around its own axes
//
// through   places of the world, turns: how it is turned at each (or not said)
// seconds   for the whole way, back to where it began
// way       'back' the way it came, or 'round' from the last to the first
// smooth    slows down at both ends (only 'back'; true unless said otherwise)
// start     where on its way it is when the world begins, in seconds; or
//           'now': it begins when it is added to the world
import {MOST,sinCosDegrees,turned,turnTurn,vector,spot} from './turns.js'

const FIELDS=['through','turns','seconds','way','smooth','start','turning']
const known=new WeakMap()

// The path of a thing, checked and measured once.
export function pathOf(thing){
  const given=thing.path
  let p=known.get(given)
  if(p)return p
  for(const key in given)if(!FIELDS.includes(key))throw RangeError(`A path has no "${key}". Known: ${FIELDS.join(', ')}`)
  const {through=null,turns=null,seconds=0,way='back',smooth=way==='back',start=0,turning=null}=given
  if(!through&&!turning)throw RangeError('A path needs places to go through, or a turning')
  if(way!=='back'&&way!=='round')throw RangeError(`A path goes 'back' or 'round', not '${way}'`)
  if(start!=='now'&&!(Math.abs(start)<=MOST))throw RangeError(`A path's start is a number of seconds or 'now', not ${start}`)
  p={smooth,start:start==='now'?0:start,turning:null,seconds,way}
  if(turning){const [x,y,z]=vector(turning,'turning'),speed=Math.sqrt(x*x+y*y+z*z);p.turning=speed>0?{speed,axis:[x/speed,y/speed,z/speed]}:null}
  if(through){
    if(!(seconds>0&&seconds<=MOST))throw RangeError(`A path needs seconds above 0, not ${seconds}`)
    if(through.length<2)throw RangeError('A path needs at least two places')
    if(turns&&turns.length!==through.length)throw RangeError(`A path has ${turns.length} turns for ${through.length} places`)
    p.places=through.map(v=>spot(v,'through'));p.turns=turns?.map(v=>turned(v,'turns'))??null
    if(way==='round'){p.places.push(p.places[0]);p.turns?.push(p.turns[0])}
    // By their length, so that it goes at one speed. All in one spot, as a
    // door that only turns: every part takes the same time.
    let sum=0
    const lengths=p.places.slice(1).map((b,i)=>{const a=p.places[i],x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2];return Math.sqrt(x*x+y*y+z*z)})
    for(const l of lengths)sum+=l
    p.ends=[0];lengths.forEach((l,i)=>p.ends.push(sum>0?p.ends[i]+l/sum:(i+1)/lengths.length));p.ends[lengths.length]=1
  }
  known.set(given,p)
  return p
}

// Where a thing is at a time in seconds: {at, turn}.
export function along(thing,time){
  const p=pathOf(thing)
  let at=spot(thing.at??[0,0,0]),turn=turned(thing.turn)
  const t=time+p.start
  if(p.places){
    let f=t/p.seconds;f-=Math.floor(f)
    if(p.way==='back'){f=f<.5?f*2:2-f*2;if(p.smooth)f=f*f*(3-2*f)}
    let i=0
    while(i<p.ends.length-2&&f>p.ends[i+1])i++
    const span=p.ends[i+1]-p.ends[i],k=span>0?(f-p.ends[i])/span:0,a=p.places[i],b=p.places[i+1]
    at=a.map((v,j)=>v+(b[j]-v)*k)
    if(p.turns){
      const q=p.turns[i],r=p.turns[i+1],s=q[0]*r[0]+q[1]*r[1]+q[2]*r[2]+q[3]*r[3]<0?-1:1,m=q.map((v,j)=>v+(r[j]*s-v)*k),l=Math.sqrt(m[0]*m[0]+m[1]*m[1]+m[2]*m[2]+m[3]*m[3])
      turn=m.map(v=>v/l)
    }
  }
  if(p.turning){const {speed,axis:[x,y,z]}=p.turning,[s,c]=sinCosDegrees(speed*t%720/2);turn=turnTurn(turn,[x*s,y*s,z*s,c])}
  return {at,turn}
}
