import {DataUtils} from "../../node_modules/three/build/three.webgpu.js"
import {earth} from '../lighting/scattering.js'

// The air tables of the daylight sky for raw shaders. Kilometres here,
// as in scattering.js. The same light reaches ground, haze and clouds.
export const airWgsl=(first=0,group=1)=>/* wgsl */`
@group(${group}) @binding(${first}) var sunTable: texture_2d<f32>;
@group(${group}) @binding(${first+1}) var fillTable: texture_2d<f32>;
@group(${group}) @binding(${first+2}) var smooth_: sampler;
struct Air {
  solar: vec4f,  // true direction to the sun, w dust per km
  lunar: vec4f,  // rgb of the moon with its fade, w aureole share
  dark: vec4f,   // zenith glow of the night, w altitude of the eye km
  ground: vec4f, // reflectance of the land, w brightness of sunlight
}
@group(${group}) @binding(${first+3}) var<uniform> air: Air;
const R_ = ${earth.radius}.0;
const GAS = vec3f(${earth.gas.join(',')});
const OZONE = vec3f(${earth.ozone.join(',')});
fn rim(h: f32) -> f32 { return -sqrt(max(h,0.0)*(2.0*R_+h))/(R_+h); }
// Where a scene has no land, the level ground of the planet shows. From a
// few metres up it is so close that no air lies before it, and stands there
// as a grey sheet. So it is seen as from a hill and fades into the horizon,
// which stays where it is. Height and slope of the view from there.
const HILL = 0.4;
fn from_hill(h: f32, y: f32) -> vec2f {
  let up = max(h,HILL);
  return vec2f(up,rim(up)+(y-rim(h))*(1.0+rim(up))/(1.0+rim(h)));
}
fn table(t: texture_2d<f32>, u: vec2f) -> vec3f {
  let n = vec2f(textureDimensions(t));
  return textureSampleLevel(t,smooth_,(clamp(u,vec2f(0),vec2f(1))*(n-1.0)+0.5)/n,0.0).rgb;
}
// Sunlight left at an altitude for a direction to the light, the disc
// setting over the round horizon that this altitude sees.
fn sun_at(h: f32, mu: f32) -> vec3f {
  let e = mu-rim(h);
  let u = sqrt(max(0.0,e/(1.0-rim(h))));
  return table(sunTable,vec2f(u,sqrt(clamp(h/${earth.top}.0,0.0,1.0))))*smoothstep(-${earth.sunRadius},${earth.sunRadius},e);
}
fn fill_at(h: f32, mu: f32) -> vec3f {
  return table(fillTable,vec2f(sqrt(clamp((mu+0.2)/1.2,0.0,1.0)),sqrt(clamp(h/${earth.top}.0,0.0,1.0))));
}
fn ozone_at(z: f32) -> f32 { return max(0.0,1.0-abs(z-25.0)/15.0); }
fn lobe(mu: f32, g: f32) -> f32 {
  return ${3/(16*Math.PI)}*(1.0+mu*mu)*2.0*(1.0-g*g)/(2.0+g*g)/pow(1.0+g*g-2.0*g*mu,1.5);
}
fn dust_phase(mu: f32, narrow: f32) -> f32 { return mix(lobe(mu,${earth.g}),lobe(mu,${earth.forward})*narrow,air.lunar.w); }
// Light an air parcel sends towards the eye, per km, split into the part
// that a shadow can remove and the part that comes from all around.
struct Glow { direct: vec3f, ambient: vec3f, loss: vec3f }
fn glow(z: f32, up: f32, d: f32, sunCos: f32, narrow: f32) -> Glow {
  let gas = GAS*exp(-z/${earth.gasHeight}.0);
  let dust = air.solar.w*exp(-z/${earth.dustHeight});
  // Elevation of the light over the horizontal at the parcel.
  let r = R_+z;
  let mu = clamp(((R_+up)*air.solar.y+d*sunCos)/r,-1.0,1.0);
  let phase = ${3/(16*Math.PI)}*(1.0+sunCos*sunCos);
  let scatter = dust*${earth.albedo};
  var g: Glow;
  g.direct = (gas*phase+scatter*dust_phase(sunCos,narrow))*sun_at(z,mu);
  g.ambient = (gas+scatter)*fill_at(z,mu);
  if (air.lunar.x+air.lunar.y>0.0) {
    g.direct += (gas*phase+scatter*dust_phase(-sunCos,narrow))*sun_at(z,-mu)*air.lunar.rgb;
    g.ambient += (gas+scatter)*fill_at(z,-mu)*air.lunar.rgb;
  }
  g.loss = gas+dust+OZONE*ozone_at(z);
  return g;
}
`

