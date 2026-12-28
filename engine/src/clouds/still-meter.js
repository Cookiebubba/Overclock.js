import {lookWgsl,stillShown} from './still-look.js'

// What a light meter has to know of a sky that stands still. The meter looks
// at the scene in a few cells and lays a picture of the clouds over it. A
// living sky has one. Here the clouds in the open sky are part of the scene,
// and those before land are laid over it later, so a small picture says for
// each cell what light they add and how much of the scene stays.
const CELLS=[96,64],BYTES=176
// The pictures in the order in which still-look.js takes them.
const PARTS=['sky','gaps','ways','smooth_','behind'],pictures=v=>[v.picture,v.gaps,v.ways,v.smooth,v.behind]

const shader=/* wgsl */`
${lookWgsl}
${stillShown}
struct See {
  rays: mat4x4f,  // from the screen to a way from the eye
  solar: vec4f,   // towards the sun, kilometres that the eye is high
  front: vec4f,   // the picture that shows, see still-look.js, without how near clouds are
  back: vec4f,    // the one that comes in, and how far it has
  tune: vec4f,    // clear depth, sunlight, how near the clouds are
  gone: vec4f,    // how far the eye has gone since the first was drawn
  gone1: vec4f,   // and since the second
}
@group(0) @binding(0) var<uniform> see: See;
@group(0) @binding(1) var linear_: sampler;
@group(0) @binding(2) var depth: texture_depth_2d;
@group(0) @binding(3) var clear: texture_2d<f32>;
${[0,1].flatMap(i=>PARTS.map((name,k)=>`@group(0) @binding(${4+i*PARTS.length+k}) var ${name+i}: texture_2d<f32>;`)).join('\n')}
@group(0) @binding(${4+2*PARTS.length}) var result: texture_storage_2d<rgba16float,write>;
// The light to add in a cell and how much of the scene stays there. Clouds in
// the open sky are part of the scene already, so they only take their own share.
fn cell(seen: vec4f, dir: vec3f, low: f32, open: bool) -> vec4f {
  if (!open) { return seen; }
  let hides = (1.0-seen.a)*stillShown(dir,low);
  return vec4f(seen.rgb*hides,1.0-hides);
}
@compute @workgroup_size(8,8)
fn meter_sky(@builtin(global_invocation_id) id: vec3u) {
  let uv = (vec2f(id.xy)+0.5)/vec2f(${CELLS.map(v=>v+'.0').join()});
  let z = textureLoad(depth,vec2i(uv*vec2f(textureDimensions(depth))),0);
  // The clear depth lies infinitely far away. Anything else gives its way.
  let open = z==see.tune.x;
  let v = see.rays*vec4f(uv.x*2.0-1.0,1.0-uv.y*2.0,select(z,0.5,open),1.0);
  let way = v.xyz/v.w;
  let away = select(length(way),1e9,open);
  let dir = normalize(way);
  var sum = cell(stillLook(${PARTS.map(v=>v+0).join()},clear,linear_,dir,away,see.gone.xyz,vec4f(see.front.xyz,see.tune.z),see.solar),dir,see.front.x,open);
  if (see.back.w>0.0) {
    let next = cell(stillLook(${PARTS.map(v=>v+1).join()},clear,linear_,dir,away,see.gone1.xyz,vec4f(see.back.xyz,see.tune.z),see.solar),dir,see.back.x,open);
    sum = mix(sum,next,see.back.w);
  }
  textureStore(result,id.xy,vec4f(sum.rgb*see.tune.y,sum.a));
}
`

export function stillMeter(device){
  const U=GPUBufferUsage,C=GPUShaderStage.COMPUTE
  const state=device.createBuffer({label:'Still sky meter',size:BYTES,usage:U.UNIFORM|U.COPY_DST}),f=new Float32Array(BYTES/4)
  const target=device.createTexture({label:'Still sky meter',size:CELLS,format:'rgba16float',usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC})
  const linear=device.createSampler({magFilter:'linear',minFilter:'linear',addressModeU:'repeat'})
  const kinds=[{buffer:{}},{sampler:{}},{texture:{sampleType:'depth'}},...Array.from({length:1+2*PARTS.length},()=>({texture:{}})),{storageTexture:{format:'rgba16float'}}]
  const layout=device.createBindGroupLayout({label:'Still sky meter',entries:kinds.map((v,binding)=>({binding,visibility:C,...v}))})
  let pipeline=null,held=[],group=null
  device.createComputePipelineAsync({label:'Still sky meter',layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),
    compute:{module:device.createShaderModule({label:'Still sky meter',code:shader}),entryPoint:'meter_sky'}}).then(v=>{pipeline=v},()=>{})
  //   rays, eye  of the camera, "clear" the depth of open sky
  //   front, back, come  the pictures and how far the next one is in, see still.js
  //   gone, near  how far the eye has gone since each, and how near clouds are
  // Nothing comes back until there is a picture.
  function look({rays,solar,km,clear,sunlight,depth,whole,front,back,come,gone,near}){
    if(!pipeline||!front||!depth)return null
    const second=back??front,now=[depth,whole,front,second]
    if(now.some((v,i)=>v!==held[i])){
      held=now
      const seen=[whole,...[front,second].flatMap(pictures)].map(t=>t.createView())
      group=device.createBindGroup({layout,entries:[{buffer:state},linear,depth.createView({aspect:'depth-only'}),...seen,target.createView()].map((resource,binding)=>({binding,resource}))})
    }
    f.set(rays)
    f.set([...solar,km],16)
    f.set([front.low,front.floor,1/front.gain,1],20)
    f.set([second.low,second.floor,1/second.gain,back?come:0],24)
    f.set([clear,sunlight,near,0,...gone[0],0,...gone[1],0],28)
    device.queue.writeBuffer(state,0,f)
    const encoder=device.createCommandEncoder({label:'Still sky meter'}),pass=encoder.beginComputePass({label:'Still sky meter'})
    pass.setPipeline(pipeline);pass.setBindGroup(0,group)
    pass.dispatchWorkgroups(CELLS[0]/8,CELLS[1]/8)
    pass.end()
    device.queue.submit([encoder.finish()])
    return target
  }
  return {look,dispose(){held=[];group=null;state.destroy();target.destroy()}}
}
