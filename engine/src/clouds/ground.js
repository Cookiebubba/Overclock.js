import {colder,dull,rainfall,snowIn} from './wind.js'
import {warmth} from './weather-state.js'

// What rain and snow leave on open ground. Some water stays as a film and in
// puddles until sun and wind have dried it. Snow lies until the warmth has
// melted it. Both follow from the weather of the last hours, and nothing is
// kept beside it: whoever joins late, or a server that has just begun, finds
// the same wet street.
//
// So that all machines agree, whenever they ask, it is worked out for fixed
// moments of the shared time and for the corners of fixed squares of land, and
// goes evenly between them. It always starts dry, two spans of time ago or
// one, and hands over from the one to the other while the span lasts.
const STEP=300,SPAN=36,SIDE=1024
// A flat place holds so many millimetres. More runs off.
export const HOLDS=2
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v))
// Millimetres an hour that sun and wind dry, and that warmth melts.
const drying=({temperature:t,hour,wind,murk})=>clamp(.35+.03*t,.1,1.4)*(.35+.65*warmth(hour??12)*(1-.7*clamp(murk*2.5,0,1)))*(.6+Math.min(1.4,wind/8))
const melting=({temperature:t,rain})=>Math.max(0,t-.5)*(.25+.012*rain)

//   at(step)          the weather of a moment, whatever "here" needs of it
//   here(w,x,z)       {rain,temperature,murk,hour,wind} of that moment at a place
//                     in the world, rain in millimetres an hour
//   height(x,z)       metres over the datum
export function wetGround({at,here,height,changed}){
  let moments=new Map(),corners=new Map(),known
  const keep=(map,most)=>{while(map.size>most)map.delete(map.keys().next().value)}
  const moment=i=>{let w=moments.get(i);if(!w){w=at(i*STEP);moments.set(i,w);keep(moments,4*SPAN+8)}return w}
  // The snow and the water at a corner after so many steps, begun dry at one.
  function run(c,from,to){
    let water=0,snow=0
    for(let i=from;i<to;i++){
      const a=rate(c,i),b=rate(c,i+1),h=STEP/7200
      const falls=(a.snow+b.snow)*h,melt=Math.min(snow+falls,(a.melt+b.melt)*h)
      snow+=falls-melt
      water=clamp(water+melt+(a.rain+b.rain-a.dry-b.dry)*h,0,HOLDS)
    }
    return [water,snow]
  }
  function rate(c,i){
    let r=c.rates.get(i)
    if(!r){
      const v=here(moment(i),c.x,c.z),temperature=colder(v.temperature,c.y),flakes=snowIn(temperature)
      const all={...v,temperature,murk:dull(v,flakes),rain:rainfall(v.rain)}
      r={rain:all.rain*(1-flakes),snow:all.rain*flakes,melt:melting(all),dry:all.rain>.05?0:drying(all)}
      c.rates.set(i,r);keep(c.rates,3*SPAN+4)
    }
    return r
  }
  function corner(i,j,step){
    const k=i+','+j
    let c=corners.get(k)
    if(!c){c={x:i*SIDE,z:j*SIDE,y:height(i*SIDE,j*SIDE),rates:new Map(),steps:new Map()};corners.set(k,c);keep(corners,64)}
    let v=c.steps.get(step)
    if(!v){
      const span=Math.floor(step/SPAN),f=step/SPAN-span,old=run(c,(span-2)*SPAN,step),young=run(c,(span-1)*SPAN,step)
      v=old.map((a,q)=>a+(young[q]-a)*f)
      c.steps.set(step,v);keep(c.steps,3)
    }
    return v
  }
  // Millimetres of water on open, level ground, and the snow that lies there
  // in centimetres.
  return function wet(x,z,time){
    if(known!==changed()){known=changed();moments=new Map();corners=new Map()}
    const u=x/SIDE,w=z/SIDE,s=time/STEP,i=Math.floor(u),j=Math.floor(w),n=Math.floor(s)
    let water=0,snow=0
    for(let k=0;k<8;k++){
      const share=(k&1?u-i:1-u+i)*(k&2?w-j:1-w+j)*(k&4?s-n:1-s+n)
      if(share<=0)continue
      const v=corner(i+(k&1),j+(k>>1&1),n+(k>>2))
      water+=v[0]*share;snow+=v[1]*share
    }
    return {water,snow}
  }
}
