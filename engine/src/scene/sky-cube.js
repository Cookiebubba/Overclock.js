import {SKY_COLUMNS,SKY_ROWS,skyMoments} from './sky-light.js'

// The top mip of the same rendered environment that materials see.
// Each thread integrates an equal-area bin. Stratify in azimuth and
// height so that even the poles have the right weight.
const samples=16
const code=/* wgsl */`
@group(0) @binding(0) var sky: texture_cube<f32>;
@group(0) @binding(1) var bilinear: sampler;
@group(0) @binding(2) var<storage, read_write> bins: array<vec4f>;
@compute @workgroup_size(8) fn project(@builtin(global_invocation_id) id: vec3u) {
  let bin = vec2f(vec2u(id.x % ${SKY_COLUMNS}u, id.x / ${SKY_COLUMNS}u));
  var sum = vec3f(0.0);
  for (var i = 0u; i < ${samples}u; i++) {
    let u = (bin.x + (f32(i) + 0.5) / ${samples}.0) / ${SKY_COLUMNS}.0;
    let angle = (u - 0.5) * 6.28318530718;
    // Three's CubeTextureNode flips X for WebGPU, including targets.
    let side = vec2f(-cos(angle), sin(angle));
    for (var j = 0u; j < ${samples}u; j++) {
      let y = (bin.y + (f32(j) + 0.5) / ${samples}.0) * (2.0 / ${SKY_ROWS}.0) - 1.0;
      let d = side * sqrt(1.0 - y * y);
      sum += textureSampleLevel(sky, bilinear, vec3f(d.x, y, d.y), 0.0).rgb;
    }
  }
  bins[id.x] = vec4f(sum / ${samples*samples}.0, 0.0);
}`

const pipelines=new WeakMap()
async function project(device,cube){
  let setup=pipelines.get(device)
  if(!setup){
    const module=device.createShaderModule({label:'Environment radiance',code})
    const pipeline=device.createComputePipelineAsync({label:'Environment radiance',layout:'auto',
      compute:{module,entryPoint:'project'}})
    const sampler=device.createSampler({minFilter:'linear',magFilter:'linear'})
    setup={pipeline,sampler}
    pipelines.set(device,setup)
  }
  const pipeline=await setup.pipeline
  const count=SKY_COLUMNS*SKY_ROWS,size=count*16,U=GPUBufferUsage
  const out=device.createBuffer({size,usage:U.STORAGE|U.COPY_SRC})
  const read=device.createBuffer({size,usage:U.COPY_DST|U.MAP_READ})
  try{
    const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
      {binding:0,resource:cube.createView({dimension:'cube',mipLevelCount:1})},
      {binding:1,resource:setup.sampler},{binding:2,resource:{buffer:out}}
    ]})
    const encoder=device.createCommandEncoder()
    const pass=encoder.beginComputePass({label:'Environment radiance'})
    pass.setPipeline(pipeline)
    pass.setBindGroup(0,group)
    pass.dispatchWorkgroups(count/8)
    pass.end()
    encoder.copyBufferToBuffer(out,0,read,0,size)
    device.queue.submit([encoder.finish()])
    await read.mapAsync(GPUMapMode.READ)
    const table=new Float32Array(read.getMappedRange().slice(0))
    if(!table.every(v=>Number.isFinite(v)&&v>=0))throw RangeError('Invalid cube radiance')
    return {table,moments:skyMoments(table)}
  }finally{
    out.destroy()
    read.destroy()
  }
}

// Do not wait for readback in the frame. Keep the last complete sky until
// its replacement is ready. A burst coalesces to the most recent revision.
// Camera cuts, a new target or device loss cannot publish to another sky.
export function cubeSkyReader(renderer,reduce=project){
  const cache=new WeakMap()
  let current
  function read(texture){
    current=null
    const backend=renderer?.backend
    if(!backend?.isWebGPUBackend)return {reason:'A rendered sky needs WebGPU'}
    const cube=backend.get(texture).texture
    if(!cube)return {reason:'Sky cube not rendered yet'}
    if(!['rgba16float','rgba8unorm','rgba8unorm-srgb'].includes(cube.format)||
      cube.depthOrArrayLayers!==6||cube.sampleCount!==1)return {reason:'Unsupported sky cube format'}
    let entry=cache.get(texture)
    if(!entry||entry.cube!==cube){
      entry={cube,updates:0}
      cache.set(texture,entry)
    }
    current=entry
    if(!entry.pending&&(entry.revision!==texture.pmremVersion||entry.version!==texture.version)){
      entry.revision=texture.pmremVersion
      entry.version=texture.version
      const light=texture.userData?.light
      entry.pending=reduce(backend.device,cube).then(image=>{
        image.light=light
        entry.image=image
        entry.updates++
      }).catch(error=>{entry.image={reason:'Sky cube capture failed: '+error.message}})
        .finally(()=>{entry.pending=null})
    }
    return entry.image??{reason:'Sky cube capture pending'}
  }
  read.reset=()=>{current=null}
  read.ready=()=>current?.pending
  read.stats=()=>current&&{updates:current.updates,pending:!!current.pending}
  return read
}
