import {pipelineAhead,pipelineNow} from './pipeline-ahead.js'

export const TILES=32,MARKS=16,MARK_BYTES=TILES*4
// The room a buffer needs that has the marks behind something of its own.
export const MARKED_SIZE=(MARKS+TILES)*4
export const clearMarks=(encoder,buffer,at=0)=>encoder.clearBuffer(buffer,at+MARKS*4,MARK_BYTES)

// planes: the sides of the map as Three's Frustum has them (right, left,
// bottom, top; positive inside). words: an array of atomic<u32>, first: the
// one from which they are counted. The spheres are in the space of the planes.
// A little more than a texel is added, for where the card rounds a corner to.
// together: for steps that keep a great many. All of them ask for the same few
// words, and on the card each has to wait for the one before: 360,000 shoots of
// grass took 1.4 to 4.4 ms for it, and their choice .1. With this the lanes of a
// workgroup, at least TILES, mark in memory of their own. Behind a barrier every
// lane calls tell(its number in the workgroup), and each word is asked for once.
export const markCode=(planes,words,{first='0u',together=false}={})=>/* wgsl */`${together?`
var<workgroup> touched: array<atomic<u32>, ${TILES}>;
fn tell(lane: u32) {
  if (lane >= ${TILES}u) { return; }
  let row = atomicLoad(&touched[lane]);
  let word = ${first} + ${MARKS}u + lane;
  if (row != 0u) { if ((atomicLoad(&${words}[word]) & row) != row) { atomicOr(&${words}[word], row); } }
}`:''}
fn touch(centre: vec3f, radius: f32) {
  let at = vec4f(centre, 1.0);
  let corner = vec2f(dot(${planes}[1], at), dot(${planes}[3], at));
  let across = corner + vec2f(dot(${planes}[0], at), dot(${planes}[2], at));
  let middle = corner / across * ${TILES}.0;
  let reach = radius / across * ${TILES}.0 + 0.04;
  let low = max(vec2i(floor(middle - reach)), vec2i(0));
  let high = min(vec2i(floor(middle + reach)), vec2i(${TILES-1}));
  if (any(low > high)) { return; }
  let row = (0xffffffffu << u32(low.x)) & (0xffffffffu >> u32(${TILES-1} - high.x));
  for (var y = low.y; y <= high.y; y++) {${together?`
    atomicOr(&touched[y], row);`:`
    let word = ${first} + ${MARKS}u + u32(y);
    // Most tiles are marked long before the last caster reaches them.
    if ((atomicLoad(&${words}[word]) & row) != row) { atomicOr(&${words}[word], row); }`}
  }
}
`

// Puts the marked tiles of a map back from its copy. SOURCES: from so many
// buffers at the most.
const SOURCES=16
const puttingBack=format=>['Put back sun map tiles, '+format,device=>{
  const module=device.createShaderModule({label:'Marked sun map tiles',code:/* wgsl */`
@group(0) @binding(0) var depth: texture_depth_2d;
@group(0) @binding(1) var<storage, read> marks: array<u32, ${SOURCES*TILES}>;
@vertex fn tile(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let at = vec2u((i / 6u) % ${TILES}u, i / ${6*TILES}u);
  var row = 0u;
  for (var k = at.y; k < ${SOURCES*TILES}u; k += ${TILES}u) { row |= marks[k]; }
  // A tile that nobody touched has no size.
  if (((row >> at.x) & 1u) == 0u) { return vec4f(0.0, 0.0, 0.0, 1.0); }
  let corner = vec2u(0x2au >> (i % 6u), 0x34u >> (i % 6u)) & vec2u(1u);
  let p = vec2f(at + corner) / ${TILES}.0;
  return vec4f(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0);
}
@fragment fn keep(@builtin(position) p: vec4f) -> @builtin(frag_depth) f32 {
  return textureLoad(depth, vec2i(p.xy), 0);
}`})
  return {layout:'auto',vertex:{module,entryPoint:'tile'},fragment:{module,entryPoint:'keep',targets:[]},
    depthStencil:{format,depthWriteEnabled:true,depthCompare:'always'}}
},'Render']
export const marksAhead=(device,format)=>pipelineAhead(device,...puttingBack(format))
export function shadowMarks(device,{live,saved,size:[width,height]}){
  const pipeline=pipelineNow(device,...puttingBack(live[1].format))
  const marks=device.createBuffer({label:'Marked sun map tiles',size:SOURCES*MARK_BYTES,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC})
  const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
    {binding:0,resource:saved[1].createView()},{binding:1,resource:{buffer:marks}}]})
  return {marks,
    // Takes over what has been marked since the last time. False if these
    // are too many.
    take(places){
      if(places.size>SOURCES)return false
      const encoder=device.createCommandEncoder({label:'Sun map marks'})
      encoder.clearBuffer(marks)
      let k=0
      for(const {buffer,at} of places)encoder.copyBufferToBuffer(buffer,at+MARKS*4,marks,MARK_BYTES*k++,MARK_BYTES)
      device.queue.submit([encoder.finish()])
      return true
    },
    putBack(){
      const encoder=device.createCommandEncoder({label:'Sun map tiles'}),pass=encoder.beginRenderPass({label:'Put back sun map tiles',colorAttachments:[],
        depthStencilAttachment:{view:live[1].createView(),depthLoadOp:'load',depthStoreOp:'store'}})
      pass.setPipeline(pipeline)
      pass.setBindGroup(0,group)
      pass.draw(TILES*TILES*6)
      pass.end()
      device.queue.submit([encoder.finish()])
    },
    dispose(){marks.destroy()}}
}
