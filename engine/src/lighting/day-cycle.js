const clamp=(v,max=1)=>Math.min(max,Math.max(0,v))
const limits={hour:24,rate:4,clouds:1,overcast:1,fog:1,rain:1}

// The state every player must share: the hour and how it runs, and the
// weather amounts. The rest of `state` (relight, shadows, reflections) is
// each machine's own choice of what to refresh.
const SHARED=['hour','rate','playing','clouds','overcast','fog','rain']

// A day clock and weather amounts for any scene. apply(state) is called on
// every change. Two ways to run it:
//   tick(seconds)  adds to the hour. Simple, but two machines that tick with
//                  different frame times drift apart in the last digits.
//   at(time)       sets the hour from a time on a clock all machines share
//                  (seconds, from the game's simulation or its server): the
//                  hour is hour0+(time-time0)*rate, the same floats on each.
// getState() is the shared part, with the time it was true at; setState()
// takes one from another machine, early or late, and at() carries on from it.
export function dayCycle(apply,initial){
  const state={playing:false,rate:.25,relight:true,shadows:true,reflections:true,...initial}
  // The hour was `hour` at shared time `time`; null until at() or setState().
  let anchor=null
  const hourAt=time=>anchor&&state.playing&&state.rate?(((anchor.hour+(time-anchor.time)*state.rate)%24)+24)%24:state.hour
  function write(changes){
    for(const [key,v] of Object.entries(changes)){
      if(Object.hasOwn(limits,key)&&Number.isFinite(v))state[key]=clamp(v,limits[key])
      else if(typeof state[key]==='boolean'&&typeof v==='boolean')state[key]=v
    }
  }
  function set(changes){
    write(changes)
    // A change of hour, rate or play starts a new run from the time last seen.
    if(anchor)anchor={time:anchor.now,now:anchor.now,hour:state.hour}
    apply(state)
  }
  function tick(seconds){
    if(state.playing&&state.rate)set({hour:(state.hour+seconds*state.rate)%24})
  }
  function at(time){
    if(!anchor)anchor={time,now:time,hour:state.hour}
    anchor.now=time
    const hour=hourAt(time)
    if(hour!==state.hour){state.hour=hour;apply(state)}
  }
  function getState(){
    const shared={time:anchor?anchor.now:0}
    for(const key of SHARED)shared[key]=state[key]
    return shared
  }
  function setState(shared){
    write(Object.fromEntries(SHARED.filter(key=>key in shared).map(key=>[key,shared[key]])))
    const now=anchor?Math.max(anchor.now,shared.time??0):shared.time??0
    anchor={time:shared.time??0,now,hour:state.hour}
    state.hour=hourAt(now)
    apply(state)
  }
  return {state,set,tick,at,getState,setState}
}

// Rotate the hour circle about the world's polar axis. South is measured
// from +X towards +Z. A positive hour angle points west.
function orbit(hour,south,latSin,latCos,decSin,decCos){
  const phase=(hour-12)*Math.PI/12
  const ring=Math.cos(phase)*decCos
  const front=ring*latSin-decSin*latCos,side=Math.sin(phase)*decCos
  const x=Math.cos(south),z=Math.sin(south)
  return [x*front-z*side,ring*latCos+decSin*latSin,z*front+x*side]
}

// A fixed day of a 365-day year, repeated on the game's shared clock.
// Inputs are degrees and local solar hours, independent of civil time.
// Declination at noon from NOAA General Solar Position Calculations.
export function solarPath(input){
  if(!input||typeof input!=='object'||Array.isArray(input))throw RangeError('Invalid solar path')
  const {latitude,dayOfYear,south=90}=input
  if(!Number.isInteger(dayOfYear)||dayOfYear<1||dayOfYear>365||
     !Number.isFinite(latitude)||Math.abs(latitude)>90||!Number.isFinite(south)||Math.abs(south)>360)
    throw RangeError('Invalid solar path')
  const degree=Math.PI/180,g=(dayOfYear-1)*2*Math.PI/365
  const decl=.006918-.399912*Math.cos(g)+.070257*Math.sin(g)
    -.006758*Math.cos(2*g)+.000907*Math.sin(2*g)-.002697*Math.cos(3*g)+.00148*Math.sin(3*g)
  const latSin=Math.sin(latitude*degree),latCos=Math.cos(latitude*degree)
  const decSin=Math.sin(decl),decCos=Math.cos(decl)
  function at(hour){
    if(!Number.isFinite(hour))throw RangeError('Invalid solar hour')
    return orbit(hour%24,south*degree,latSin,latCos,decSin,decCos)
  }
  return {settings:{latitude,dayOfYear,south},at}
}

// A uniform circular solar path for a 12-hour day. Set the azimuth
// of noon (in radians, +X toward +Z) and its height above the horizon.
// The same sun continues below the horizon until morning.
export function equinoxSun(hour,azimuth,noonElevation){
  if(![hour,azimuth,noonElevation].every(Number.isFinite)||noonElevation<0||noonElevation>Math.PI/2)
    throw RangeError('Invalid solar path')
  return orbit(hour,azimuth,Math.cos(noonElevation),Math.sin(noonElevation),0,1)
}

// A periodic arc with a low, cool nocturnal key instead of negative elevation.
export function solarDirection(hour,azimuth,elevation){
  const phase=(hour-12)*Math.PI/12
  const height=.09+elevation*(.5+.5*Math.cos(phase))
  const radius=Math.sqrt(1-height*height)
  return [Math.cos(phase+azimuth)*radius,height,Math.sin(phase+azimuth)*radius]
}

// Use the authored sky's hue for diffuse fill, keeping its brightness
// in the light intensity curve. Inputs are linear RGB. A black sky
// contributes nothing, even when the brightness curve is still positive.
export function skyTint(sky,brightness=1){
  if(!Array.isArray(sky)||sky.length!==3||![...sky,brightness].every(v=>Number.isFinite(v)&&v>=0))
    throw RangeError('Invalid sky tint')
  const y=.2126*sky[0]+.7152*sky[1]+.0722*sky[2]
  return sky.map(v=>y?v/y*brightness:0)
}

export function interpolate(a,b,t){
  return a.map((v,i)=>Array.isArray(v)?interpolate(v,b[i],t):v+(b[i]-v)*t)
}

export function sampleCycle(keys,hour){
  const i=keys.findIndex(([h],j)=>j>0&&hour<=h)
  const [start,a]=keys[i-1],[end,b]=keys[i]
  const t=(hour-start)/(end-start)
  return interpolate(a,b,t*t*(3-2*t))
}
