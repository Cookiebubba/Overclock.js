import {movingObject} from './scene/motion.js'
import * as T from "../node_modules/three/build/three.webgpu.js"

// Non-reversed device Z. Each texel records the farthest sample in its
// footprint. Round outward on odd extents so the final row and column survive.
export function reductionShader(depth) {
  return `
@group(0) @binding(0) var src: ${depth?'texture_depth_2d':'texture_2d<f32>'};
@group(0) @binding(1) var dst: texture_storage_2d<r32float,write>;
@compute @workgroup_size(8,8)
fn reduce(@builtin(global_invocation_id) id: vec3<u32>) {
  let size = textureDimensions(dst);
  if (any(id.xy >= size)) { return; }
  let inputSize = textureDimensions(src,0);
  let start = id.xy * inputSize / size;
  let end = ((id.xy+1u) * inputSize + size-1u) / size;
  var z = 0.0;
  for (var j = start.y; j < end.y; j++) {
    for (var i = start.x; i < end.x; i++) {
      z = max(z,textureLoad(src,vec2<u32>(i,j),0)${depth?'':'.r'});
    }
  }
  textureStore(dst,id.xy,vec4<f32>(z));
}
`
}

export const cullShader=`
struct Camera {
  vp: mat4x4<f32>,
  flags: vec4<f32>
}
@group(0) @binding(0) var<uniform> camera: Camera;
@group(0) @binding(1) var<storage,read> bounds: array<vec4<f32>>;
@group(0) @binding(2) var<storage,read_write> counts: array<u32>;
@group(0) @binding(3) var pyramid: texture_2d<f32>;
@compute @workgroup_size(64)
fn visibility(@builtin(global_invocation_id) id: vec3<u32>) {
  let i=id.x;
  if (i>=arrayLength(&counts)) { return; }
  counts[i]=1u;
  let center=bounds[2u*i].xyz;
  let extent=bounds[2u*i+1u].xyz;
  var lo=vec3<f32>(1e9);
  var hi=vec3<f32>(-1e9);
  for(var k=0u;k<8u;k++){
    let signs=vec3<f32>(vec3<u32>(k,k>>1u,k>>2u)&vec3<u32>(1u))*2.0-1.0;
    let h=camera.vp*vec4<f32>(center+extent*signs,1.0);
    if(h.w<=0.001){ return; }
    let p=h.xyz/h.w;
    lo=min(lo,p);
    hi=max(hi,p);
  }
  // Bounds are unjittered. Cover both raster samples at a pixel boundary.
  lo=vec3<f32>(lo.xy-camera.flags.zw,lo.z);
  hi=vec3<f32>(hi.xy+camera.flags.zw,hi.z);
  if(camera.flags.x>0.5 && (any(hi<vec3<f32>(-1,-1,0)) || any(lo>vec3<f32>(1)))) {
    counts[i]=0u;
    return;
  }
  if(camera.flags.y<0.5 || lo.z<=0.0){ return; }
  let a=clamp(vec2<f32>(lo.x,-hi.y)*0.5+0.5,vec2<f32>(0),vec2<f32>(1));
  let btm=clamp(vec2<f32>(hi.x,-lo.y)*0.5+0.5,vec2<f32>(0),vec2<f32>(1));
  let pixels=(btm-a)*vec2<f32>(textureDimensions(pyramid,0));
  let mip=min(i32(textureNumLevels(pyramid))-1,i32(ceil(log2(max(1.0,max(pixels.x,pixels.y))))));
  let size=textureDimensions(pyramid,mip);
  let start=min(vec2<u32>(a*vec2<f32>(size)),size-1u);
  let finish=min(vec2<u32>(btm*vec2<f32>(size)),size-1u);
  var furthest=0.0;
  for(var y=start.y;y<=finish.y;y++) {
    for(var x=start.x;x<=finish.x;x++) {
      furthest=max(furthest,textureLoad(pyramid,vec2<u32>(x,y),mip).r);
    }
  }
  if(lo.z>furthest+0.0003){ counts[i]=0u; }
}
`

export function levels(w,h) {
  const sizes=[]
  do {
    w=Math.max(1,w>>1);h=Math.max(1,h>>1)
    sizes.push([w,h])
  } while(w>1||h>1)
  return sizes
}

function createCompute(device,code,entryPoint) {
  const module=device.createShaderModule({code,label:entryPoint})
  return device.createComputePipeline({layout:'auto',compute:{module,entryPoint}})
}
function bind(device,pipeline,resources) {
  const entries=resources.map((resource,binding)=>({resource,binding}))
  return device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries})
}
function dispatch(encoder,pipeline,bindings,w,h=1) {
  const pass=encoder.beginComputePass()
  pass.setPipeline(pipeline)
  pass.setBindGroup(0,bindings)
  pass.dispatchWorkgroups(w,h)
  pass.end()
}