function half(device,label,{data,width,height}){
  const t=device.createTexture({label,size:[width,height],format:'rgba16float',
    usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST})
  device.queue.writeTexture({texture:t},Uint16Array.from(data,DataUtils.toHalfFloat),{bytesPerRow:width*8},[width,height])
  return t
}

export const AIR_BYTES=64
export function airResources(device,tables){
  const sun=half(device,'Sun through the air',tables.sun),fill=half(device,'Light returned by the air',tables.indirect)
  const smooth=device.createSampler({minFilter:'linear',magFilter:'linear'})
  const state=device.createBuffer({label:'Air state',size:AIR_BYTES,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
  const entries=first=>[{binding:first,resource:sun.createView()},{binding:first+1,resource:fill.createView()},
    {binding:first+2,resource:smooth},{binding:first+3,resource:{buffer:state}}]
  return {entries,state,smooth,write:v=>device.queue.writeBuffer(state,0,v),dispose(){sun.destroy();fill.destroy();state.destroy()}}
}

// Two pictures of the air seen from the eye, without clouds. "Whole" is
// everything up to space or the ground, less the narrow glow around the
// light, which the daylight sky adds where it is seen. "Veil" is the part
// in front of a distance, its alpha the share that shadows can take away.
// Columns turn away from the light, rows open up at the horizon.
export const VEIL={across:48,rows:64,depth:32,reach:180}
export const WHOLE={across:128,rows:160}
export const outer=Math.cos(7*Math.PI/180),inner=Math.cos(4*Math.PI/180)
export const viewWgsl=/* wgsl */`
fn view_uv(dir: vec3f, light: vec3f, h: f32, size: vec2f) -> vec2f {
  let a = normalize(dir.xz+vec2f(1e-7,0.0));
  let b = normalize(light.xz+vec2f(1e-7,0.0));
  let turn = acos(clamp(dot(a,b),-1.0,1.0))/3.14159265;
  let dip = -sqrt(max(h,0.0)*(2.0*${earth.radius}.0+h))/(${earth.radius}.0+h);
  let y = dir.y-dip;
  let above = sqrt(max(0.0,y)/(1.0-dip));
  let below = sqrt(max(0.0,-y)/(1.0+dip));
  // A quarter of the rows look down. Texel centres on both sides.
  let k = size.y*0.25;
  let v = select(k-0.5-below*(k-1.0),k+0.5+above*(3.0*k-1.0),y>=0.0)/size.y;
  return vec2f((sqrt(turn)*(size.x-1.0)+0.5)/size.x,v);
}
const VEIL_SIZE = vec2f(${VEIL.across}.0,${VEIL.rows}.0);
const WHOLE_SIZE = vec2f(${WHOLE.across}.0,${WHOLE.rows}.0);
fn veil_slice(km: f32) -> f32 { return sqrt(clamp(km/${VEIL.reach}.0,0.0,1.0)); }
`
const directionWgsl=/* wgsl */`
fn view_dir(cell: vec2u, light: vec3f, h: f32, size: vec2u) -> vec3f {
  let u = f32(cell.x)/f32(size.x-1u);
  let turn = u*u*3.14159265;
  let k = size.y/4u;
  let dip = rim(h);
  var y = 0.0;
  if (cell.y>=k) {
    let v = f32(cell.y-k)/f32(3u*k-1u);
    y = dip+v*v*(1.0-dip);
  } else {
    let v = f32(k-1u-cell.y)/f32(k-1u);
    y = dip-0.00005-v*v*(1.0+dip);
  }
  y = clamp(y,-1.0,1.0);
  let b = normalize(light.xz+vec2f(1e-7,0.0));
  let side = vec2f(-b.y,b.x);
  let xz = (b*cos(turn)+side*sin(turn))*sqrt(max(0.0,1.0-y*y));
  return vec3f(xz.x,y,xz.y);
}
`

const veilShader=/* wgsl */`
${airWgsl(0,0)}
${viewWgsl}
${directionWgsl}
@group(0) @binding(4) var veil: texture_storage_3d<rgba16float,write>;
@group(0) @binding(5) var whole: texture_storage_2d<rgba16float,write>;
fn dark_sky(dir_y: f32, h: f32) -> vec3f {
  if (air.dark.x<=0.0||dir_y<rim(h)) { return vec3f(0); }
  let u = sqrt(max(0.0,(dir_y-rim(h))/(1.0-rim(h))));
  let shell = ${(earth.radius/(earth.radius+90))**2};
  let factor = sqrt(1.0-shell*(1.0-dir_y*dir_y));
  return table(sunTable,vec2f(u,sqrt(h/${earth.top}.0)))*air.dark.rgb*(0.6/factor+0.4);
}
// Kilometres to space or to the ground.
fn far_end(h: f32, y: f32) -> f32 {
  let a = (R_+h)*y;
  return select(sqrt(a*a+(${earth.top}.0-h)*(2.0*R_+${earth.top}.0+h))-a,-a-sqrt(max(0.0,a*a-h*(2.0*R_+h))),y<rim(h));
}
fn height_at(h: f32, y: f32, d: f32) -> f32 { return max(0.0,sqrt((R_+h)*(R_+h)+d*(d+2.0*(R_+h)*y))-R_); }
@compute @workgroup_size(8,8)
fn integrate(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(veil);
  if (any(id.xy>=size.xy)) { return; }
  let h = air.dark.w;
  let dir = view_dir(id.xy,air.solar.xyz,h,size.xy);
  let c = clamp(dot(dir,air.solar.xyz),-1.0,1.0);
  let end = far_end(h,dir.y);
  var through = vec3f(1);
  var direct = vec3f(0);
  var ambient = vec3f(0);
  var from_ = 0.0;
  for (var k = 0u; k < size.z; k++) {
    let w = f32(k)/f32(size.z-1u);
    let to = min(end,w*w*${VEIL.reach}.0);
    if (to>from_) { for (var i = 0u; i < 3u; i++) {
      let s = (to-from_)/3.0;
      let d = from_+(f32(i)+0.5)*s;
      let g = glow(height_at(h,dir.y,d),h,d,c,1.0);
      let keep = exp(-g.loss*s);
      let w3 = through*(1.0-keep)/max(g.loss,vec3f(1e-7));
      direct += g.direct*w3;
      ambient += g.ambient*w3;
      through *= keep;
    }}
    from_ = max(from_,to);
    let sum = direct+ambient;
    let grey = vec3f(0.2126,0.7152,0.0722);
    textureStore(veil,vec3u(id.xy,k),vec4f(sum,dot(direct,grey)/max(dot(sum,grey),1e-9)));
  }
}
@compute @workgroup_size(8,8)
fn clear(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(whole);
  if (any(id.xy>=size)) { return; }
  var h = air.dark.w;
  let dir = view_dir(id.xy,air.solar.xyz,h,size);
  let c = clamp(dot(dir,air.solar.xyz),-1.0,1.0);
  let hit = dir.y<rim(h);
  let hill = from_hill(h,dir.y);
  let slope = select(dir.y,hill.y,hit);
  h = select(h,hill.x,hit);
  let end = far_end(h,slope);
  // The sky keeps the narrow glow of the light out. Its share fades in
  // from seven degrees to four, as the part that is added later fades out.
  let narrow = 1.0-smoothstep(${outer},${inner},abs(c));
  var through = vec3f(1);
  var rgb = vec3f(0);
  var from_ = 0.0;
  for (var i = 1; i <= 40; i++) {
    let x = f32(i)/40.0;
    let to = end*select(x*x,1.0-(1.0-x)*(1.0-x),hit);
    let d = (from_+to)*0.5;
    let g = glow(height_at(h,slope,d),h,d,c,narrow);
    let keep = exp(-g.loss*(to-from_));
    rgb += (g.direct+g.ambient)*through*(1.0-keep)/max(g.loss,vec3f(1e-7));
    through *= keep;
    from_ = to;
  }
  rgb += dark_sky(slope,h);
  if (hit) {
    let mu = clamp(((R_+h)*air.solar.y+end*c)/R_,-1.0,1.0);
    var lit = sun_at(0.0,mu)*max(0.0,mu)/3.14159265+fill_at(0.0,mu);
    lit += (sun_at(0.0,-mu)*max(0.0,-mu)/3.14159265+fill_at(0.0,-mu))*air.lunar.rgb;
    rgb += through*lit*air.ground.rgb;
  }
  textureStore(whole,id.xy,vec4f(rgb,1.0));
}
`

// The air in front of the eye, renewed when the light or the altitude
// changes. "group" is what the cloud passes bind at group 1.
export function airView(device,resources){
  const usage=GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC
  const {across,rows,depth}=VEIL
  const veil=device.createTexture({label:'Air in front of a distance',size:[across,rows,depth],dimension:'3d',format:'rgba16float',usage})
  const whole=device.createTexture({label:'Clear sky',size:[WHOLE.across,WHOLE.rows],format:'rgba16float',usage})
  const module=device.createShaderModule({label:'Air view',code:veilShader})
  const C=GPUShaderStage.COMPUTE
  const tables=[{binding:0,visibility:C,texture:{}},{binding:1,visibility:C,texture:{}},{binding:2,visibility:C,sampler:{}},{binding:3,visibility:C,buffer:{}}]
  const steps=[['integrate',{binding:4,visibility:C,storageTexture:{format:'rgba16float',viewDimension:'3d'}},veil,across,rows],
    ['clear',{binding:5,visibility:C,storageTexture:{format:'rgba16float'}},whole,WHOLE.across,WHOLE.rows]].map(([entryPoint,entry,t,w,h])=>{
    const layout=device.createBindGroupLayout({entries:[...tables,entry]})
    return {built:device.createComputePipelineAsync({label:'Air '+entryPoint,layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),compute:{module,entryPoint}}),
      group:device.createBindGroup({layout,entries:[...resources.entries(0),{binding:entry.binding,resource:t.createView()}]}),count:[Math.ceil(w/8),Math.ceil(h/8)]}
  })
  const ready=Promise.all(steps.map(async s=>{s.pipeline=await s.built}))
  const layout=device.createBindGroupLayout({label:'Air for clouds',entries:[...tables,{binding:4,visibility:C,texture:{viewDimension:'3d'}},{binding:5,visibility:C,texture:{}}]})
  const group=device.createBindGroup({layout,entries:[...resources.entries(0),{binding:4,resource:veil.createView()},{binding:5,resource:whole.createView()}]})
  return {ready,veil,whole,layout,group,bytes:(across*rows*depth+WHOLE.across*WHOLE.rows)*8,update(pass){
    for(const {pipeline,group,count} of steps){pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(...count)}
  },dispose(){veil.destroy();whole.destroy()}}
}
