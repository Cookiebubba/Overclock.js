import {Matrix4,NearestFilter,Storage3DTexture,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {cameraPosition,mix,positionWorld,texture3D,vec3,vec4,wgslFn} from "../../node_modules/three/build/three.tsl.js"
import {perRender} from '../render/per-render.js'
import {earth} from './scattering.js'
import {cloudShadow} from './cloud-shadow.js'
import {shadeSampled} from '../clouds/shade-read.js'
import {terrainShadow} from './horizon.js'

// For each view direction integrate the fraction of the sight line
// that sees the sun. Gas, airborne dust and valley mist need separate
// fractions because their densities fall at different rates. The light
// and actual optical depths still use the exact line to the fragment.
const width=160,height=90,slices=64

// Materials with sixteen samplers can still read this volume. WebGPU
// also keeps an independent limit on the number of sampled textures.
const readColumn=wgslFn(`
fn columnVisibility(grid: texture_3d<f32>, uvw: vec3<f32>) -> vec4<f32> {
  let dims = textureDimensions(grid);
  let p = clamp(uvw*vec3f(dims)-0.5,vec3f(0),vec3f(dims)-1.0);
  let i = min(vec3i(p),vec3i(dims)-2);
  let f = p-vec3f(i);
  let a = mix(textureLoad(grid,i,0),textureLoad(grid,i+vec3i(1,0,0),0),f.x);
  let b = mix(textureLoad(grid,i+vec3i(0,1,0),0),textureLoad(grid,i+vec3i(1,1,0),0),f.x);
  let c = mix(textureLoad(grid,i+vec3i(0,0,1),0),textureLoad(grid,i+vec3i(1,0,1),0),f.x);
  let d = mix(textureLoad(grid,i+vec3i(0,1,1),0),textureLoad(grid,i+vec3i(1,1,1),0),f.x);
  return mix(mix(a,b,f.y),mix(c,d,f.y),f.z);
}
`)

export function hazeShadows({renderer,camera,sun,clouds,profile}){
  const land=terrainShadow(sun)
  if(!profile.shadows||!land&&!clouds)return null
  if(!camera?.isPerspectiveCamera)throw TypeError('Haze shadows need a perspective camera')
  const {datum,reach,height:scale,filter}=profile
  const backend=renderer.backend,{device}=backend
  const field=new Storage3DTexture(width,height,slices)
  field.name='Daylight along view rays'
  if(filter!=='linear')field.minFilter=field.magFilter=NearestFilter
  field.generateMipmaps=false
  renderer.initTexture(field)
  const target=backend.get(field).texture.createView()
  const module=device.createShaderModule({label:field.name,code:columns(!!land,!!clouds,clouds?.depth==null)})
  const pipeline=device.createComputePipeline({layout:'auto',compute:{module,entryPoint:'integrate'}})
  const values=new Float32Array(44)
  const state=device.createBuffer({size:values.byteLength,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
  const linear=device.createSampler({minFilter:'linear',magFilter:'linear'})
  // Every surface looks up the same unjittered volume. The compute
  // pass uses its own buffer. Share the two lookup uniforms across
  // draws, including materials on otherwise stationary geometry.
  const centre=perRender(new Vector3()),project=perRender(new Matrix4())
  const rays=new Matrix4()
  const last=new Float32Array(values.length)
  let group,updates=0,cloudRevision,landRevision
  // "thins" is how fast the mist thins out with height, per kilometre.
  // Weather can make it reach higher than the scene's own.
  function update(thins=1000/scale){
    const bank=clouds&&cloudShadow(sun)
    if(!group){
      const resources=[{buffer:state},target,linear]
      if(land)resources.push(land.texture.createView())
      if(clouds)resources.push(bank.texture.createView())
      group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
        entries:resources.map((resource,binding)=>({resource,binding}))})
    }
    // Capture the unjittered lens. Each spatial or temporal subframe
    // projects its own world position into this same direction grid.
    camera.getWorldPosition(centre.value)
    project.value.copy(camera.matrixWorldInverse).setPosition(0,0,0).premultiply(camera.projectionMatrix)
    rays.copy(project.value).invert().toArray(values)
    centre.value.toArray(values,16)
    values[19]=datum
    if(land)values.set(land.grid,20)
    if(clouds)values.set(bank.rows.subarray(0,8),24)
    values.set([reach,thins,clouds?.base??0,clouds?.depth??1],32)
    if(bank?.rows.length>8)values.set(bank.rows.subarray(8),36)
    // The texture stays live during a cloud fade and while the light
    // moves behind terrain even when the camera is stationary.
    if(updates&&cloudRevision===bank?.revision&&landRevision===land?.revision&&
       values.every((v,i)=>v===last[i]))return
    last.set(values)
    cloudRevision=bank?.revision
    landRevision=land?.revision
    device.queue.writeBuffer(state,0,values)
    const encoder=device.createCommandEncoder()
    const pass=encoder.beginComputePass({label:field.name})
    pass.setPipeline(pipeline)
    pass.setBindGroup(0,group)
    pass.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(height/8))
    pass.end()
    device.queue.submit([encoder.finish()])
    updates++
  }
  function sample(p=positionWorld,eye=cameraPosition){
    const v=p.sub(centre)
    const clip=project.mul(vec4(v,1))
    const uv=clip.xy.div(clip.w.max(.0001)).mul(.5).add(.5)
    const layer=v.length().div(reach).clamp().sqrt().mul(slices-1).add(.5).div(slices)
    // A project with a spare sampler can delegate the same eight taps
    // to the texture unit. Keep both paths at the very same UVW.
    const uvw=vec3(uv,layer)
    const visibility=filter==='linear'?texture3D(field,uvw).level(0):readColumn(texture3D(field),uvw)
    // A reflection camera has no matching column at this origin.
    const distance=eye.sub(centre).length()
    return mix(visibility,vec4(1),distance.mul(10).clamp())
  }
  return {sample,update,dispose(){state.destroy();field.dispose()},
    stats:()=>({width,height,slices,updates,terrain:!!land,clouds:!!clouds,bytes:width*height*slices*4+values.byteLength})}
}

