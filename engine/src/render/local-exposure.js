import {HalfFloatType,Storage3DTexture} from "../../node_modules/three/build/three.webgpu.js"
import {screenUV,texture3D,toneMappingExposure,vec3} from "../../node_modules/three/build/three.tsl.js"

// Estimate the local illumination in stops. Two pixels separated by a
// skylight or a deep shadow should have little influence on one another,
// even if they share an edge. Use a bilateral grid of log luminance with
// fixed angular coverage. Each cell owns a rectangular piece of the *final*
// HDR frame. No history, readback or dependence on the last camera pose.
const width=32,height=18,bins=32,low=-20
const shader=/* wgsl */`
@group(0) @binding(0) var image: texture_2d<f32>;
@group(0) @binding(1) var parts: texture_storage_3d<rgba16float,write>;
var<workgroup> hist: array<atomic<u32>,${bins}>;

// Fractional deposits keep the local exposure continuous as an area
// crosses a stop. Within a workgroup all additions are exact integers.
@compute @workgroup_size(16,16)
fn meter(@builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_id) lane: vec3u,
    @builtin(local_invocation_index) k: u32) {
  let size = textureDimensions(image);
  let grid = textureDimensions(parts).xy;
  let lo = size*tile.xy/grid;
  let hi = max(lo+1u,size*(tile.xy+1u)/grid);
  for (var y=lo.y+lane.y; y<hi.y; y+=16u) {
    for (var x=lo.x+lane.x; x<hi.x; x+=16u) {
      let rgb = max(textureLoad(image,vec2u(x,y),0).rgb,vec3f(0));
      let light = dot(rgb,vec3f(0.2126,0.7152,0.0722));
      let stop = clamp(log2(max(light,exp2(${low}.0)))-(${low}.0),0.0,${bins-1}.0);
      let share = u32(round(fract(stop)*256.0));
      atomicAdd(&hist[u32(stop)],256u-share);
      if (share>0u) { atomicAdd(&hist[u32(stop)+1u],share); }
    }
  }
  workgroupBarrier();

  // Convolve across stops. Keep the sum and weight separate through
  // the spatial blur and trilinear lookup, including at sparse levels.
  if (k>=${bins}u) { return; }
  var pair = vec2f(0);
  for (var i=max(i32(k)-5,0); i<=min(i32(k)+5,${bins-1}); i++) {
    let dz = f32(i)-f32(k);
    let w = f32(atomicLoad(&hist[i]))*exp(-0.22222222*dz*dz);
    pair += vec2f(f32(i)+(${low}.0),1.0)*w;
  }
  let n = hi-lo;
  textureStore(parts,vec3u(tile.xy,k),vec4f(pair/(256.0*f32(n.x*n.y)),0,0));
}

@group(0) @binding(0) var inputGrid: texture_3d<f32>;
@group(0) @binding(1) var outputGrid: texture_storage_3d<rgba16float,write>;
const weights = array<f32,3>(6.0,4.0,1.0);
@compute @workgroup_size(8,8)
fn blur(@builtin(global_invocation_id) id: vec3u) {
  let size = vec3i(textureDimensions(inputGrid));
  let p = vec3i(id);
  if (any(p>=size)) { return; }
  var sum = vec2f(0);
  for (var y=-2; y<=2; y++) {
    for (var x=-2; x<=2; x++) {
      let q = clamp(p+vec3i(x,y,0),vec3i(0),size-1);
      sum += textureLoad(inputGrid,q,0).xy*(weights[abs(x)]*weights[abs(y)]);
    }
  }
  textureStore(outputGrid,p,vec4f(sum/256.0,0,0));
}
`

function volume(name){
  const map=new Storage3DTexture(width,height,bins)
  map.name=name
  map.type=HalfFloatType
  map.generateMipmaps=false
  return map
}

export function localExposure(renderer,{shadowRecovery=0,highlightRecovery=0,highlightStart=0,highlightReference}){
  if(!shadowRecovery&&!highlightRecovery)return null
  const parts=volume('Exposure tiles'),field=volume('Local light')
  let run,frames=0
  function prepare(){
    const {backend}=renderer,{device}=backend
    const module=device.createShaderModule({label:'Local exposure',code:shader})
    const kernel=entryPoint=>device.createComputePipeline({layout:'auto',label:'Local '+entryPoint,
      compute:{module,entryPoint}})
    const meter=kernel('meter'),blur=kernel('blur')
    for(const map of [parts,field])renderer.initTexture(map)
    const source=map=>backend.get(map).texture
    const bind=(pipeline,...textures)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
      entries:textures.map((t,binding)=>({binding,resource:t.createView()}))})
    const tiles=source(parts),spread=bind(blur,tiles,source(field)),inputs=new WeakMap()
    return map=>{
      const t=source(map)
      if(!inputs.has(t))inputs.set(t,bind(meter,t,tiles))
      const encoder=device.createCommandEncoder()
      const pass=encoder.beginComputePass({label:'Local exposure'})
      pass.setPipeline(meter)
      pass.setBindGroup(0,inputs.get(t))
      pass.dispatchWorkgroups(width,height)
      pass.setPipeline(blur)
      pass.setBindGroup(0,spread)
      pass.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(height/8),bins)
      pass.end()
      device.queue.submit([encoder.finish()])
    }
  }
  return {
    update(map){run??=prepare();run(map);frames++},
    gain(y){
      const log=y.max(2**low).log2().toVar()
      const depth=log.sub(low).add(.5).div(bins)
      const pair=texture3D(field,vec3(screenUV,depth)).level(0).xy.toVar()
      // Isolated pixels get the ordinary curve for their own brightness.
      // Leave most of the contrast near the middle of the scale intact.
      const base=pair.x.add(log.mul(.02)).div(pair.y.add(.02)).toVar()
      const gain=toneMappingExposure.div(.18).max(1e-8).log2().toVar()
      const light=base.add(gain).toVar()
      let start=highlightStart,limit=2.5
      if(highlightReference){
        // As the camera opens in shade, protect patches of direct
        // light earlier. Keep the same onset at the reference and
        // below. The derivative of the recovered stops is at most
        // highlightRecovery * (1 + rate), so brighter exposures
        // cannot darken a fixed surface. Also ease the upper limit.
        const rate=Math.min(.5,1/highlightRecovery-1)
        const extra=gain.sub(Math.log2(highlightReference)-Math.log2(.18)).max(0)
        const shift=extra.mul(rate).min(highlightStart).toVar()
        start=shift.negate().add(highlightStart)
        limit=shift.mul(highlightRecovery).add(limit)
      }
      // Keep diffuse whites bright. Apply the same soft onset to the
      // excess over the chosen stop, leaving shadow recovery unchanged.
      const stop=highlightStart?light.min(0).add(light.sub(start).max(0)).toVar():light
      const range=stop.abs().div(stop.abs().add(1.5))
      const bias=stop.min(0).mul(shadowRecovery).add(stop.max(0).mul(highlightRecovery)).mul(range)
      return bias.clamp(-2.5,limit).negate().exp2()
    },
    stats:()=>({width,height,bins,frames,bytes:width*height*bins*16}),
    dispose(){parts.dispose();field.dispose()}
  }
}
