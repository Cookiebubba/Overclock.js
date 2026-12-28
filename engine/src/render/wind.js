import {Vector3,Vector4} from "../../node_modules/three/build/three.webgpu.js"
import {wgsl,wgslFn} from "../../node_modules/three/build/three.tsl.js"
import {perRender,previousFrame} from './per-render.js'
import {placementMotion} from './placement-motion.js'
import {leadOf} from './shadow-scroll.js'
import {bending} from './shared-wind.js'

// Grass and individual plants sample the same two travelling noise
// bands. Only the response of the stalk or blade differs.
export const windCode=`
fn cvPcg(v: u32) -> u32 {
  let s = v * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
fn cvRand(h: u32) -> f32 { return f32(h >> 8u) * (1.0 / 16777216.0); }
fn cvCell(p: vec2<i32>, s: u32) -> u32 { return cvPcg((bitcast<u32>(p.x) * 0x27d4eb2du) ^ cvPcg(bitcast<u32>(p.y) + s)); }
fn cvNoise(p: vec2<f32>, s: u32) -> f32 {
  let i = floor(p);
  let f = p - i;
  let u = f * f * (3.0 - 2.0 * f);
  let c = vec2<i32>(i);
  return mix(mix(cvRand(cvCell(c, s)), cvRand(cvCell(c + vec2<i32>(1, 0), s)), u.x), mix(cvRand(cvCell(c + vec2<i32>(0, 1), s)), cvRand(cvCell(c + vec2<i32>(1, 1), s)), u.x), u.y);
}
fn cvWay(air: vec4<f32>) -> vec2<f32> { return vec2<f32>(cos(air.y), sin(air.y)); }
fn cvBlow(xz: vec2<f32>, wind: vec4<f32>, air: vec4<f32>) -> f32 {
  let gp = (xz - wind.xy) / air.z;
  let gust = smoothstep(0.2, 0.8, cvNoise(gp, 11u) * 0.7 + cvNoise(gp * 2.7 + 3.1, 12u) * 0.3);
  return wind.z * (1.0 - wind.w + wind.w * 2.0 * gust);
}
`
export const windNoise=wgsl(windCode)

const valid=x=>Number.isFinite(x)&&x>=0

// How steeply a gust begins, in its own size. At 99 places in 100 it is less
// (cvBlow). flutter: how fast things go to and fro across the wind, a second and
// for each part of their height that it bends them: blades, and stems.
const STEEP=2.5
export const FLUTTER={blade:.15*9,stem:.19*8.1}

// Direction in XZ, speed in metres per second and size in metres.
// wind: how far the gusts have come in x and z, strength, gustiness.
// air: clock, heading, size of the gusts, and the caller's flags.
// A wind can turn or freshen at any time. Its gusts go on from where
// they are, because only the way since then has the new speed.
// from: the wind of the whole world (shared-wind.js). It says which way, how
// fast and how far, and strength is then what it does at `speed`.
//
// sways: how far the quickest tip in it has come so far, in metres, for a map
// that need not be drawn again before that shows (shadow-rest.js). reach: how
// high it is, or what of its height the wind can bend. Whoever moves things in
// another way as well adds that, or to `eased` what share of their height they
// shrink by, and counts up `edition` when they are others.
// soon: the wind that such a map is drawn with.
export function windFlow(settings={},flags=0,{reach=1,flutter=FLUTTER.stem}={}){
  const wind=perRender(new Vector4()),air=perRender(new Vector4(0,0,0,flags))
  // was: as it was the last time, step: how far it has come since.
  const sways={gone:0,eased:0,edition:0},was={wind:new Vector4(),air:new Vector4()},step={wind:new Vector4(),air:new Vector4()}
  let state={direction:[1,.3],strength:.25,gusts:.7,speed:6,size:28}
  const start=[0,0],pace=[0,0]
  function at(time){
    if(!Number.isFinite(time))throw RangeError('Invalid wind time')
    const {from,speed,strength}=state,now=from?.at(time)
    if(now){
      wind.value.x=now.drift[0]
      wind.value.y=now.drift[1]
      wind.value.z=strength*bending(speed?now.speed/speed:1)
      air.value.y=Math.atan2(now.along[1],now.along[0])
    }else{
      wind.value.x=start[0]+pace[0]*time
      wind.value.y=start[1]+pace[1]*time
    }
    air.value.x=time
    const {z,w}=wind.value,turned=Math.abs(air.value.y-was.air.y),blow=Math.max(z,was.wind.z)*(1+w)
    step.wind.set(wind.value.x-was.wind.x,wind.value.y-was.wind.y,0,0)
    step.air.set(time-was.air.x,0,0,0)
    sways.gone+=reach*(Math.hypot(flutter*blow*step.air.x,2*w*z*STEEP*Math.hypot(step.wind.x,step.wind.y)/air.value.z)+
      (1+w)*Math.abs(z-was.wind.z)+blow*Math.min(turned,2*Math.PI-turned))
    was.wind.copy(wind.value);was.air.copy(air.value)
  }
  function set(changes){
    const w={...state,...changes}
    if(w.direction?.length!==2||!Array.from(w.direction).every(Number.isFinite)||
      !valid(w.strength)||!valid(w.speed)||!valid(w.gusts)||w.gusts>1||!valid(w.size)||!w.size)
      throw RangeError('Invalid wind')
    const l=Math.hypot(...w.direction)||1,time=air.value.x
    for(let i=0;i<2;i++){
      const next=w.direction[i]/l*w.speed
      start[i]+=(pace[i]-next)*time
      pace[i]=next
    }
    wind.value.z=w.strength
    wind.value.w=w.gusts
    air.value.y=Math.atan2(w.direction[1],w.direction[0])
    air.value.z=w.size
    state=w
    sways.edition++
    at(time)
  }
  set(settings)
  const prior=u=>previousFrame(u.value,v=>v.copy(u.value))
  // Each has a value of its own: the first is what others read and change.
  const later=(u,step)=>{
    const then=u.value.clone()
    return perRender(then).onRenderUpdate(({camera})=>then.copy(u.value).addScaledVector(step,leadOf(camera,sways)))
  }
  return {wind,air,set,at,sways,before:{wind:prior(wind),air:prior(air)},soon:{wind:later(wind,step.wind),air:later(air,step.air)}}
}

