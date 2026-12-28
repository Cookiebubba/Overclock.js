import {Frustum,LOD,Matrix4,Object3D} from "../../node_modules/three/build/three.webgpu.js"
import {visibilityProjection} from '../render/history.js'
import {localReceivers,movingReceivers} from '../render/receiver-volume.js'
import {coverSlots,listRoom,putCode,resetCover} from './cover-commands.js'
import {surfaceFallback,coverSurface} from './cover-surface.js'
import {shootCode,envelopeCode} from './cover-wgsl.js'
import {markCode,clearMarks,MARKED_SIZE} from '../render/shadow-marks.js'
import {shadowPass} from '../render/shadow-scroll.js'

// In cvProject, arch <= 1, |lean| <= 1.1 and curl is perpendicular.
// t^4 (1 + .68^2 (1-t)^2) <= 1. The spine stays in a cylinder of
// radius 1.1h and height h, even after the far strip interpolation.
// Enclose that cylinder about its midpoint, then add the widest leaf
// or flower. No assumption about wind direction or the eye's height.
export const visibility=shootCode+envelopeCode+`
@group(0) @binding(0) var<uniform> planes: array<vec4f,17>;
@group(0) @binding(1) var<storage,read> shoots: array<CvShoot>;
@group(0) @binding(2) var<storage,read> source: array<u32>;
@group(0) @binding(3) var<storage,read_write> ids: array<u32>;
@group(0) @binding(4) var<storage,read_write> draw: array<atomic<u32>>;
var<private> cvAround: vec4f;

// The two indirect commands can advance at different rates.
// Return the source slot and which list, 2 for no contribution.
fn cvVisible(i: u32, lists: u32) -> vec2u {
  let skip = vec2u(0,2);
  var slot = i;
  var list = 0u;
  if(slot >= source[1]) {
    if(lists == 1u || slot-source[1] >= source[6]) { return skip; }
    slot = arrayLength(&shoots)-1u-(slot-source[1]);
    list = 1u;
  }
  var blade = shoots[slot].blade;
  blade.y *= 1.0 + planes[16].y;
  // Once lam reaches lastBand + 1, cvProject collapses every leaf
  // and flower of the shoot to its root. Skip even the indirect draw.
  if (blade.z >= planes[16].x) { return skip; }
  let base = shoots[slot].base;
  // Only a flower needs a read outside the first two vectors.
  var head = 0.0;
  if (cvBound(base.w) == 31u) { head = shoots[slot].head.w; }
  let sphere = cvSphere(base,blade,head);
  let centre = vec4f(sphere.xyz,1.0);
  let radius = sphere.w;
  cvAround = sphere;
  let count = select(6u,12u,any(planes[6].xyz != vec3f(0.0)));
  for(var i=0u;i<count;i++){
    if(dot(planes[i],centre) < -radius) { return skip; }
  }
  // Only cut out a column if the entire shoot lies inside it.
  // Empty planes have zero distance, so they can never exclude it.
  if(dot(planes[12],centre) > radius && dot(planes[13],centre) > radius &&
     dot(planes[14],centre) > radius && dot(planes[15],centre) > radius){ return skip; }
  return vec2u(slot,list);
}
`

export const selectionWidth=128

// bundle: how many shoots the view draws as one instance (bundleShape).
export function selectCode(subgroups,bundle=1){
  // Planes beyond the sixth are those of a sun map. What is drawn into
  // one marks the tiles it touches, behind the two commands.
  return coverSlots(subgroups,bundle)+visibility+markCode('planes','draw',{together:true})+`
@compute @workgroup_size(${selectionWidth})
fn retain(@builtin(global_invocation_id) id: vec3u, @builtin(workgroup_id) group: vec3u,
  @builtin(local_invocation_index) lane: u32) {
  let lists = arrayLength(&source)/5u;
  // Growth can leave a long tail with no shoots. The commands are
  // read-only for this dispatch. Reject only whole workgroups, so
  // each broadcast below still has every lane of the last live group.
  let start = group.x * ${selectionWidth}u;
  if (start >= source[1] && (lists == 1u || start-source[1] >= source[6])) { return; }
  let entry = cvVisible(id.x,lists);
  let slot = entry.x;
  let list = entry.y;
  let at = cvReserve(list);
  if (list < lists) {
    ${putCode}
    if (planes[16].z != 0.0) { touch(cvAround.xyz,cvAround.w); }
  }
  workgroupBarrier();
  tell(lane);
}
`
}

