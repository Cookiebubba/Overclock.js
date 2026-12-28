import {BufferGeometry,DepthTexture,Float32BufferAttribute,FloatType,IndirectStorageBufferAttribute,Mesh,NearestFilter,
  RedFormat,RenderTarget,RGIntegerFormat,StorageBufferAttribute,UnsignedIntType,Vector2} from "../../node_modules/three/build/three.webgpu.js"
import {Fn,cameraWorldMatrix,mrt,positionView,screenCoordinate,storage,textureLoad,uniform,
  varyingProperty,vec4,vertexIndex,wgslFn} from "../../node_modules/three/build/three.tsl.js"
import {pausePass} from './three-adapter.js'
import {hasStandardMotion} from './history.js'
import {pipelineAhead} from './pipeline-ahead.js'
import {pixelLens} from './pixel-ray.js'

// Shade every visible pixel of a surface once.
//
// A card shades in blocks of two by two pixels, separately for every triangle
// that touches the block. Where the triangles are a few pixels in size each
// pixel is shaded two or three times, and all but one result is thrown away.
//
// A surface whose material can be worked out from a few numbers a pixel need
// not pay for that. Draw it into a thin picture first: its depth, the plane of
// its triangle, the number of its record (a patch, a leaf) and one weight.
// When the depth of everything else is known too, `plan` finds the pixels of it
// that are still in front. In each block it puts those together that lie on one
// continuous surface, and lists one entry for each such group. A mesh for each
// kind of material then draws the listed blocks, one tiny triangle each, which
// covers the four pixels of its block and no other.
//
// Within a group each pixel has its own point. The pixels of a block that belong
// to something else continue the plane of the first pixel of the group and are
// thrown away afterwards. So differences between neighbours (texture detail,
// the slope for a shadow) are as good as on the triangle itself.
//
//   const blocks=shadeBlocks(renderer,{kinds:2})
//   draw the surface into blocks.target with the layout blocks.layout(record,weight)
//   material.vertexNode=blocks.corner(kind), .maskNode=blocks.owns, and
//   everything it needs from blocks.view, .world, .plane, .record, .weight
//   scene.add(blocks.mesh(kind,material))
//   blocks.plan(camera,[first record of the second kind, of the third])
//   from the first mesh's onBeforeRender

// Around the middle of a block, in pixels with y down. It holds the four
// centres half a pixel away and stays a fifth of a pixel clear of all others.
export const BLOCK_TRIANGLE=[[-1.57,1],[1.57,1],[0,-1.75]]
export const MOST_KINDS=3

const common=`
fn unitAxis(p: vec2f) -> vec3f {
  let z=1.0-abs(p.x)-abs(p.y);
  let xy=select(p,(vec2f(1)-abs(p.yx))*select(vec2f(-1),vec2f(1),p>=vec2f(0)),z<0.0);
  return normalize(vec3f(xy,z));
}`

// The plane of the triangle, in eye space, as a direction on an octahedron.
const packSurface=wgslFn(`
fn packSurface(dx: vec3f, dy: vec3f, record: u32, weight: f32) -> vec2u {
  let n=cross(dx,dy);
  let sum=abs(n.x)+abs(n.y)+abs(n.z);
  // A triangle too small for a plane of its own faces the eye.
  let u=select(vec3f(0,0,1),n/max(sum,1e-30),sum>0.0);
  let folded=(vec2f(1)-abs(u.yx))*select(vec2f(-1),vec2f(1),u.xy>=vec2f(0));
  return vec2u(pack2x16snorm(select(u.xy,folded,u.z<0.0)),(record & 0xffffu) | (u32(round(saturate(weight)*65535.0)) << 16u));
}`)

const surfacePlane=wgslFn(`
fn surfacePlane(packed: vec2u) -> vec3f {
  let p=unpack2x16snorm(packed.x);
  let z=1.0-abs(p.x)-abs(p.y);
  let folded=(vec2f(1)-abs(p.yx))*select(vec2f(-1),vec2f(1),p>=vec2f(0));
  return normalize(vec3f(select(p,folded,z<0.0),z));
}`)

const cornerOf=wgslFn(`
fn blockCorner(i: u32, entry: u32, size: vec2f) -> vec4f {
  var corners=array<vec2f,3>(${BLOCK_TRIANGLE.map(c=>`vec2f(${c})`)});
  let middle=vec2f(vec2u(entry & 0xfffu,(entry >> 12u) & 0xfffu)*2u+1u);
  let p=(middle+corners[i%3u])/size;
  return vec4f(p.x*2.0-1.0,1.0-p.y*2.0,0.0,1.0);
}`)

