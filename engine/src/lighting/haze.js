import {Vector2,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {Fn,cameraPosition,output,positionWorld,vec3,vec4,wgslFn} from "../../node_modules/three/build/three.tsl.js"
import {perRender} from '../render/per-render.js'
import {beam} from './moon.js'
import {earth} from './scattering.js'

// Use the physical sky's lowest altitude as the reference plane. The
// optional extra layer describes local mist in inverse kilometres. Its
// scale height and the scene's reference plane are in world metres.
export function hazeSettings(input){
  if(input==null||input==='off')return null
  if(input==='on')input={}
  if(typeof input!=='object'||Array.isArray(input))throw RangeError('Use haze=on, off or haze settings')
  for(const key of Object.keys(input))
    if(!['datum','mist','height','shadows','reach','filter'].includes(key))throw RangeError('Unknown haze setting '+key)
  const {datum=0,mist=0,height=110,shadows=true,reach=8192,filter='load'}=input
  if(!['load','linear'].includes(filter))throw RangeError('Use a load or linear haze filter')
  if(typeof shadows!=='boolean'||!Number.isFinite(reach)||reach<100||reach>65536)
    throw RangeError('Invalid haze shadows or reach')
  if(!Number.isFinite(datum)||!Number.isFinite(mist)||mist<0||mist>2||
     !Number.isFinite(height)||height<1||height>4000)throw RangeError('Invalid haze density, altitude or height')
  return {datum,mist,height,shadows,reach,filter}
}

// Integrate density exactly for a straight sight line through the
// exponential profiles. Count the part below the datum at full density.
// For shallow angles the series avoids cancellation in 1-exp(-x).
// Direct and returned light use the mean altitude of the segment. Six
// RGB uniforms avoid extra samplers in the most crowded materials.
const {gas,gasHeight,dustHeight,albedo,g,forward}=earth
const path=wgslFn(`
fn aerialPath(surface: vec3<f32>, eye: vec3<f32>, p: vec3<f32>, key: vec3<f32>,
  medium: vec4<f32>, aureole: f32, visibility: vec4<f32>, sun0: vec3<f32>, sun1: vec3<f32>, sun2: vec3<f32>,
  fill0: vec3<f32>, fill1: vec3<f32>, fill2: vec3<f32>) -> vec3<f32> {
  let span = (p-eye)*0.001;
  let km = length(span);
  let mu = clamp(dot(span,key)/max(km,0.000001),-1.0,1.0);
  let low = min(eye.y,p.y)-medium.x;
  let lo = max(0.0,low)*0.001;
  let hi = max(0.0,max(eye.y,p.y)-medium.x)*0.001;
  let above = select(1.0,min(hi/max(0.000001,abs(span.y)),1.0),low<0.0);
  let scales = vec3<f32>(${1/gasHeight},${1/dustHeight},medium.w);
  let dh = (hi-lo)*scales;
  let mean = select(1.0 - dh*(0.5 - dh/6.0),(1.0-exp(-dh))/max(dh,vec3<f32>(0.001)),dh>vec3<f32>(0.01));
  let density = mix(vec3<f32>(1.0),mean*exp(-lo*scales),above);
  let ray = vec3<f32>(${gas.join(',')})*density.x;
  let dust = medium.y*density.y;
  let mist = medium.z*density.z;
  let scatter = dust*${albedo} + mist;
  let loss = ray + vec3<f32>(dust + mist);
  let phase = ${3/(16*Math.PI)}*(1.0+mu*mu);
  let broad = phase*${2*(1-g*g)/(2+g*g)}/pow(${1+g*g} - mu*${2*g},1.5);
  let narrow = phase*${2*(1-forward*forward)/(2+forward*forward)}/pow(${1+forward*forward} - mu*${2*forward},1.5);
  let mie = mix(broad,narrow,aureole);

  let h = (lo+hi)*0.5*above;
  let a = min(h/0.4,1.0);
  let b = clamp((h-0.4)/2.0,0.0,1.0);
  let sun = mix(mix(sun0,sun1,a),sun2,b);
  let fill = mix(mix(fill0,fill1,a),fill2,b);
  let lit = dust*${albedo}*visibility.y + mist*visibility.z;
  let direct = (ray*phase*visibility.x + vec3<f32>(lit*mie))*sun;
  let source = direct + (ray + vec3<f32>(scatter))*fill*visibility.w;
  return mix(surface,source/max(loss,vec3<f32>(1e-9)),1.0-exp(-loss*km));
}
`)

export function daylightHaze(air,sunlight,key,{datum,mist,height},shadows,night){
  // Weather can add damp air that reaches much higher than valley mist.
  const damp=perRender(new Vector2(mist,1000/height))
  const medium=vec4(datum,air.dust,damp)
  // These six radiances change with the sun and are common to
  // every material, even when the geometry is stationary.
  const levels=[0,.4,2.4],signals=()=>levels.map(()=>perRender(new Vector3()))
  const sun=signals(),fill=signals()
  const seen=(surface,eye,p,light)=>path(surface,eye,p,vec3(key),medium,air.aureole,light,...sun,...fill)
  const node=Fn(()=>vec4(seen(output.rgb,cameraPosition,positionWorld,shadows?.sample()??vec4(1)),output.a))()
  // What the air between the eye and a place in view adds to a picture, and
  // how much it leaves of what is behind it.
  function before(eye,p){
    const light=vec4(shadows?.sample(p,eye)??1).toVar(),adds=seen(vec3(0),eye,p,light).toVar()
    return {adds,leaves:seen(vec3(1),eye,p,light).sub(adds)}
  }
  let last
  const rgb=[0,0,0]
  // Closed cloud takes the blue sky from the air below it and fills it
  // with its own dim grey light instead. "sun" is how much of the sunlight
  // it gets where nothing else tells it.
  function update(y=key.value.y,cover=null){
    const murk=cover?.murk??0,lit=cover?.sun??1,mark=cover?y+cover.open*7+cover.glow[1]*13+murk*17+lit*19:y
    if(cover)damp.value.set(mist+murk,mist+murk?1000*(mist+murk)/(mist*height+murk*1200):1000/height)
    if(mark===last)return
    last=mark
    for(const [i,h] of levels.entries()){
      sun[i].value.fromArray(beam(air,night?.settings.moon,h,y,rgb)).multiplyScalar(sunlight*lit)
      air.indirect.sample(h,y,rgb)
      night?.addFill(rgb,y,.55,h)
      if(cover)for(let c=0;c<3;c++)rgb[c]=rgb[c]*cover.open+cover.glow[c]*(1-cover.open)
      fill[i].value.fromArray(rgb).multiplyScalar(sunlight)
    }
  }
  return {node,before,update,get thins(){return damp.value.y}}
}