// Rotate from the local vertical towards the flow. Adjacent blossoms
// see the same gust but resonate at slightly different frequencies.
// Limit the chord, including at the end of a long horizontal branch,
// to the displacement reserved in the culling bounds.
// (In three parts for whoever has to know where a plant can be without
// going through all of its corners, virtual/hidden-parts.js.)
export const stemRule=`
// Which way a plant leans whose foot is here, and how hard it blows there.
fn cvStem(base: vec3<f32>, wind: vec4<f32>, air: vec4<f32>) -> vec3<f32> {
  let blow = cvBlow(base.xz, wind, air);
  let phase = cvCell(vec2<i32>(floor(base.xz*100.0)), 29u);
  let flutter = 0.19 * sin(air.x * mix(4.7,8.1,cvRand(phase)) + 6.2832*cvRand(cvPcg(phase)));
  let way = cvWay(air);
  return vec3<f32>(way + vec2<f32>(-way.y,way.x)*flutter, blow);
}
// How far, so high above its foot and so far away from that.
fn cvLean(high: f32, far: f32, blow: f32, height: f32, response: f32, motion: f32) -> f32 {
  let h = clamp(high / height, 0.0, 1.0);
  return min(min(0.4,0.94*motion/max(far,0.00001)), h*(1.5-0.5*h)*blow*response);
}
fn cvTurn(drag: vec2<f32>) -> mat3x3<f32> {
  let c = sqrt(1.0-dot(drag,drag));
  let k = drag/(1.0+c);
  return mat3x3<f32>(
    vec3<f32>(1.0-k.x*drag.x,-drag.x,-k.y*drag.x),
    vec3<f32>(drag.x,c,drag.y),
    vec3<f32>(-k.x*drag.y,-drag.y,1.0-k.y*drag.y));
}
`
export const stemCode=`
fn bendStem(base: vec3<f32>, p: vec3<f32>, wind: vec4<f32>, air: vec4<f32>,
  height: f32, response: f32, motion: f32) -> mat3x3<f32> {
  let flow = cvStem(base, wind, air);
  return cvTurn(flow.xy * cvLean(p.y, length(p), flow.z, height, response, motion));
}
`
const bend=wgslFn(stemCode,[windNoise,wgsl(stemRule)])

// For streamed plantPopulation draws. The base is a view of the
// translation column on this frame's instance, regardless of which
// plant held the same slot last frame. The parent handles camera motion.
// sway: the rule in numbers, for whoever makes simpler versions of a
// plant (virtual/make.js knows it too).
// tallest: how high the highest of them is, in metres.
export function plantWind(settings,{height=.72,response=.52,motion=.24,tallest=1.5*height}={},taper){
  if(!valid(height)||!height||!valid(response)||!valid(motion)||!motion||!valid(tallest))throw RangeError('Invalid plant bend')
  const flow=windFlow(settings,0,{reach:response*tallest}),{sways}=flow
  const eye=taper&&new Vector3()
  const position=placementMotion(eye,taper,(base,p,before,shadow)=>{
    const {wind,air}=before?flow.before:shadow?flow.soon:flow
    return bend({base,p,wind,air,height,response,motion})
  },{wind:flow.wind,air:flow.air,height,response,motion})
  return {position,motion,sway:{height,response,motion},sways,taperEnd:taper?.far,set:flow.set,at(t,viewer){
    if(eye){
      // (The steepest that smoothstep gets is one and a half.)
      sways.eased+=1.5/(taper.far-taper.near)*eye.distanceTo(viewer)
      eye.copy(viewer)
    }
    flow.at(t)
  }}
}