// Whether this pixel belongs to the entry, and the pixel it takes its surface from.
const ownsPixel=wgslFn(`
fn ownsPixel(at: vec2f, entry: u32) -> bool {
  let p=vec2u(at) & vec2u(1u);
  return ((entry >> (26u+p.x+2u*p.y)) & 1u)==1u;
}`)
const sourcePixel=wgslFn(`
fn sourcePixel(at: vec2f, entry: u32, own: bool) -> vec2i {
  let p=vec2u(at);
  let lead=(entry >> 24u) & 3u;
  return vec2i(select((p & ~vec2u(1u))+vec2u(lead & 1u,lead >> 1u),p,own));
}`)

const surfacePoint=wgslFn(`
fn surfacePoint(at: vec2f, source: vec2i, own: bool, z: f32, plane: vec3f, lens: vec4f) -> vec3f {
  let ray=vec3f(at*lens.xy+lens.zw,1);
  if(own){return ray*z;}
  let lead=vec3f((vec2f(source)+.5)*lens.xy+lens.zw,1);
  let d=dot(plane,ray);
  // Seen almost along the plane the next pixel can miss it altogether.
  return ray*(z*clamp(dot(plane,lead)/select(d,1e-9,abs(d)<1e-9),.5,2.0));
}`)

export const planShader=`
struct Frame {unproject: mat4x4f, size: vec2u, second: u32, third: u32, room: u32};
struct Draw {vertices: atomic<u32>, instances: u32, first: u32, instance: u32};
struct Draws {kinds: array<Draw,3>, extra: atomic<u32>};
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var surface: texture_depth_2d;
@group(0) @binding(2) var scene: texture_depth_2d;
@group(0) @binding(3) var eye: texture_2d<f32>;
@group(0) @binding(4) var axes: texture_2d<u32>;
@group(0) @binding(5) var<storage,read_write> draws: Draws;
@group(0) @binding(6) var<storage,read_write> listA: array<u32>;
@group(0) @binding(7) var<storage,read_write> listB: array<u32>;
@group(0) @binding(8) var<storage,read_write> listC: array<u32>;

var<workgroup> found: array<atomic<u32>,3>;
var<workgroup> items: array<array<u32,256>,3>;
var<workgroup> start: array<u32,3>;
var<workgroup> wanted: atomic<u32>;
var<workgroup> crowded: bool;
${common}
fn rayAt(p: vec2u) -> vec3f {
  let r=frame.unproject*vec4f((vec2f(p)+.5)/vec2f(frame.size)*vec2f(2,-2)+vec2f(-1,1),1,1);
  return r.xyz/r.z;
}
fn kindOf(record: u32) -> u32 {
  return select(0u,1u,record>=frame.second)+select(0u,1u,record>=frame.third);
}
// How far along the ray of b the plane through a lies.
fn meet(n: vec3f, a: vec3f, b: vec3f, z: f32) -> f32 {
  let d=dot(n,b);
  return z*dot(n,a)/select(d,1e-9,abs(d)<1e-9);
}
fn put(kind: u32, at: u32, value: u32) {
  switch kind {
    case 0u: {listA[at]=value;}
    case 1u: {listB[at]=value;}
    default: {listC[at]=value;}
  }
}

@compute @workgroup_size(8,8)
fn plan_blocks(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) lane: u32) {
  let block=id.xy;
  var seen=0u;
  for(var i=0u;i<4u;i++) {
    let p=block*2u+vec2u(i & 1u,i >> 1u);
    if(any(p>=frame.size)) {continue;}
    let d=textureLoad(surface,p,0);
    if(d<1.0 && textureLoad(scene,p,0)>=d) {seen|=1u << i;}
  }
  var entries: array<u32,4>;
  var kinds: array<u32,4>;
  var count=0u;
  if(seen!=0u) {
    var z: array<f32,4>;
    var n: array<vec3f,4>;
    var ray: array<vec3f,4>;
    var kind: array<u32,4>;
    for(var i=0u;i<4u;i++) {
      if((seen & (1u << i))==0u) {continue;}
      let p=block*2u+vec2u(i & 1u,i >> 1u);
      let a=textureLoad(axes,p,0).xy;
      z[i]=textureLoad(eye,p,0).x;
      n[i]=unitAxis(unpack2x16snorm(a.x));
      ray[i]=rayAt(p);
      kind[i]=kindOf(a.y & 0xffffu);
    }
    var left=seen;
    for(var i=0u;i<4u;i++) {
      if((left & (1u << i))==0u) {continue;}
      var members=1u << i;
      for(var j=i+1u;j<4u;j++) {
        if((left & (1u << j))==0u || kind[j]!=kind[i]) {continue;}
        // Both planes have to explain the distance between the two points,
        // up to twice over and a pixel or two for the bend between them.
        let step=min(abs(meet(n[i],ray[i],ray[j],z[i])-z[i]),abs(meet(n[j],ray[j],ray[i],z[j])-z[j]));
        let pixel=length(ray[j]-ray[i])*min(abs(z[i]),abs(z[j]));
        if(abs(z[j]-z[i])<=2.0*step+2.0*pixel) {members|=1u << j;}
      }
      left&=~members;
      entries[count]=block.x | (block.y << 12u) | (i << 24u) | (members << 26u);
      kinds[count]=kind[i];
      count++;
    }
    if(count>1u) {atomicAdd(&wanted,count-1u);}
  }
  // Every block has room for one entry in each list. More than that comes out
  // of a shared supply. Should it ever run out, a block is shaded as a whole.
  workgroupBarrier();
  if(lane==0u) {
    let more=atomicLoad(&wanted);
    crowded=more>0u && atomicAdd(&draws.extra,more)+more>frame.room;
  }
  workgroupBarrier();
  if(crowded && count>1u) {
    count=1u;
    entries[0]=(entries[0] & 0x3ffffffu) | (seen << 26u);
  }
  for(var i=0u;i<count;i++) {
    let k=kinds[i];
    items[k][atomicAdd(&found[k],1u)]=entries[i];
  }
  workgroupBarrier();
  if(lane==0u) {
    for(var k=0u;k<3u;k++) {
      let n=atomicLoad(&found[k]);
      if(n>0u) {start[k]=atomicAdd(&draws.kinds[k].vertices,3u*n)/3u;}
    }
  }
  workgroupBarrier();
  for(var k=0u;k<3u;k++) {
    let n=atomicLoad(&found[k]);
    for(var i=lane;i<n;i+=64u) {put(k,start[k]+i,items[k][i]);}
  }
}`