function columns(terrain,clouds,depth){
  return /* wgsl */`
struct View {
  ray: mat4x4f,
  eye: vec4f,
  grid: vec4f,
  u: vec4f,
  v: vec4f,
  extent: vec4f,
  along: vec4f,
  far: vec4f
}
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var light: texture_storage_3d<rgba8unorm,write>;
@group(0) @binding(2) var filtered: sampler;
${terrain?'@group(0) @binding(3) var ground: texture_2d<f32>;':''}
${clouds?'@group(0) @binding('+(terrain?4:3)+') var clouds: texture_2d<f32>;':''}

${clouds&&depth?shadeSampled('cloud_light','clouds','filtered'):''}
// Signed clearance above the sun horizon, penumbra, direct cloud
// transmission and the part of the indirect sky open to the valley.
fn at(p: vec3f) -> vec4f {
  var s = vec4f(1.0,0.01,1.0,1.0);
  ${terrain?`
  let uv = ((p.xz-view.grid.xy)*view.grid.z+0.5)/vec2f(textureDimensions(ground));
  let border = min(uv,1.0-uv)*vec2f(textureDimensions(ground));
  let fade = smoothstep(0.0,8.0,min(border.x,border.y));
  let q = textureSampleLevel(ground,filtered,uv,0.0);
  let above = max(0.0,p.y-q.x);
  s.x = mix(q.w,above-q.y,fade);
  s.y = q.w;
  s.w = mix(1.0,q.z,fade*(1.0-smoothstep(0.0,180.0,above)));`:''}
  ${clouds?`
  ${depth?'s.z = cloud_light(p,view.u,view.v,view.along,view.far);':`let pos = vec4f(p,1.0);
  let sun = textureSampleLevel(clouds,filtered,vec2f(dot(pos,view.u),dot(pos,view.v)),0.0);
  s.z = mix(sun.x,1.0,smoothstep(view.extent.z,view.extent.z+view.extent.w,p.y));`}`:''}
  return s;
}

@compute @workgroup_size(8,8)
fn integrate(@builtin(global_invocation_id) id: vec3u) {
  let dims = textureDimensions(light);
  if (any(id.xy>=dims.xy)) { return; }
  let ndc = (vec2f(id.xy)+0.5)*2.0/vec2f(dims.xy)-1.0;
  let dir = normalize((view.ray*vec4f(ndc,0.5,1.0)).xyz);
  let scales = 0.001*vec3f(${1/earth.gasHeight},${1/earth.dustHeight},view.extent.y);
  var prev = at(view.eye.xyz);
  var start = 0.0;
  var sum = vec4f(0);
  var lit = vec4f(0);
  for (var i=1u;i<dims.z;i++) {
    let t = f32(i)/f32(dims.z-1u);
    let end = t*t*view.extent.x;
    let next = at(view.eye.xyz+dir*end);
    // For a cell crossing a ridge shadow, interpolate the crossing
    // instead of classifying the whole interval from its midpoint.
    let spread = max(abs(next.x-prev.x),next.y+prev.y);
    let visible = clamp(0.5+0.5*(prev.x+next.x)/spread,0.0,1.0);
    let direct = visible*(prev.z+next.z)*0.5;
    let z = max(0.0,view.eye.y-view.eye.w+dir.y*(start+end)*0.5);
    let density = exp(-z*scales);
    let w = vec4f(density,density.x)*(end-start);
    sum += w;
    lit += w*vec4f(vec3f(direct),(prev.w+next.w)*0.5);
    let fraction = lit/max(sum,vec4f(1e-9));
    if (i==1u) { textureStore(light,id,fraction); }
    textureStore(light,vec3u(id.xy,i),fraction);
    start = end;
    prev = next;
  }
}
`
}
