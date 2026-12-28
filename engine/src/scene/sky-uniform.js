import {SKY_COLUMNS,SKY_ROWS} from './sky-light.js'
import {shadeSampled} from '../clouds/shade-read.js'

// Reuse the raw lighting bind group in every trace. A zeroed binding
// selects the analytic sky alone. The final four rows move independently
// of the sky image. The projected cloud shadow reuses the field sampler.
const headerBytes=2*64
const gridOffset=headerBytes+SKY_COLUMNS*SKY_ROWS*16
const planeOffset=gridOffset+16
export const SKY_BYTES=planeOffset+64
export function skyUpload(queue,buffer){
  const data=new Float32Array(headerBytes/4)
  let image=null,current=null,previous=null,plane,region
  return (environment,clear,rows,grid)=>{
    if(grid!==region){
      queue.writeBuffer(buffer,gridOffset,grid??new Float32Array(4))
      region=grid
    }
    if(rows!==plane){
      // A shadow with depth has two more rows. Without them every point
      // lies far behind the whole cloud.
      const plan=new Float32Array(16)
      if(rows){plan[11]=-1e6;plan.set(rows)}
      queue.writeBuffer(buffer,planeOffset,plan)
      plane=rows
    }
    if(!environment&&!current||environment===current&&clear===previous)return
    previous=clear
    if(!environment){
      data.fill(0)
      current=null
    }else{
      if(image!==environment.image){
        image=environment.image
        queue.writeBuffer(buffer,headerBytes,image.table)
      }
      data.set(environment.inverse,0)
      data[15]=environment.intensity
      for(const [i,channel] of ['x','b','z','a'].entries())data.set(clear[channel],16+i*4)
      current=environment
    }
    queue.writeBuffer(buffer,0,data)
  }
}

export const skyUniform=/* wgsl */`
struct SkyLight {
  inverse: mat4x4f, // xyz: direction transform, final w: intensity
  clear: mat4x4f,   // irradiance from the image and hemisphere together
  bins: array<vec4f, ${SKY_COLUMNS*SKY_ROWS}>,
  region: vec4f,
  cloudU: vec4f,
  cloudV: vec4f,
  cloudW: vec4f,
  cloudFar: vec4f,
}
@group(0) @binding(11) var<uniform> skyLight: SkyLight;
@group(0) @binding(12) var cloudCover: texture_2d<f32>;
@group(0) @binding(13) var horizonMap: texture_2d<f32>;
fn horizon_shadow(p: vec3f) -> f32 {
  let g = skyLight.region;
  if (g.z <= 0.0) { return 1.0; }
  let dims = vec2f(textureDimensions(horizonMap));
  let grid = (p.xz-g.xy)*g.z+0.5;
  let edge = min(grid,dims-grid);
  let weight = smoothstep(0.0,8.0,min(edge.x,edge.y));
  let r = textureSampleLevel(horizonMap,bilinear,grid/dims,0.0);
  return mix(1.0,smoothstep(-r.w,r.w,max(p.y-r.x,0.0)-r.y),weight);
}
${shadeSampled('cloud_light','cloudCover','bilinear')}
fn cloud_shadow(p: vec3f) -> f32 {
  let visibility = horizon_shadow(p);
  let u = skyLight.cloudU;
  if (dot(u.xyz, u.xyz) == 0.0) { return visibility; }
  if (skyLight.cloudW.w > -9e5) { return visibility * cloud_light(p, u, skyLight.cloudV, skyLight.cloudW, skyLight.cloudFar); }
  let q = vec4f(p, 1.0);
  return visibility * textureSampleLevel(cloudCover, bilinear, vec2f(dot(u, q), dot(skyLight.cloudV, q)), 0.0).x;
}
fn environment_on() -> bool { return skyLight.inverse[3].w > 0.0; }
fn environment_uv(dir: vec3f) -> vec2f {
  let d = (skyLight.inverse * vec4f(dir, 0.0)).xyz;
  var u = 0.5;
  if (dot(d.xz, d.xz) > 1e-12) { u = fract(atan2(d.z, d.x) / 6.28318530718 + 0.5); }
  return vec2f(u, clamp(0.5 + d.y * 0.5, 0.0, 1.0)) * vec2f(${SKY_COLUMNS}.0, ${SKY_ROWS}.0);
}
fn environment_ray(dir: vec3f) -> vec3f {
  let p = environment_uv(dir);
  let i = min(u32(p.x), ${SKY_COLUMNS-1}u);
  let j = min(u32(p.y), ${SKY_ROWS-1}u);
  return skyLight.bins[j * ${SKY_COLUMNS}u + i].rgb * skyLight.inverse[3].w;
}
`

// Explicit reflection lookups (e.g. a planar substitute) need a sky
// on a miss. Interpolate between bin centres across the azimuth seam.
// Diffuse rays keep the original bin averages used by skyMoments().
export const mirrorSky=/* wgsl */`
fn mirror_sky(dir: vec3f, material: bool) -> vec3f {
  if (!environment_on()) { return sky(dir); }
  if (material) { return vec3f(0.0); }
  let xy = environment_uv(dir) - 0.5;
  let i = u32(i32(floor(xy.x)) + ${SKY_COLUMNS}) % ${SKY_COLUMNS}u;
  let j = (i + 1u) % ${SKY_COLUMNS}u;
  let y = clamp(xy.y, 0.0, ${SKY_ROWS-1}.0);
  let a = u32(y) * ${SKY_COLUMNS}u;
  let b = min(u32(y) + 1u, ${SKY_ROWS-1}u) * ${SKY_COLUMNS}u;
  let lo = mix(skyLight.bins[a+i].rgb, skyLight.bins[a+j].rgb, fract(xy.x));
  let hi = mix(skyLight.bins[b+i].rgb, skyLight.bins[b+j].rgb, fract(xy.x));
  let fill = sky(dir) - environment_ray(dir);
  return fill + mix(lo, hi, fract(y)) * skyLight.inverse[3].w;
}
`