// Why the pass being drawn cannot be shaded this way, or null.
export function blockFallback(renderer){
  const target=renderer.getRenderTarget(),output=renderer.getMRT(),{backend}=renderer
  if(!backend.isWebGPUBackend)return 'Expected WebGPU'
  if(renderer.sortObjects===false)return 'Expected opaque depth order'
  if(renderer.reversedDepthBuffer||renderer.logarithmicDepthBuffer)return 'Alternate depth projection'
  if(!target?.isRenderTarget||!target.depthTexture||target.samples||target.isCubeRenderTarget||
      renderer.getActiveMipmapLevel?.())return 'Expected a single-sampled depth target'
  if(Math.max(target.width,target.height)>8192)return 'Too large a picture'
  if(!hasStandardMotion(output)||!output.has('output'))return 'Expected colour and motion'
  const {viewport:v,width,height}=target
  if(v&&(v.x||v.y||v.z!==width||v.w!==height)||target.scissorTest)return 'Expected a full viewport'
  return null
}

const planning=['plan blocks',device=>
  ({layout:'auto',compute:{module:device.createShaderModule({label:'plan blocks',code:planShader}),entryPoint:'plan_blocks'}})]

export function shadeBlocks(renderer,{kinds=1,name='surface'}={}){
  if(!Number.isInteger(kinds)||kinds<1||kinds>MOST_KINDS)throw RangeError('Use one to three kinds of material')
  const {backend}=renderer,{device}=backend,U=GPUBufferUsage,planner=pipelineAhead(device,...planning)
  const target=new RenderTarget(1,1,{count:2,magFilter:NearestFilter,minFilter:NearestFilter,depthTexture:new DepthTexture(1,1)})
  target.texture.name='eye'
  target.texture.type=FloatType
  target.texture.format=RedFormat
  target.textures[1].name='axes'
  target.textures[1].type=UnsignedIntType
  target.textures[1].format=RGIntegerFormat
  const size=uniform(new Vector2(1,1)),entry=varyingProperty('uint','blockEntry')
  const at=screenCoordinate.xy,[eye,axes]=target.textures
  const owns=ownsPixel({at,entry}),source=sourcePixel({at,entry,own:owns})
  const packed=textureLoad(axes,source).xy,plane=surfacePlane({packed})
  const view=surfacePoint({at,source,own:owns,z:textureLoad(eye,source).x,plane,lens:pixelLens})

  const make=(label,size,usage)=>device.createBuffer({label,size,usage:usage|U.COPY_DST})
  const frame=make(name+' frame',96,U.UNIFORM),settings=new ArrayBuffer(96),matrix=new Float32Array(settings,0,16),numbers=new Uint32Array(settings,64,5)
  const start=new Uint32Array(16)
  for(let k=0;k<MOST_KINDS;k++)start[4*k+1]=1
  const args=make(name+' draws',64,U.STORAGE|U.INDIRECT|U.COPY_SRC),empty=make(name+' no draws',64,U.COPY_SRC)
  device.queue.writeBuffer(empty,0,start)
  device.queue.writeBuffer(args,0,start)
  const indirect=new IndirectStorageBufferAttribute(start.slice(),1)
  backend.get(indirect).buffer=args
  const lists=Array.from({length:MOST_KINDS},()=>({buffer:null}))
  for(const list of lists.slice(0,kinds))list.node=storage(new StorageBufferAttribute(new Uint32Array(1),1),'uint').toReadOnly()
  const geometries=[]
  let width=0,height=0,room=0,group=null,bound=null

  function resize(w,h){
    target.setSize(w,h)
    if(w===width&&h===height)return
    width=w;height=h
    size.value.set(w,h)
    const blocks=Math.ceil(w/2)*Math.ceil(h/2)
    room=Math.ceil(blocks/4)
    for(const [k,list] of lists.entries()){
      list.buffer?.destroy()
      list.buffer=make(name+' blocks '+k,k<kinds?4*(blocks+room):16,U.STORAGE|U.COPY_SRC)
      if(!list.node)continue
      const data=new StorageBufferAttribute(new Uint32Array(1),1)
      backend.get(data).buffer=list.buffer
      list.node.value=data
    }
    group=null
  }

  // Record it between what has been drawn and what follows. between: draws
  // that need the list before the pass goes on.
  function plan(camera,firsts=[],between=null){
    pausePass(renderer,(encoder,context)=>{
      const scene=backend.get(context.depthTexture).texture,own=backend.get(target.depthTexture).texture
      if(!group||bound!==scene){
        bound=scene
        group=device.createBindGroup({label:name+' plan',layout:planner.pipeline.getBindGroupLayout(0),entries:[
          {buffer:frame},own.createView(),scene.createView(),...target.textures.map(t=>backend.get(t).texture.createView()),
          {buffer:args},...lists.map(l=>({buffer:l.buffer}))].map((resource,binding)=>({binding,resource}))})
      }
      matrix.set(camera.projectionMatrixInverse.elements)
      numbers.set([width,height,firsts[0]??0xffffffff,firsts[1]??0xffffffff,room])
      device.queue.writeBuffer(frame,0,settings)
      encoder.copyBufferToBuffer(empty,0,args,0,64)
      const pass=encoder.beginComputePass({label:name+' plan'})
      pass.setPipeline(planner.pipeline)
      pass.setBindGroup(0,group)
      pass.dispatchWorkgroups(Math.ceil(width/16),Math.ceil(height/16))
      pass.end()
    },between)
  }

  // The vertices exist only as numbers. Three wants to see a position.
  function mesh(kind,material){
    const geometry=new BufferGeometry()
    geometry.setAttribute('position',new Float32BufferAttribute(9,3))
    geometry.setIndirect(indirect,16*kind)
    geometries.push(geometry)
    const m=new Mesh(geometry,material)
    m.name=name+' light'
    m.frustumCulled=false
    m.userData={noField:true,noDag:true,noMerge:true}
    m.raycast=()=>{}
    return m
  }

  // Diagnostic: how many blocks each kind has, once the card is done.
  async function audit(){
    const read=device.createBuffer({size:64,usage:U.COPY_DST|U.MAP_READ}),encoder=device.createCommandEncoder()
    encoder.copyBufferToBuffer(args,0,read,0,64)
    device.queue.submit([encoder.finish()])
    try{
      await read.mapAsync(GPUMapMode.READ)
      const n=new Uint32Array(read.getMappedRange())
      return {blocks:Array.from({length:kinds},(_,k)=>n[4*k]/3),extra:n[12],room}
    }finally{read.destroy()}
  }

  return {target,resize,plan,mesh,audit,owns,source,view,plane,
    record:packed.y.bitAnd(0xffff),weight:packed.y.shiftRight(16).toFloat().div(65535),
    world:cameraWorldMatrix.mul(vec4(view,1)).xyz,worldPlane:cameraWorldMatrix.mul(vec4(plane,0)).xyz,
    corner:kind=>Fn(()=>{
      entry.assign(lists[kind].node.element(vertexIndex.div(3)))
      return cornerOf({i:vertexIndex,entry,size})
    })(),
    layout:(record,weight)=>mrt({eye:positionView.z,axes:packSurface({dx:positionView.dFdx(),dy:positionView.dFdy(),record,weight})}),
    get bytes(){return width*height*16+lists.reduce((n,l)=>n+(l.buffer?.size??0),0)},
    dispose(){
      target.dispose()
      for(const g of geometries){g.setIndirect(null);g.dispose()}
      for(const b of [frame,args,empty,...lists.map(l=>l.buffer)])b?.destroy()
    }}
}
