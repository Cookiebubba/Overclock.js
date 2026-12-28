import {BufferGeometry,Float32BufferAttribute,IndirectStorageBufferAttribute,StorageBufferAttribute,Vector2} from "../../node_modules/three/build/three.webgpu.js"
import {Fn,storage,uniform,vertexIndex,wgslFn} from "../../node_modules/three/build/three.tsl.js"
import {BLOCK_TRIANGLE} from './shade-blocks.js'
import {pipelineAhead} from './pipeline-ahead.js'
import {atNextPause} from './three-adapter.js'

// Draw a picture's own pixels and no others.
//
// A card works on pixels in groups of 32: eight blocks of two by two that lie
// next to each other. One triangle over the whole picture hands it the groups
// as they happen to lie. Where thin leaves cover a third of the screen most
// groups have a few of their pixels and all others wait beside them, and what is
// left of the picture is looked at for nothing.
//
// `plan` lists the blocks in which a surface has been drawn at all. A triangle for
// each of them, just large enough for its four pixels, then lets the card fill
// every group with blocks from the list. A pixel's own shader does not change: it
// is still that pixel, at its own place. Where a surface is, the first picture of
// its target says: how far along the view, less than nothing in front of the eye.
// (Its depth does not. What hides it may have been there before, depth-ahead.js.)
//
//   const blocks=litBlocks(renderer,{name:'plants'})
//   material.vertexNode=blocks.corner
//   mesh.geometry=blocks.geometry
//   blocks.plan(target)     // after it has been drawn, before the mesh is
//
// `planLater` does so when the pass that is being drawn is stopped anyway, and
// leaves out what something nearer hides by then. If nobody has stopped it when the
// mesh is drawn, `planNow` in its onBeforeRender lists all there is.

export const listShader=`
struct Draw {vertices: atomic<u32>, instances: u32, first: u32, instance: u32};
@group(0) @binding(0) var surface: texture_depth_2d;
@group(0) @binding(1) var scene: texture_depth_2d;
@group(0) @binding(2) var<storage,read_write> draw: Draw;
@group(0) @binding(3) var<storage,read_write> list: array<u32>;
@group(0) @binding(4) var eye: texture_2d<f32>;

var<workgroup> found: atomic<u32>;
var<workgroup> items: array<u32,64>;
var<workgroup> start: u32;

@compute @workgroup_size(8,8)
fn list_blocks(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) lane: u32) {
  let size=textureDimensions(surface);
  var some=false;
  for(var i=0u;i<4u;i++) {
    let p=id.xy*2u+vec2u(i & 1u,i >> 1u);
    if(any(p>=size)) {continue;}
    // A picture of another kind may keep a depth less exactly.
    let d=textureLoad(surface,p,0);
    if(textureLoad(eye,p,0).x<0.0 && textureLoad(scene,p,0)>=d-2e-7) {some=true;}
  }
  if(some) {items[atomicAdd(&found,1u)]=id.x | (id.y << 16u);}
  workgroupBarrier();
  let n=atomicLoad(&found);
  if(lane==0u && n>0u) {start=atomicAdd(&draw.vertices,3u*n)/3u;}
  workgroupBarrier();
  if(lane<n) {list[start+lane]=items[lane];}
}`

const cornerOf=wgslFn(`
fn litCorner(i: u32, entry: u32, size: vec2f) -> vec4f {
  var corners=array<vec2f,3>(${BLOCK_TRIANGLE.map(c=>`vec2f(${c})`)});
  let middle=vec2f(vec2u(entry & 0xffffu,entry >> 16u)*2u+1u);
  let p=(middle+corners[i%3u])/size;
  return vec4f(p.x*2.0-1.0,1.0-p.y*2.0,0.0,1.0);
}`)

const planning=['list blocks',device=>
  ({layout:'auto',compute:{module:device.createShaderModule({label:'list blocks',code:listShader}),entryPoint:'list_blocks'}})]

