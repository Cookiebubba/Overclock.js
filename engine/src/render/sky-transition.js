import {pipelineAhead,pipelineNow} from './pipeline-ahead.js'

// One short transition between *complete* filtered captures. Keep the
// texture shared by materials, the visible clear sky and field lighting
// stable. Write into a scratch pyramid so the pass can read the previous
// publication. All six faces and all roughness levels use the same weight.
const shader=/* wgsl */`
@group(0) @binding(0) var prior: texture_2d_array<f32>;
@group(0) @binding(1) var next: texture_2d_array<f32>;
@group(0) @binding(2) var dest: texture_storage_2d_array<rgba16float,write>;
@group(0) @binding(3) var<uniform> weight: f32;

@compute @workgroup_size(8,8)
fn blend(@builtin(global_invocation_id) p: vec3u) {
  if (any(p.xy >= textureDimensions(dest))) { return; }
  let a = textureLoad(prior, p.xy, p.z, 0);
  let b = textureLoad(next, p.xy, p.z, 0);
  // Interpolate fourth roots. At dusk an equal change in radiance
  // is much more conspicuous near the dark end of the transition.
  let u = sqrt(sqrt(max(a,vec4f(0.0))));
  let v = sqrt(sqrt(max(b,vec4f(0.0))));
  let r = mix(u, v, weight);
  textureStore(dest, p.xy, p.z, (r*r)*(r*r));
}`

const blending=['Sky transition',device=>
  ({layout:'auto',compute:{module:device.createShaderModule({label:'Sky transition',code:shader}),entryPoint:'blend'}})]
export const skyTransitionAhead=device=>pipelineAhead(device,...blending)

export function skyTransition(renderer,front,work){
  const {backend}=renderer,{device}=backend
  const dst=backend.get(front.texture).texture,src=backend.get(work.texture).texture
  const pipeline=pipelineNow(device,...blending)
  const uniform=device.createBuffer({size:4,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
  const scratch=device.createTexture({label:'Sky transition',size:[dst.width,dst.height,6],
    format:'rgba16float',mipLevelCount:dst.mipLevelCount,
    usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_SRC})
  const levels=front.texture.mipmaps.map(({width,height},mipLevel)=>{
    const view={dimension:'2d-array',baseMipLevel:mipLevel,mipLevelCount:1}
    const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
      {binding:0,resource:dst.createView(view)},{binding:1,resource:src.createView(view)},
      {binding:2,resource:scratch.createView(view)},{binding:3,resource:{buffer:uniform}}]})
    return {width,height,mipLevel,group}
  })
  const value=new Float32Array(1)
  function step(left){
    // The current texture already holds all preceding increments.
    // The last frame copies the completed capture exactly.
    value[0]=1/left
    device.queue.writeBuffer(uniform,0,value)
    const encoder=device.createCommandEncoder()
    const pass=encoder.beginComputePass({label:'Sky transition'})
    pass.setPipeline(pipeline)
    for(const {width,height,group} of levels){
      pass.setBindGroup(0,group)
      pass.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(height/8),6)
    }
    pass.end()
    for(const {width,height,mipLevel} of levels)
      encoder.copyTextureToTexture({texture:scratch,mipLevel},{texture:dst,mipLevel},[width,height,6])
    device.queue.submit([encoder.finish()])
    front.texture.needsPMREMUpdate=true
  }
  return {step,dispose(){uniform.destroy();scratch.destroy()}}
}
