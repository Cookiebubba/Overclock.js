import {Matrix4,Object3D,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {NEAREST} from '../render/card-features.js'
import {motionOf} from '../render/history.js'
import {frameId} from '../render/three-adapter.js'
import {windCode} from '../render/wind.js'
import {KEPT} from './cover-commands.js'
import {plainPerspective} from './cover-hidden.js'
import {leafCode} from './cover-leaf.js'
import {coverLook,listCode,LISTS,LIST_WORDS,lookCode,LOOK_FLOATS,nameCode,nearCorner} from './cover-look.js'
import {pixelCode} from './cover-pixels.js'
import {shootCode} from './cover-wgsl.js'

// Grass beyond the curved blades, drawn by a compute shader.
//
// A card draws a triangle through a chain that is made for large ones: every
// corner is worked out for itself, every triangle is set up in fixed units a
// few at a time, and pixels are shaded in blocks of two by two, most of which
// a blade two pixels wide does not cover. Here a lane takes a whole leaf. It
// works out once what all of the leaf has in common, then its two or five
// rows, and walks over the pixels between them. All it keeps of a pixel is
// how near the leaf is and which one it is, in one number of 64 bits: the
// nearest has the largest. What the leaf looks like there is worked out once
// a pixel, for the one that is left (cover-pixels.js).
//
// It covers the very pixels that the card covers: corners are rounded to
// 1/256 of a pixel, a pixel counts if its middle lies inside, and of two
// triangles that share an edge one has the middles on it.
//
// Batches that come close to the eye stay with the card. There a leaf covers
// hundreds of pixels, and it could reach through the near plane.
//
// Browsers know such numbers since the end of 2026, and only where the driver
// speaks shader model 6.6 or its like. Without them a lane first puts down how
// near its leaf is, looks whether it is still the nearest, and then writes which
// one it is. If a nearer one passes in between, the pixel shows the leaf right
// behind the nearest: in one of 550 to 6,000 pixels of grass on the card this
// was measured on. The look has to come back from the card's memory, so such a
// lane takes four pixels of a line at a time.

// Set `on` to false to leave all of it to the card, to compare the two, and
// `halves` to true before the pipelines are made to do without numbers of 64
// bits on a card that has them.
export const strips={on:true,halves:false}

// A storage buffer for the shoots of each batch and one for the numbers of
// what is drawn of them. The plan and the picture take one each.
const LANES=64,PLAN_BYTES=16*9
export const stripBatches=limits=>Math.max(0,Math.min(LISTS/2,Math.floor(((limits?.maxStorageBuffersPerShaderStage??0)-2)/2)))

// One dispatch for all lists: between two of them the card would wait until
// the first is done. The page does not know how many shoots there are.
export const planCode=batches=>listCode+`
struct CvPlan { groups: vec4u, begin: array<u32,${LISTS}>, kept: array<u32,${LISTS}> }
@group(0) @binding(0) var<uniform> lists: array<CvList,${LISTS}>;
@group(0) @binding(1) var<storage,read_write> plan: CvPlan;
${Array.from({length:batches},(_,i)=>`@group(1) @binding(${i}) var<storage,read> drawn${i}: array<u32>;`).join('\n')}
fn cvCount(batch: u32, word: u32) -> u32 {
  switch (batch) {
${Array.from({length:batches},(_,i)=>`    ${i===batches-1?'default':`case ${i}u`}: { return drawn${i}[word]; }`).join('\n')}
  }
}
@compute @workgroup_size(1)
fn plan_strips() {
  var sum = 0u;
  for (var i = 0u; i < ${LISTS}u; i++) {
    let list = lists[i];
    var kept = 0u;
    if (list.lines > 0u) { kept = cvCount(list.batch,list.word); }
    plan.begin[i] = sum;
    plan.kept[i] = kept;
    sum += (kept+${LANES-1}u)/${LANES}u*list.lines;
  }
  // No dimension of a dispatch may be above 65,535.
  let high = sum/65535u+1u;
  plan.groups = vec4u((sum+high-1u)/high,high,1u,sum);
}
`

const four=line=>[...'xyzw'].map(line).join('\n')
// How a leaf leaves its mark in the pixels of a line from x to end.
const WHOLE=`
          atomicStoreMax(&seen[at],vec2u(own,~bitcast<u32>(clamp(fma(x,z.x,zRow),nearest,farthest))));
          at += along;
          x += 1.0;`
const HALVES=`
          let xs = vec4f(0.0,1.0,2.0,3.0)+x;
          let inside = xs < vec4f(end);
          let deep = ~bitcast<vec4u>(clamp(fma(xs,vec4f(z.x),vec4f(zRow)),vec4f(nearest),vec4f(farthest)));
          let to = vec4u(0u,1u,2u,3u)*along+at;
          var before = vec4u(0xffffffffu);
${four(c=>`          if (inside.${c}) { before.${c} = atomicMax(&seen[to.${c}].near,deep.${c}); }`)}
          let nearer = before <= deep;
          var now = vec4u(0u);
${four(c=>`          if (nearer.${c}) { now.${c} = atomicLoad(&seen[to.${c}].near); }`)}
          let mine = now == deep;
${four(c=>`          if (mine.${c}) { atomicStore(&seen[to.${c}].own,own); }`)}
          at += 4u*along;
          x += 4.0;`

// halves: for a card that cannot keep the larger of two numbers of 64 bits.
export const stripCode=(batches,halves=false)=>(halves?'':'enable atomic_vec2u_min_max;\n')+windCode+shootCode+leafCode+lookCode+listCode+nameCode+`
struct CvPlan { groups: vec4u, begin: array<vec4u,${LISTS/4}>, kept: array<vec4u,${LISTS/4}> }
@group(0) @binding(0) var<uniform> look: CvLook;
@group(0) @binding(1) var<uniform> lists: array<CvList,${LISTS}>;
@group(0) @binding(2) var<storage,read> plan: CvPlan;
${halves?`struct CvSeen { own: atomic<u32>, near: atomic<u32> }
@group(0) @binding(3) var<storage,read_write> seen: array<CvSeen>;`:'@group(0) @binding(3) var<storage,read_write> seen: array<atomic<vec2u>>;'}
${Array.from({length:batches},(_,i)=>`@group(1) @binding(${2*i}) var<storage,read> shoots${i}: array<CvShoot>;
@group(1) @binding(${2*i+1}) var<storage,read> ids${i}: array<u32>;`).join('\n')}

struct CvPicked { slot: u32, shoot: CvShoot }
fn cvPick(batch: u32, at: u32) -> CvPicked {
  switch (batch) {
${Array.from({length:batches},(_,i)=>`    ${i===batches-1?'default':`case ${i}u`}: { let slot = ids${i}[at]; return CvPicked(slot,shoots${i}[slot]); }`).join('\n')}
  }
}

// Pixels across and down from the middle of the first one, depth and the
// distance along the view. A product of two of these keeps every bit.
fn cvSpot(p: vec3f) -> vec4f {
  let w = dot(look.view.away.xyz,p);
  let part = 1.0/w;
  let at = vec2f(dot(look.view.across.xyz,p),dot(look.view.down.xyz,p))*part;
  return vec4f(round(at*256.0-128.0)*(1.0/256.0),fma(look.view.depth.y,part,look.view.depth.x),w);
}
// A corner p behind the near plane, moved to it along its edge to q. No
// pixel of the picture lies there (\`apart\` below), only the line has to stay.
fn cvBefore(p: vec4f, q: vec4f) -> vec4f {
  let near = look.turn.w;
  if (p.w >= near) { return p; }
  let t = (near-p.w)/(q.w-p.w);
  return vec4f(mix(p.xy*p.w,q.xy*q.w,t)*(1.0/near),0.0,near);
}
fn cvCross(a: vec2f, b: vec2f) -> f32 { return fma(a.x,b.y,-a.y*b.x); }
// How depth changes to the side and down on the plane of two edges.
fn cvSlopes(u: vec3f, v: vec3f, part: f32) -> vec2f {
  return vec2f(fma(u.z,v.y,-v.z*u.y),fma(v.z,u.x,-u.z*v.x))*part;
}

@compute @workgroup_size(${LANES})
fn draw_strips(@builtin(workgroup_id) id: vec3u, @builtin(local_invocation_index) lane: u32) {
  let group = id.y*plan.groups.x+id.x;
  if (group >= plan.groups.w) { return; }
  // The last list that begins no later.
  let begun = vec4u(plan.begin[0] <= vec4u(group))+vec4u(plan.begin[1] <= vec4u(group))+
    vec4u(plan.begin[2] <= vec4u(group))+vec4u(plan.begin[3] <= vec4u(group));
  let which = begun.x+begun.y+begun.z+begun.w-1u;
  let list = lists[which];
  // Neighbours draw the leaves of the same shoots.
  let inner = group-plan.begin[which/4u][which%4u];
  let block = u32((f32(inner)+0.5)/f32(list.lines));
  let line = inner-block*list.lines;
  let place = block*${LANES}u+lane;
  if (place >= plan.kept[which/4u][which%4u]) { return; }
  let picked = cvPick(list.batch,select(place,list.end-place,list.end > 0u));
  let k = select(line,line-list.leaves+6u,line >= list.leaves);
  var l: CvLeaf;
  if (!cvLeafOf(picked.shoot,look.view.eye.xyz,look.turn.xyz,k,false,list.distant,&l)) { return; }
  let foot = cvRowOf(&l,0.0);
  var a = cvSpot(foot.middle-foot.side);
  var b = cvSpot(foot.middle+foot.side);
  let tip = cvSpot(cvRowOf(&l,1.0).middle);
  // Beyond the last band all rows but the root's are at the knot.
  let even = select(list.rows,2u,l.far2 >= 1.0);
  let rows = select(even,1u,l.tip);
  let name = cvName(list.batch,picked.slot,k);
  let size = look.view.depth.zw;
  let wide = u32(size.x);
  // The bounds of all loops are constants. Others are counted by the browser.
  for (var r = 1u; r < 13u; r++) {
    if (r > rows) { break; }
    var c = tip;
    var d = tip;
    if (r < rows) {
      let row = cvRowOf(&l,cvKnot(even,r));
      d = cvSpot(row.middle-row.side);
      c = cvSpot(row.middle+row.side);
    }
    // A piece between two rows, from its left corner below against the clock.
    var A = a.xyz;
    var B = b.xyz;
    var C = c.xyz;
    var D = d.xyz;
    var gone = false;
    if (!(min(min(a.w,b.w),min(c.w,d.w)) >= look.turn.w)) {
      gone = !(min(max(a.w,d.w),max(b.w,c.w)) > look.turn.w) || a.w*b.w*c.w*d.w == 0.0;
      A = cvBefore(a,d).xyz;
      B = cvBefore(b,c).xyz;
      C = cvBefore(c,b).xyz;
      D = cvBefore(d,a).xyz;
    }
    a = d;
    b = c;
    var lo = max(ceil(min(min(A.xy,B.xy),min(C.xy,D.xy))),vec2f(0.0));
    var hi = min(ceil(max(max(A.xy,B.xy),max(C.xy,D.xy))),size);
    if (gone || !all(lo < hi)) { continue; }
    let nearest = max(min(min(A.z,B.z),min(C.z,D.z)),0.0);
    let farthest = max(max(A.z,B.z),max(C.z,D.z));
    // Lines of pixels go along the longer side of the box.
    let turned = hi.x-lo.x < hi.y-lo.y;
    if (turned) {
      A = A.yxz;
      B = B.yxz;
      C = C.yxz;
      D = D.yxz;
      lo = lo.yx;
      hi = hi.yx;
    }
    let outer = select(wide,1u,turned);
    let along = select(1u,wide,turned);
    let ab = B-A;
    let ac = C-A;
    let ad = D-A;
    let one = cvCross(ab.xy,ac.xy);
    let other = cvCross(ac.xy,ad.xy);
    let q = cvCross(ab.xy,ad.xy);
    let p = one+other-q;
    // Do both triangles turn the same way, and the two that the other
    // diagonal makes as well? Then the piece is drawn in one go. One that is
    // folded over or caves in is drawn as its two triangles.
    let whole = min(min(one*other,q*p),one*p) >= 0.0;
    let last = D;
    var turn = select(-1.0,1.0,one+other > 0.0);
    if (!whole) { turn = select(-1.0,1.0,one > 0.0); D = C; }
    for (var part = 0u; part < 2u; part++) {
      let run = vec4f(B.x-A.x,C.x-B.x,C.x-D.x,D.x-A.x);
      let fall = vec4f(B.y-A.y,C.y-B.y,C.y-D.y,D.y-A.y);
      let slope = run/select(fall,vec4f(1.0),fall == vec4f(0.0));
      let base = fma(-vec4f(A.y,B.y,D.y,A.y),slope,vec4f(A.x,B.x,D.x,A.x));
      // Which edges have the inside to their right and which to their left.
      let falls = fall*vec4f(turn,turn,-turn,-turn);
      let isLeft = falls < vec4f(0.0);
      let isRight = falls > vec4f(0.0);
      let leftS = select(vec4f(0.0),slope,isLeft);
      let leftB = select(vec4f(-1e9),base,isLeft);
      let rightS = select(vec4f(0.0),slope,isRight);
      let rightB = select(vec4f(1e9),base,isRight);
      // One plane of depth: through the lower edge and the middle of the upper.
      let up = (C+D)*0.5-A;
      let area = cvCross(B.xy-A.xy,up.xy);
      let z = cvSlopes(B-A,up,select(1.0/area,0.0,area == 0.0));
      let z0 = A.z-dot(z,A.xy);
      let own = name | (r-1u);
      var y = lo.y;
      var x = 0.0;
      var end = 0.0;
      var rowAt = bitcast<u32>(i32(lo.y))*outer;
      var at = 0u;
      var zRow = 0.0;
      for (var n = 0u; n < 65536u; n++) {
        if (x >= end) {
          if (y >= hi.y) { break; }
          let left = fma(vec4f(y),leftS,leftB);
          let right = fma(vec4f(y),rightS,rightB);
          x = max(lo.x,ceil(max(max(left.x,left.y),max(left.z,left.w))));
          end = min(hi.x,min(min(right.x,right.y),min(right.z,right.w)));
          at = rowAt+bitcast<u32>(i32(x))*along;
          rowAt += outer;
          zRow = fma(y,z.y,z0);
          y += 1.0;
        }
        if (x < end) {${halves?HALVES:WHOLE}
        }
      }
      if (whole || part == 1u) { break; }
      turn = select(-1.0,1.0,other > 0.0);
      B = C;
      D = last;
    }
  }
}
`

const FORMATS=['r32float','rgba16float','rg32uint','rgba16float','rg16float'],DEPTH='depth24plus'
const programs=new WeakMap()
// batches: for how many batches of shoots at the most.
export function stripPipelines(device,batches){
  const known=programs.get(device)??new Map(),halves=strips.halves||!device.features?.has(NEAREST),key=batches+(halves?' in halves':'')
  programs.set(device,known)
  let made=known.get(key)
  if(!made){
    const compute=(label,code,entryPoint)=>device.createComputePipelineAsync({label,layout:'auto',
      compute:{module:device.createShaderModule({label,code}),entryPoint}})
    const label='Ground cover pixels',module=device.createShaderModule({label,code:pixelCode(batches)})
    made=Promise.all([compute('Ground cover plan',planCode(batches),'plan_strips'),
      compute('Ground cover strips',stripCode(batches,halves),'draw_strips'),
      device.createRenderPipelineAsync({label,layout:'auto',vertex:{module,entryPoint:'whole'},
        fragment:{module,entryPoint:'look_closer',targets:FORMATS.map(format=>({format}))},
        depthStencil:{format:DEPTH,depthWriteEnabled:true,depthCompare:'less-equal'}})])
      .then(([plan,strip,pixels])=>({batches,halves,plan,strip,pixels}))
    known.set(key,made)
    made.catch(()=>known.delete(key))
  }
  return made
}

// How many batches a cover of so many lattices may have drawn here, 0 for none.
export const stripsFor=(device,lattices)=>Math.min(stripBatches(device?.limits),lattices)

const still=({elements:e})=>e[0]===1&&e[5]===1&&e[10]===1&&e[15]===1&&![1,2,3,4,6,7,8,9,11].some(i=>e[i])

// What one view keeps. make(label,size,usage) as in cover-draw.js.
// cover: {eye: the eye that the leaves turn to, old(frame): the same a picture
// ago with w above 0 if they have moved since, sparse: how much light sparse
// grass lets through}. settings: bladeSettings.
// Each batch says what its two lists are made of (strips: {leaves,tips,rows}
// or null) and how near to that eye its blades come at the least (apart), see
// groundCover.
export function coverStrips(device,pipelines,make,cover,settings){
  const U=GPUBufferUsage,{batches}=pipelines
  const look=make('Ground cover look',LOOK_FLOATS*4,U.UNIFORM),lists=make('Ground cover lists',LISTS*LIST_WORDS*4,U.UNIFORM)
  const plan=make('Ground cover plan',PLAN_BYTES,U.STORAGE|U.INDIRECT),none=make('No shoots',256,U.STORAGE)
  const data=new Float32Array(LOOK_FLOATS),said=new Uint32Array(LISTS*LIST_WORDS),next=new Uint32Array(LISTS*LIST_WORDS)
  const share=new Float32Array(next.buffer),place=new Object3D(),clip=new Matrix4(),inverse=new Matrix4(),eye=new Vector3()
  const known=new Map(),frame={object:place,material:null,camera:null,frameId:0}
  const fixed=look.size+lists.size+plan.size+none.size
  let seen=null,width=0,height=0,clean=false,reason=null,taken=[],hides=false,into=[],views=null
  place.matrixAutoUpdate=false
  const buffer=b=>({buffer:b})
  // The lists of a view grow, and its picture changes its size.
  function bound(name,pipeline,index,buffers){
    const last=known.get(name)
    if(last?.buffers.every((b,i)=>b===buffers[i]))return last.group
    const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(index),
      entries:buffers.map((b,binding)=>({binding,resource:buffer(b)}))})
    known.set(name,{buffers,group})
    return group
  }
  const each=find=>Array.from({length:batches},(_,i)=>taken[i]?find(taken[i]):none)
  function dispatch(encoder,label,late){
    const pass=encoder.beginComputePass({label}),list=t=>late?t.late:t.draw,name=label+' '
    pass.setPipeline(pipelines.plan)
    pass.setBindGroup(0,bound('plan',pipelines.plan,0,[lists,plan]))
    pass.setBindGroup(1,bound(name+'counts',pipelines.plan,1,each(t=>list(t).args)))
    pass.dispatchWorkgroups(1)
    pass.setPipeline(pipelines.strip)
    pass.setBindGroup(0,bound('strip',pipelines.strip,0,[look,lists,plan,seen]))
    pass.setBindGroup(1,bound(name+'shoots',pipelines.strip,1,each(t=>[t.source.shoots,list(t).ids]).flatMap(b=>b===none?[none,none]:b)))
    pass.dispatchWorkgroupsIndirect(plan,0)
    pass.end()
  }
  // Why the card has to draw all of it, or null.
  function refuse(camera,world,motion){
    if(!strips.on)return 'Switched off'
    if(!plainPerspective(camera.projectionMatrix))return 'Unusual lens'
    if(!still(world))return 'Turned or stretched cover'
    if(!motion)return 'Unknown motion'
    return null
  }
  return {
    get seen(){return seen},get reason(){return reason},get batches(){return taken.length},halves:!!pipelines.halves,
    get bytes(){return fixed+(seen?.size??0)},
    // Which of these draws it takes, as a set, or null. draws: from the batch
    // to what the view draws of it (cover-views.js). hidden: what leaves out
    // hidden shoots, or null. layout: of the picture that the grass is for,
    // w by h pixels.
    choose(renderer,camera,world,draws,hidden,layout,w,h){
      taken=[]
      const motion=motionOf(layout)
      reason=refuse(camera,world,motion)
      if(reason)return null
      eye.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inverse.copy(world).invert())
      // Nothing in the picture may reach through the near plane.
      const least=nearCorner(camera.projectionMatrix)+eye.distanceTo(cover.eye)
      for(const [source,draw] of draws){
        if(!draw.mesh.visible||!source.strips||!(source.apart>least)||taken.length===batches)continue
        const late=hidden?hidden.second(draw):null
        if(!hidden||late)taken.push({source,draw,late})
      }
      if(!taken.length){reason='No grass beyond the nearest';return null}
      hides=!!hidden
      if(w!==width||h!==height){
        seen?.destroy()
        // Nothing where it is zero, as a new buffer is.
        seen=make('Ground cover picture',8*w*h,U.STORAGE)
        width=w;height=h;clean=true
      }
      next.fill(0)
      taken.forEach(({source,draw},i)=>source.strips.forEach((shape,j)=>{
        if(!shape)return
        const {leaves,tips,rows}=shape,at=(i+j*LISTS/2)*LIST_WORDS
        next.set([i,leaves+tips,leaves,rows,j?draw.ids.size/4-1:0,KEPT+j],at)
        share[at+6]=source.distant
      }))
      if(next.some((v,i)=>v!==said[i])){
        said.set(next)
        device.queue.writeBuffer(lists,0,said)
      }
      const id=frameId(renderer)
      place.matrixWorld.copy(world)
      frame.camera=camera
      frame.frameId=id
      motion.node?.update(frame)
      clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(world)
      coverLook(data,{camera,clip,eye,turn:cover.eye,width:w,height:h,old:cover.old(id),motion:motion.node,
        settings,sparse:cover.sparse})
      motion.node?.updateAfter(frame)
      device.queue.writeBuffer(look,0,data)
      return new Set(taken.map(t=>t.draw))
    },
    first(encoder){
      if(!clean)encoder.clearBuffer(seen)
      clean=false
      dispatch(encoder,'Ground cover strips',false)
    },
    late(encoder){if(hides)dispatch(encoder,'Ground cover strips late',true)},
    // Into the five pictures of a target of cover-surface.js and its depth,
    // beside what the card has drawn there. This empties the picture again.
    finish(encoder,backend,target){
      const textures=[...target.textures,target.depthTexture].map(t=>backend.get(t).texture)
      if(textures.some((t,i)=>t!==into[i])){
        const wrong=textures.findIndex((t,i)=>t.format!==(FORMATS[i]??DEPTH))
        if(wrong>=0)throw Error('Unexpected format of the ground cover: '+textures[wrong].format)
        into=textures
        views=textures.map(t=>t.createView())
      }
      const pass=encoder.beginRenderPass({label:'Ground cover pixels',
        colorAttachments:FORMATS.map((_,i)=>({view:views[i],loadOp:'load',storeOp:'store'})),
        depthStencilAttachment:{view:views[FORMATS.length],depthLoadOp:'load',depthStoreOp:'store'}})
      pass.setPipeline(pipelines.pixels)
      pass.setBindGroup(0,bound('look',pipelines.pixels,0,[look,lists,seen]))
      pass.setBindGroup(1,bound('looked at',pipelines.pixels,1,each(t=>t.source.shoots)))
      pass.draw(3)
      pass.end()
      clean=true
    },
    dispose(){for(const b of [look,lists,plan,none,seen])b?.destroy();known.clear()}
  }
}