export function litBlocks(renderer,{name='surface'}={}){
  const {backend}=renderer,{device}=backend,U=GPUBufferUsage,planner=pipelineAhead(device,...planning)
  const make=(label,size,usage)=>device.createBuffer({label,size,usage:usage|U.COPY_DST|U.COPY_SRC})
  const none=new Uint32Array([0,1,0,0]),args=make(name+' lit blocks',16,U.STORAGE|U.INDIRECT),empty=make(name+' no blocks',16,0)
  device.queue.writeBuffer(empty,0,none)
  device.queue.writeBuffer(args,0,none)
  const indirect=new IndirectStorageBufferAttribute(none.slice(),1)
  backend.get(indirect).buffer=args
  // The vertices exist only as numbers. Three wants to see a position.
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new Float32BufferAttribute(9,3))
  geometry.setIndirect(indirect)
  const size=uniform(new Vector2(1,1)),list=storage(new StorageBufferAttribute(new Uint32Array(1),1),'uint').toReadOnly()
  let width=0,height=0,buffer=null,group=null,bound=[],waiting=null

  function resize(w,h){
    if(w===width&&h===height)return
    width=w;height=h
    size.value.set(w,h)
    buffer?.destroy()
    buffer=make(name+' lit list',4*Math.ceil(w/2)*Math.ceil(h/2),U.STORAGE)
    const data=new StorageBufferAttribute(new Uint32Array(1),1)
    backend.get(data).buffer=buffer
    list.value=data
    group=null
  }
  function record(encoder,{width:w,height:h,texture:eye,depthTexture},scene=depthTexture){
    const seen=[depthTexture,scene,eye].map(t=>backend.get(t).texture)
    resize(w,h)
    if(!group||seen.some((t,k)=>t!==bound[k])){
      bound=seen
      const [depths,scenes,eyes]=seen.map(t=>t.createView())
      group=device.createBindGroup({label:name+' lit blocks',layout:planner.pipeline.getBindGroupLayout(0),entries:
        [depths,scenes,{buffer:args},{buffer},eyes].map((resource,binding)=>({binding,resource}))})
    }
    encoder.copyBufferToBuffer(empty,0,args,0,16)
    const pass=encoder.beginComputePass({label:name+' lit blocks'})
    pass.setPipeline(planner.pipeline)
    pass.setBindGroup(0,group)
    pass.dispatchWorkgroups(Math.ceil(w/16),Math.ceil(h/16))
    pass.end()
  }
  // It goes to the card at once, so before whatever is still being recorded.
  function plan(target){
    waiting=null
    const encoder=device.createCommandEncoder({label:name+' lit blocks'})
    record(encoder,target)
    device.queue.submit([encoder.finish()])
  }
  function planLater(target){
    waiting=target
    atNextPause(renderer,args,(encoder,context)=>{
      if(!waiting)return
      waiting=null
      record(encoder,target,context.depthTexture)
    })
  }
  const planNow=()=>{if(waiting)plan(waiting)}
  // Diagnostic: how many blocks there are, once the card is done.
  async function count(){
    const read=device.createBuffer({size:16,usage:U.COPY_DST|U.MAP_READ}),encoder=device.createCommandEncoder()
    encoder.copyBufferToBuffer(args,0,read,0,16)
    device.queue.submit([encoder.finish()])
    try{
      await read.mapAsync(GPUMapMode.READ)
      return new Uint32Array(read.getMappedRange())[0]/3
    }finally{read.destroy()}
  }
  return {geometry,plan,planLater,planNow,resize,count,corner:Fn(()=>cornerOf({i:vertexIndex,entry:list.element(vertexIndex.div(3)),size}))(),
    get bytes(){return buffer?.size??0},
    dispose(){
      geometry.setIndirect(null);geometry.dispose()
      for(const b of [args,empty,buffer])b?.destroy()
    }}
}