export function candidates(root) {
  // A shared indirect counter cannot represent different placement transforms.
  // Shared geometry is handled by the instancing path.
  const unique=new Map()
  root.traverse(o=>{
    const g=o.geometry
    if(!o.isMesh||!g.index||!g.hasAttribute('tone'))return
    unique.set(g,unique.has(g)||movingObject(o)||o.isInstancedMesh?null:o)
  })
  return [...unique.values()].filter(Boolean)
}

export function visibility(renderer,root) {
  const {backend}=renderer
  if(!backend.isWebGPUBackend) return null
  const meshes=candidates(root)
  if(!meshes.length) return null
  const dev=backend.device, n=meshes.length
  const size=n*4
  const boxes=new Float32Array(n*8)
  const temp=new T.Vector3()
  const args=meshes.map((mesh,i)=>{
    const g=mesh.geometry
    if(!g.boundingBox) g.computeBoundingBox()
    const box=g.boundingBox.clone().applyMatrix4(mesh.matrixWorld)
    box.getCenter(temp).toArray(boxes,i*8)
    box.getSize(temp).multiplyScalar(.5).addScalar(.012).toArray(boxes,i*8+4)
    return new T.IndirectStorageBufferAttribute(new Uint32Array([g.index.count,1,0,0,0]),1)
  })
  const U=GPUBufferUsage
  const bounds=dev.createBuffer({size:boxes.byteLength,usage:U.STORAGE|U.COPY_DST})
  dev.queue.writeBuffer(bounds,0,boxes)
  const counts=dev.createBuffer({size,usage:U.STORAGE|U.COPY_SRC})
  const parameters=dev.createBuffer({size:80,usage:U.UNIFORM|U.COPY_DST})
  const config=new Float32Array(20)
  const pass=createCompute(dev,cullShader,'visibility')
  const reduce=[true,false].map(depth=>createCompute(dev,reductionShader(depth),'reduce'))
  const matrix=new T.Matrix4(),previous=new T.Matrix4()
  let pyramid, source, chain, group, valid=false, enabled=false
  function rebuild(gpuDepth) {
    pyramid?.destroy()
    source=gpuDepth
    const sizes=levels(gpuDepth.width,gpuDepth.height)
    pyramid=dev.createTexture({size:sizes[0],format:'r32float',mipLevelCount:sizes.length,
      usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING})
    group=bind(dev,pass,[{buffer:parameters},{buffer:bounds},{buffer:counts},pyramid.createView()])
    let prior=source.createView({aspect:'depth-only'})
    chain=sizes.map(([w,h],index)=>{
      const view=pyramid.createView({baseMipLevel:index,mipLevelCount:1})
      const kernel=reduce[+!!index]
      const bindings=bind(dev,kernel,[prior,view])
      prior=view
      return [kernel,bindings,Math.ceil(w/8),Math.ceil(h/8)]
    })
    valid=false
  }
  function toggle(on) {
    if(enabled===on) return
    enabled=on
    valid=false
    meshes.forEach((m,i)=>{
      m.geometry.setIndirect(on?args[i]:null)
      m.frustumCulled=true
      if(on) args[i].needsUpdate=true
    })
  }
  function before(camera,s,projection=camera.projectionMatrix) {
    if(!enabled || !pyramid) return
    matrix.multiplyMatrices(projection,camera.matrixWorldInverse)
    matrix.toArray(config)
    config[16]=+s.computeFrustum
    // Reject occlusion on camera motion. Refusing stale depth is preferable
    // to exposing an empty strip on a fast turn or a camera cut.
    config[17]=+(s.hierarchicalDepth && valid && matrix.equals(previous))
    config[18]=2/source.width
    config[19]=2/source.height
    dev.queue.writeBuffer(parameters,0,config)
    const enc=dev.createCommandEncoder()
    dispatch(enc,pass,group,Math.ceil(n/64))
    for(let i=0;i<n;i++){
      const m=meshes[i]
      // Keep Three's cheap sphere rejection ahead of GPU box tests. r180
      // otherwise submits hundreds of off-camera zero-count draws per view.
      const buffer=backend.get(args[i]).buffer
      if(buffer && m.visible) enc.copyBufferToBuffer(counts,4*i,buffer,4,4)
    }
    dev.queue.submit([enc.finish()])
  }
  function after(camera,depth,s,projection=camera.projectionMatrix) {
    if(!enabled) return
    const gpuDepth=backend.get(depth).texture
    if(!gpuDepth) {valid=false;return}
    if(source!==gpuDepth) rebuild(gpuDepth)
    valid=false
    if(!s.hierarchicalDepth) return
    const enc=dev.createCommandEncoder()
    for(const step of chain) dispatch(enc,...step)
    dev.queue.submit([enc.finish()])
    previous.multiplyMatrices(projection,camera.matrixWorldInverse)
    valid=true
  }
  function dispose() {
    toggle(false)
    bounds.destroy();counts.destroy();parameters.destroy();pyramid?.destroy()
    for(const arg of args) if(backend.get(arg).buffer) renderer._attributes.delete(arg)
  }
  return {toggle,before,after,dispose}
}