// Keep the original draw for shared sun maps by default. A map
// dedicated to one eye can restrict moving casters independently.
// Nested camera renders must not overwrite the pending outer draw.
// hidden: leaves out shoots behind others where the surface is drawn for
// one eye, {fits(camera),pipeline,eye(planes)} (cover-hidden.js).
// bundle: how many shoots an instance of makeMesh draws.
// castOf: the shape of a blade in a map with texels of so many metres
// (castShape), handed on to makeMesh.
// strips(): what draws far batches of the surface without triangles, for one
// eye (cover-raster.js), or null.
export function coverViews(device,pipeline,object,active,make,makeMesh,cullReceivers,castTop,renderer,surface,hidden=null,bundle=1,castOf=()=>null,strips=()=>null){
  const U=GPUBufferUsage,planes=new Float32Array(68),clip=make('Cover view',planes.byteLength,U.UNIFORM)
  const lod=new LOD(),full=new Object3D(),nothing=new Object3D(),states=new Map()
  const matrix=new Matrix4(),frustum=new Frustum()
  let last=full,bytes=clip.size,dispatches=0,shadowDispatches=0,retained=0,screen=false,reason=null
  object.add(lod)
  lod.add(full)
  function create(camera,cast){
    const root=new Object3D()
    const state={root,cast,draws:new Map(),ready:false,projection:new Matrix4()}
    root.visible=false
    states.set(camera,state)
    lod.add(root)
    root.updateWorldMatrix(false,false)
    return state
  }
  function ensure(state,source){
    const draw=state.draws.get(source)
    if(draw&&draw.shoots===source.shoots)return draw
    const ids=make('Visible shoots',4*listRoom(source.shoots.size/source.record,bundle),U.STORAGE)
    const args=draw?.args??make('Visible cover draw',MARKED_SIZE,U.STORAGE|U.INDIRECT|U.COPY_SRC)
    const buffers=[clip,source.shoots,source.args,ids,args]
    const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
      entries:buffers.map((buffer,binding)=>({binding,resource:{buffer}}))})
    bytes+=ids.size
    if(draw){
      bytes-=draw.ids.size
      draw.ids.destroy()
      draw.reindex(ids)
      Object.assign(draw,{ids,group,shoots:source.shoots})
      return draw
    }
    const created={...makeMesh(source,args,ids,state.cast),args,ids,group,shoots:source.shoots}
    state.draws.set(source,created)
    state.root.add(created.mesh)
    created.mesh.updateWorldMatrix(false,true)
    const marks={buffer:args,at:0}
    created.mesh.userData.touchedTiles=()=>marks
    bytes+=args.size
    return created
  }
  const perspective=camera=>camera?.isPerspectiveCamera&&!camera.isArrayCamera
  lod.update=camera=>{
    // All that casts here moves (movingShadow in cover.js). Where a kept map
    // only draws what stands still there is nothing to choose.
    if(shadowPass.get(camera)==='static'){last.visible=false;last=nothing;return}
    const receivers=cullReceivers&&camera.isOrthographicCamera?movingReceivers(camera):null
    const cast=receivers?castOf(receivers.texel):null
    if(receivers&&states.has(camera)&&states.get(camera).cast!==cast)release(camera)
    const state=perspective(camera)||receivers?(states.get(camera)??create(camera,cast)):null
    const test=surface&&active.length&&perspective(camera)
    if(test)reason=surfaceFallback(renderer)
    const shade=test&&!reason
    if(state)state.shade=!!shade
    if(shade&&!state.sheet){
      state.strips=strips()
      state.sheet=coverSurface(surface,state.draws,lod,()=>state.hide?state.eye:null,state.strips)
      lod.add(state.sheet.mesh)
      state.sheet.mesh.updateWorldMatrix(false,true)
    }
    if(shade)screen=true
    const root=shade?state.sheet.mesh:(state?.root??full)
    if(root!==last){last.visible=false;last=root;root.visible=true}
    if(!state){
      const previous=states.get(camera)
      if(previous)previous.ready=previous.cached=false
      return
    }
    if(!active.length)return
    // Hidden shoots are found for the very samples of a frame, so that
    // every step of the camera's jitter needs its own lists.
    const hide=shade&&!!hidden?.fits(camera),size=hide?renderer.getRenderTarget():null
    if(hide)state.eye??=hidden.eye(clip)
    matrix.multiplyMatrices(visibilityProjection(camera),camera.matrixWorldInverse).multiply(lod.matrixWorld)
    if((state.ready||state.cached)&&state.hide===hide&&(!hide||state.eye.current(camera,lod.matrixWorld,size.width,size.height))&&state.receivers===receivers&&state.projection.equals(matrix)&&state.system===camera.coordinateSystem&&state.reversed===camera.reversedDepth){
      if(!state.ready){
        for(const source of active)if(!receivers||source.mesh.castShadow)state.draws.get(source).mesh.visible=true
        retained++
      }
      state.ready=true
      return
    }
    state.ready=true
    state.hide=hide
    state.receivers=receivers
    state.projection.copy(matrix)
    state.system=camera.coordinateSystem
    state.reversed=camera.reversedDepth
    const targets=receivers?active.filter(s=>s.mesh.castShadow):active
    if(!targets.length)return
    frustum.setFromProjectionMatrix(matrix,state.system,state.reversed)
    // Four side planes swept towards the sun give at most six
    // constraints (three upper and one lower, or two of each).
    const swept=receivers?localReceivers(receivers,lod.matrixWorld):null
    const sides=swept?frustum.planes.concat(swept.planes):frustum.planes
    planes.fill(0,24)
    function put(p,i){
      p.normal.toArray(planes,i*4)
      planes[i*4+3]=p.constant
    }
    sides.forEach(put)
    swept?.hole?.forEach((p,i)=>put(p,i+12))
    planes[64]=receivers?castTop+1:32
    // How much wider than usual its blades are.
    planes[65]=cast?Math.max(...cast.wider)-1:0
    // It is a sun map, also where the eye looks along the light and there is
    // nothing that its receivers leave out.
    planes[66]=receivers?1:0
    device.queue.writeBuffer(clip,0,planes)
    if(hide)state.eye.see(camera,lod.matrixWorld,size.width,size.height)
    const encoder=device.createCommandEncoder({label:'Ground cover view'})
    for(const source of targets){
      const draw=ensure(state,source)
      draw.mesh.visible=true
      resetCover(encoder,draw.args)
      if(receivers)clearMarks(encoder,draw.args)
      if(hide)state.eye.ask(encoder,draw,source)
    }
    const pass=encoder.beginComputePass()
    pass.setPipeline(hide?hidden.pipeline:pipeline)
    for(const source of targets){
      const draw=state.draws.get(source)
      if(hide)state.eye.choose(pass,draw,source)
      else pass.setBindGroup(0,draw.group)
      pass.dispatchWorkgroups(Math.ceil(source.points/selectionWidth))
      dispatches++
      if(receivers)shadowDispatches++
    }
    pass.end()
    device.queue.submit([encoder.finish()])
  }
  function reset(reuse=false){
    dispatches=shadowDispatches=retained=0
    screen=false
    reason=null
    for(const state of states.values()){
      // A wind-only update keeps every shoot in the same slot and
      // its bound encloses all gusts. The eye, receiver volume and
      // projection still have to match when this view is used.
      // What was hidden behind something is found from the depth of one
      // frame, so those lists are made again.
      state.cached=reuse&&state.ready&&!state.hide
      state.ready=false
      for(const {mesh} of state.draws.values())mesh.visible=false
    }
  }
  function release(camera){
    const state=states.get(camera)
    if(!state)return
    if(last===state.root||last===state.sheet?.mesh){last=full;full.visible=true}
    state.sheet?.dispose()
    state.strips?.dispose()
    state.eye?.dispose()
    state.root.removeFromParent()
    for(const {args,ids,dispose} of state.draws.values()){
      bytes-=ids.size+args.size
      dispose()
      args.destroy()
      ids.destroy()
    }
    states.delete(camera)
  }
  return {full,reset,release,
    // An idle camera might not draw the smaller batch for a long time.
    shrink(source){for(const state of states.values())if(state.draws.has(source))ensure(state,source)},
    receiverCameras:()=>Array.from(states).filter(([,s])=>s.ready&&s.receivers).map(([c])=>c),
    command(camera,source){
      const state=states.get(camera)
      if(perspective(camera)&&!state?.ready)throw Error('Ground cover has no current draw for this camera')
      if(!state?.ready)return
      if(state.receivers&&!source.mesh.castShadow)return null
      return state.draws.get(source)?.args
    },
    // What the same view draws once the first list has hidden the rest.
    late(camera,source){
      const state=states.get(camera)
      return state?.ready&&state.hide?state.eye.late(state.draws.get(source)):null
    },
    get hiding(){for(const state of states.values())if(state.ready&&state.hide)return true;return false},
    get bytes(){let n=bytes;for(const state of states.values())n+=state.eye?.bytes??0;return n},
    shaded:camera=>!!states.get(camera)?.shade,
    get surface(){return screen},
    get surfaceFallback(){return reason},
    get surfaceBytes(){let n=0;for(const state of states.values())n+=state.sheet?.bytes??0;return n},
    // How many batches were drawn without triangles, and why the last view
    // that has none does not. halves: without atomics of 64 bits.
    get strips(){
      const out={batches:0,bytes:0,halves:null,reason:null}
      for(const {ready,shade,strips:s} of states.values())if(s){
        out.bytes+=s.bytes
        out.halves=s.halves
        if(!ready||!shade)continue
        out.batches+=s.batches
        out.reason=s.reason??out.reason
      }
      return out
    },
    get retained(){return retained},
    get dispatches(){return dispatches},
    get shadowDispatches(){return shadowDispatches},
    dispose(){
      for(const c of states.keys())release(c)
      lod.removeFromParent()
      clip.destroy()
    }}
}
