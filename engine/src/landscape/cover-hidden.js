import {Matrix4,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {windCode} from '../render/wind.js'
import {askCode,depthPyramid,hiddenCode,pyramidPipeline} from '../render/depth-pyramid.js'
export {plainPerspective} from '../render/depth-pyramid.js'
import {coverSlots,putCode,resetCover,VIEW_BYTES} from './cover-commands.js'
import {coverView,outlineCode,VIEW_FLOATS} from './cover-outline.js'
import {selectionWidth,visibility} from './cover-views.js'

// Deep grass hides most of itself. Draw what would have been seen a frame
// ago, make a pyramid of that depth, and of all the rest draw only what the
// pyramid does not hide. Whatever is left out lies behind something nearer
// on every pixel it could touch, so the picture is the same. The guess from
// the frame before decides how much is drawn in vain, never what is seen.
//
// Two dispatches for each batch: `choose` takes the place of `retain` and
// makes the list that is drawn first and the questions that are left.
// `resolve` answers them once that list has been drawn.

// Set `on` to false to draw every shoot again, to compare the two.
export const hiding={on:true}

// Words of a question: the shoot and its list, texels of the pyramid, depth.
const QUESTION=3

const choice=hiddenCode+outlineCode+`
struct CvEyes { now: CvView, before: CvView }
@group(0) @binding(5) var<uniform> eyes: CvEyes;
@group(0) @binding(6) var<uniform> shape: vec4u;
@group(0) @binding(7) var<uniform> pyramid: DepthPyramid;
@group(0) @binding(8) var picture: texture_depth_2d;
@group(0) @binding(9) var<storage,read> farthest: array<f32>;
@group(0) @binding(10) var<storage,read_write> questions: array<u32>;
@group(0) @binding(11) var<storage,read_write> work: array<atomic<u32>,4>;

struct CvChoice { drawn: bool, ask: bool, texels: u32, nearest: f32 }
// Drawn at once, asked about later, or neither if no sample can hit it.
fn cvChoose(s: CvShoot) -> CvChoice {
  let seen = CvChoice(true,false,0u,0.0);
  let o = cvOutline(s,shape,eyes.now);
  // A part of it is behind the eye.
  if (!(o.least > 0.0)) { return seen; }
  // A sample lies in the middle of a pixel. The margin of 1/50 holds the
  // grid of the rasteriser and what the vertex stage rounds differently.
  let size = eyes.now.depth.zw;
  let lo = ceil(max(o.lo,vec2f(0.0))-0.52);
  let hi = floor(min(o.hi,size)-0.48);
  if (any(hi < lo)) { return CvChoice(false,false,0u,0.0); }
  let a = max(lo,vec2f(0.0));
  let b = min(hi,size-1.0);
  let texels = pyramidTexels(vec2u(a),vec2u(b));
  // Too large for the pyramid, or there is none yet.
  if (texels == PYRAMID_NONE || eyes.before.away.w == 0.0) { return seen; }
  // Would it have been hidden a frame ago? Put the outline where the root
  // was in that picture.
  let p = s.base.xyz-eyes.now.eye.xyz;
  let q = s.base.xyz-eyes.before.eye.xyz;
  let near = dot(eyes.now.away.xyz,p);
  let old = dot(eyes.before.away.xyz,q);
  let least = o.least+old-near;
  if (!(old > 0.0 && least > 0.0)) { return seen; }
  let shift = round(vec2f(dot(eyes.before.across.xyz,q),dot(eyes.before.down.xyz,q))/old-
    vec2f(dot(eyes.now.across.xyz,p),dot(eyes.now.down.xyz,p))/near);
  let c = a+shift;
  let d = b+shift;
  if (any(c < vec2f(0.0)) || any(d >= size) ||
      !hiddenBehind(pyramidTexels(vec2u(c),vec2u(d)),cvDepth(eyes.before,least))) { return seen; }
  // Two of the finest steps of depth for what is rounded.
  return CvChoice(false,true,texels,cvDepth(eyes.now,o.least)-0.00000012);
}
`

// One place in the questions for each lane that has one. Their number is
// the last word of the work.
const holdAlone=`
fn cvHold(yes: bool) -> u32 {
  if (!yes) { return 0u; }
  return atomicAdd(&work[3],1u);
}
`
const holdTogether=`
fn cvHold(yes: bool) -> u32 {
  let count = subgroupAdd(u32(yes));
  let offset = subgroupExclusiveAdd(u32(yes));
  var first = 0u;
  if (subgroupElect() && count > 0u) { first = atomicAdd(&work[3],count); }
  return subgroupBroadcastFirst(first)+offset;
}
`

// bundle: as for selectCode.
export function chooseCode(subgroups,bundle=1){
  return coverSlots(subgroups,bundle)+windCode+visibility+choice+(subgroups?holdTogether:holdAlone)+`
@compute @workgroup_size(${selectionWidth})
fn choose(@builtin(global_invocation_id) id: vec3u, @builtin(workgroup_id) group: vec3u) {
  let lists = arrayLength(&source)/5u;
  let start = group.x*${selectionWidth}u;
  if (start >= source[1] && (lists == 1u || start-source[1] >= source[6])) { return; }
  let entry = cvVisible(id.x,lists);
  let slot = entry.x;
  let list = entry.y;
  var answer = CvChoice(false,false,0u,0.0);
  if (list < lists) { answer = cvChoose(shoots[slot]); }
  let held = cvHold(answer.ask);
  if (answer.ask) {
    questions[${QUESTION}u*held] = slot | (list << 31u);
    questions[${QUESTION}u*held+1u] = answer.texels;
    questions[${QUESTION}u*held+2u] = bitcast<u32>(answer.nearest);
    // One group for every ${selectionWidth} questions.
    if (held%${selectionWidth}u == 0u) { atomicMax(&work[0],held/${selectionWidth}u+1u); }
  }
  let at = cvReserve(select(2u,list,answer.drawn));
  if (answer.drawn) { ${putCode} }
}
`
}

// drawn: a compute shader has drawn a part of what hides (cover-raster.js).
export function resolveCode(subgroups,bundle=1,drawn=false){
  return coverSlots(subgroups,bundle)+askCode(drawn?7:null)+`
@group(0) @binding(0) var<uniform> pyramid: DepthPyramid;
@group(0) @binding(1) var picture: texture_depth_2d;
@group(0) @binding(2) var<storage,read> farthest: array<f32>;
@group(0) @binding(3) var<storage,read> questions: array<u32>;
@group(0) @binding(4) var<storage,read> work: array<u32,4>;
@group(0) @binding(5) var<storage,read_write> ids: array<u32>;
@group(0) @binding(6) var<storage,read_write> draw: array<atomic<u32>>;
@compute @workgroup_size(${selectionWidth})
fn resolve(@builtin(global_invocation_id) id: vec3u) {
  var list = 2u;
  var slot = 0u;
  if (id.x < work[3]) {
    let i = ${QUESTION}u*id.x;
    if (!hiddenBehind(questions[i+1u],bitcast<f32>(questions[i+2u]))) {
      list = questions[i] >> 31u;
      slot = questions[i] & 0x7fffffffu;
    }
  }
  let at = cvReserve(list);
  if (list < 2u) { ${putCode} }
}
`
}

const programs=new WeakMap()
export function hiddenPipelines(device,bundle=1,drawn=false){
  const known=programs.get(device)??new Map(),key=bundle+(drawn?' drawn':'')
  programs.set(device,known)
  let made=known.get(key)
  if(!made){
    const grouped=!!device.features?.has('subgroups')
    const build=(label,code,entryPoint)=>device.createComputePipelineAsync({label,layout:'auto',
      compute:{module:device.createShaderModule({label,code}),entryPoint}})
    made=Promise.all([build('Choose shoots',chooseCode(grouped,bundle),'choose'),
      build('Resolve shoots',resolveCode(grouped,bundle,drawn),'resolve'),pyramidPipeline(device,drawn)])
      .then(([choose,resolve,pyramid])=>({choose,resolve,pyramid,drawn}))
    known.set(key,made)
    made.catch(()=>known.delete(key))
  }
  return made
}

// What one eye keeps for all of this. planes: the frustum that `visibility`
// reads. make(label,size,usage) as in cover-draw.js.
export function hiddenShoots(device,pipelines,make,planes){
  const U=GPUBufferUsage,data=new Float32Array(2*VIEW_FLOATS),shown=new Float32Array(VIEW_FLOATS)
  const eyes=make('Cover eyes',data.byteLength,U.UNIFORM),pyramid=depthPyramid(device,pipelines.pyramid)
  const eye=new Vector3(),inverse=new Matrix4(),clip=new Matrix4(),next=new Matrix4()
  // Stands for what a compute shader has drawn while it draws nothing.
  const nothing=pipelines.drawn?make('Nothing drawn',8,U.STORAGE):null
  const lists=new Map(),asked=new Set()
  let bytes=eyes.size+(nothing?.size??0),depth=null,view=null,width=0,height=0
  const buffer=b=>({buffer:b})
  // The buffer and the picture of the pyramid change with its size, and so
  // does what a compute shader has drawn.
  function bound(list,pipeline,entries,drawn=null){
    const seen=list.groups.get(pipeline)
    if(seen?.picture===pyramid.picture&&seen.farthest===pyramid.buffer&&seen.drawn===drawn)return seen.group
    const all=drawn?[...entries,buffer(drawn)]:entries
    const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:all.map((resource,binding)=>({binding,resource}))})
    list.groups.set(pipeline,{picture:pyramid.picture,farthest:pyramid.buffer,drawn,group})
    return group
  }
  function drop(list){
    for(const b of [list.ids,list.questions])if(b){bytes-=b.size;b.destroy()}
  }
  function project(camera,world){
    return next.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(world)
  }
  return {
    get bytes(){return bytes+pyramid.bytes},
    // The lists of this view are there already.
    current:(camera,world,w,h)=>w===width&&h===height&&project(camera,world).equals(clip),
    // The view about to be drawn, beside the one that the pyramid shows.
    see(camera,world,w,h){
      width=w;height=h
      pyramid.resize(w,h)
      clip.copy(project(camera,world))
      eye.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inverse.copy(world).invert())
      coverView(camera,clip,eye,w,h,data)
      if(pyramid.valid)data.set(shown,VIEW_FLOATS)
      else data.fill(0,VIEW_FLOATS)
      device.queue.writeBuffer(eyes,0,data)
      asked.clear()
    },
    // draw: the list that is drawn first, by cover-views.js. source: its
    // batch. Give it the second list and room for its questions.
    ask(encoder,draw,source){
      let list=lists.get(draw)
      if(!list){
        list={args:make('Late cover draw',VIEW_BYTES,U.STORAGE|U.INDIRECT|U.COPY_SRC),
          work:make('Hidden shoots left',16,U.STORAGE|U.INDIRECT),form:make('Cover shape',16,U.UNIFORM),
          first:null,groups:new Map()}
        device.queue.writeBuffer(list.form,0,source.shape)
        device.queue.writeBuffer(list.work,0,Uint32Array.of(0,1,1,0))
        for(const b of [list.args,list.work,list.form])bytes+=b.size
        lists.set(draw,list)
      }
      if(list.first!==draw.ids){
        drop(list)
        list.first=draw.ids
        list.ids=make('Late shoots',draw.ids.size,U.STORAGE)
        list.questions=make('Hidden shoots',source.shoots.size/source.record*QUESTION*4,U.STORAGE)
        bytes+=list.ids.size+list.questions.size
        list.groups.clear()
        if(draw.late)draw.late.reindex(list.ids)
        else draw.late=draw.again(list.args,list.ids)
      }
      encoder.clearBuffer(list.work,0,4)
      encoder.clearBuffer(list.work,12,4)
      asked.add(list)
    },
    choose(pass,draw,source){
      const list=lists.get(draw)
      pass.setBindGroup(0,bound(list,pipelines.choose,[planes,source.shoots,source.args,draw.ids,draw.args,eyes,list.form,
        pyramid.settings].map(buffer).concat(pyramid.picture,[pyramid.buffer,list.questions,list.work].map(buffer))))
    },
    // Between the two lists: the first is in this picture of depth, and in
    // what a compute shader has `drawn` (cover-raster.js).
    answer(encoder,texture,drawn=null){
      if(depth!==texture){depth=texture;view=texture.createView()}
      drawn??=nothing
      for(const {args} of asked)resetCover(encoder,args)
      const pass=encoder.beginComputePass({label:'Hidden shoots'})
      pyramid.build(pass,view,drawn)
      shown.set(data.subarray(0,VIEW_FLOATS))
      pass.setPipeline(pipelines.resolve)
      for(const list of asked){
        pass.setBindGroup(0,bound(list,pipelines.resolve,[buffer(pyramid.settings),view,
          ...[pyramid.buffer,list.questions,list.work,list.ids,list.args].map(buffer)],drawn))
        pass.dispatchWorkgroupsIndirect(list.work,0)
      }
      pass.end()
    },
    // The second list of a draw: {args,ids}.
    second:draw=>lists.get(draw),
    late:draw=>lists.get(draw)?.args,
    dispose(){
      nothing?.destroy()
      for(const [draw,list] of lists){
        drop(list)
        for(const b of [list.args,list.work,list.form])b.destroy()
        draw.late?.geometry.dispose()
      }
      lists.clear();asked.clear()
      pyramid.dispose();eyes.destroy()
    }}
}
