import * as T from "../../node_modules/three/build/three.webgpu.js"
import {Fn,positionPrevious,positionGeometry,instanceIndex,storage,uint,vec3,vec4,wgsl,wgslFn,int,uniform} from "../../node_modules/three/build/three.tsl.js"
import {bundleShape,joinCoverShapes,coverCommands,coverSlots,resetCover,coverTotals,KEPT,VIEW_BYTES} from './cover-commands.js'
import {coverViews,selectCode} from './cover-views.js'
import {hiddenPipelines,hiddenShoots,hiding,plainPerspective} from './cover-hidden.js'
import {coverStrips,stripPipelines,stripsFor} from './cover-raster.js'
import {coverReuse} from './cover-reuse.js'
import {windNoise,windCode} from '../render/wind.js'
import {streamedDepth} from '../render/merged-draw.js'
import {perRender} from '../render/per-render.js'
import {leadOf} from '../render/shadow-scroll.js'
import {compiling} from '../render/three-adapter.js'
import {COVER_FLOATS,SHOOT_FLOATS,shootCode,siteCode,shapeCode,castCode,compactCode,breezeCode} from './cover-wgsl.js'

const SHOOT_BYTES=SHOOT_FLOATS*4
const projection=(code,wider)=>wgslFn(`
fn cvDraw(a: vec4<f32>, b: vec4<f32>, c: vec4<f32>, d: vec4<f32>,
          e: vec4<f32>, f: vec4<f32>, g: vec4<f32>,
          eye: vec3<f32>, row: f32, prior: bool, folded: bool, profile: vec4<f32>, keel: f32, wear: vec4<f32>, distant: f32, lastBand: f32${wider?', wider: vec2<f32>':''}) -> mat4x4<f32> {
  return cvProject(CvShoot(a,b,c,d,e,f,g),eye,row,prior,folded,profile,keel,wear,distant,lastBand${wider?',wider':''});
}
`,[windNoise,wgsl(shootCode+code)])
const project=projection(shapeCode,false),projectCast=projection(castCode,true)

// Which shoot a corner belongs to, and whether it is one too many. Without
// a view every live one is drawn. The two lists grow from opposite ends of
// the root buffer.
const everyShoot=last=>corner=>({spare:null,
  shoot:last?corner.x.greaterThan(0).select(last.sub(instanceIndex),instanceIndex):instanceIndex})

// What a view has kept (selectCode, chooseCode): the numbers of its shoots
// and behind the commands how many there are. A bundle that is not full has
// places left over.
const keptShoots=(ids,counts,end,bundle)=>corner=>{
  const at=instanceIndex.mul(uint(bundle)).add(uint(corner.z)).toVar(),back=corner.x.greaterThan(0)
  return {spare:at.greaterThanEqual(counts.element(back.select(uint(KEPT+1),uint(KEPT)))),
    shoot:ids.element(back.select(end.sub(at),at))}
}

// wider: for a map of the sun, how much wider its blades are (cover-cast.js).
// lead: for how many frames from now, where that is to be looked at for a while
// (shadow-rest.js).
function positions(table,eye,oldEye,assign,castTop,folded,profile,keel,wear,distant,which,wider,lead){
  return Fn(builder=>{
    const corner=positionGeometry,{shoot,spare}=which(corner)
    // Load one shoot for both poses of a moving blade. Leave the
    // unused components dead for the silhouette-only shadow shader.
    const shadow=builder.material.isShadowPassMaterial
    const motion=!shadow&&builder.needsPreviousData()
    const at=k=>{
      const field=table.element(shoot.mul(SHOOT_FLOATS/4).add(k))
      return motion?field.toVar():field
    }
    const data={a:at(0),b:at(1),c:at(2),d:at(3),e:at(4),f:at(5),g:at(6),row:corner.y,lastBand:shadow?castTop:31,folded,profile,keel,wear,distant}
    if(shadow&&lead){
      const sway=data.c.toVar()
      data.c=vec4(sway.xy.add(sway.xy.sub(data.g.xy).mul(lead)),sway.zw)
    }
    // Keep both projections together so they can share the shoot
    // and curve calculations. Only the previous position stays live
    // while producing this frame's full set of blade attributes.
    // The sun needs the current silhouette. Writing colour, normal and
    // age varyings here would also keep the leaf shading maths alive.
    const prior=motion?
      project({...data,eye:oldEye.xyz,prior:true}).element(int(0)).xyz.toVar():null
    const now=(shadow&&wider?projectCast({...data,eye,prior:false,wider}):project({...data,eye,prior:false})).toVar()
    if(prior)positionPrevious.assign(oldEye.www.greaterThan(0).select(prior,now.element(int(0)).xyz))
    const p=shadow?now.element(int(0)).xyz:assign(now)
    // All corners of a place left over fall together.
    return spare?spare.select(vec3(0),p):p
  })()
}

// Split only on whole cell boundaries. Even a fully populated cell
// cannot overflow its stream. Render from the same root buffer for
// the eye, depth and all shadow passes, with no CPU count readback.
export function coverBatch(n,maxCells,limit){
  const points=n*n
  // Reserve up to 64K more roots at a time. Eight steps per
  // batch, limited by binding size and dispatch height.
  const roots=65536
  const cells=Math.min(maxCells,65535,Math.floor(Math.min(limit/SHOOT_BYTES,8*roots)/points))
  const step=Math.min(cells,Math.max(1,Math.floor(roots/points)))
  if(cells<1)throw RangeError('A cover cell exceeds the storage limit')
  return {cells,points,step,bytes:cells*points*SHOOT_BYTES}
}

// Grow immediately. For a smaller replacement keep at least half a
// step above the busiest update of a quiet period, and return at least
// a whole step. An unused batch keeps one cell and its compiled draws.
export function smallerCover(draw,count,step,ready){
  const target=count?Math.ceil(count/step+0.5)*step:1
  if(target>=draw.capacity||count&&target+step>draw.capacity){
    draw.peak=draw.quiet=0
    return 0
  }
  draw.peak=Math.max(draw.peak,target)
  if(++draw.quiet<180||!ready)return 0
  return draw.peak
}

// These programs are independent of the world and of each other.
// A loader can start them during asset and terrain preparation.
// strips: for how many lattices far grass is to be drawn without triangles
// (cover-raster.js), where the card can do that. 0: all with triangles.
const programs=new WeakMap()
export async function prepareCover(renderer,{cullShoots=false,reuseShoots=false,cullHidden=false,bundle=1,strips=0}={}){
  const {device:d,isWebGPUBackend}=renderer.backend
  const limits=d?.limits
  if(!isWebGPUBackend||!(limits?.maxStorageBuffersInVertexStage??limits?.maxStorageBuffersPerShaderStage)||
      limits.maxComputeInvocationsPerWorkgroup<128||limits.maxComputeWorkgroupSizeX<128)return null
  let set=programs.get(d)
  if(!set){set={};programs.set(d,set)}
  async function build(name,label,code,entryPoint){
    const module=d.createShaderModule({label,code})
    return d.createComputePipelineAsync({label:name,layout:'auto',compute:{module,entryPoint}})
  }
  const grouped=d.features?.has('subgroups')
  set.grow??=build('Grow shoots','Ground cover',coverSlots(grouped)+windCode+shootCode+siteCode+compactCode,'prepare')
  if(reuseShoots)set.wind??=build('Animate shoots','Cover wind',windCode+shootCode+breezeCode,'breeze')
  const select='select '+bundle
  if(cullShoots)set[select]??=build('Select shoots','Cover visibility',selectCode(grouped,bundle),'retain')
  try{
    const tasks=[set.grow,cullShoots?set[select]:null],hide=cullShoots&&cullHidden
    const far=cullShoots&&strips?stripsFor(d,strips):0
    if(reuseShoots||hide||far)tasks.push(reuseShoots?set.wind:null)
    if(hide||far)tasks.push(hide?hiddenPipelines(d,bundle,far>0):null)
    if(far)tasks.push(stripPipelines(d,far))
    return await Promise.all(tasks)
  }catch(e){
    if(programs.get(d)===set)programs.delete(d)
    throw e
  }
}

export async function coverDraw(renderer,{object,material,earlyDepth,reuseShoots,reuseViews,cullShoots,cullReceivers,cullHidden=false,bundle=1,strips=0,surface,out,counts,grid,meshes,geometry,shapeOf,stripsOf,apart,basic,assign,castTop,folded,profile,keel,wear,distant,castOf,atlas,pages,control,table,mask,uArea,
  uEye,uLod,uWind,uAir,uDims,uMore,uRegion}){
  const backend=renderer.backend,d=backend.device,limits=d.limits
  const max=Math.min(limits.maxBufferSize,limits.maxStorageBufferBindingSize)
  if(grid.some(({n})=>n*n*SHOOT_BYTES>max))return null
  const ready=await prepareCover(renderer,{cullShoots,reuseShoots,cullHidden:cullHidden&&!!surface,bundle,strips:surface?strips:0})
  if(!ready)return null
  const [pipeline,select,wind,unseen,far]=ready
  const reuse=wind?coverReuse(out,counts):null
  let regrown=0,held=0,animated=0
  renderer.initTexture(table)
  // (Its changes are sent before each update, see cover.js.)
  if(mask?.upload)mask.upload(renderer)
  else if(mask)renderer.initTexture(mask.map)
  const occupied=backend.get(mask?.map??atlas).texture.createView()
  const U=GPUBufferUsage
  const make=(label,size,usage=U.STORAGE)=>d.createBuffer({label,size,usage:usage|U.COPY_DST})
  const block=new Float32Array(48),frame=make('Cover settings',block.byteLength,U.UNIFORM)
  const previous=new Float32Array(16)
  // A single update can have many shadow, depth and colour draws,
  // and can also be held across several frames. Replay the previous
  // deformation only for the first motion frame of this update.
  let moving=false,observed=-1,submitted=-1
  function eyeBefore(frameId,busy=false){
    if(observed!==version&&!busy){observed=version;submitted=frameId}
    oldEye.value.w=+(moving&&submitted===frameId)
    return oldEye.value
  }
  const oldEye=perRender(new T.Vector4()).onRenderUpdate(({frameId,renderer})=>eyeBefore(frameId,compiling(renderer)))
  const textures=[atlas,pages??atlas,control??atlas,table].map(t=>backend.get(t).texture.createView())
  const levels=grid.map(({n},g)=>({...coverBatch(n,out[g].length/COVER_FLOATS,max),draws:[]}))
  let bytes=frame.size,grows=0,shrinks=0,nextShrink=0,dispatches=0,history=false,version=0,drawn=-1
  function remember(r){
    if(drawn===version||compiling(r))return
    previous.set(block.subarray(0,16))
    drawn=version
    history=true
  }
  // (A blade keeps how the wind had bent it a frame before this one.)
  const {sways}=meshes[0].userData,lead=sways?perRender(0).onRenderUpdate(({camera})=>leadOf(camera,sways)):null
  const active=[]
  const hidden=unseen?{fits:camera=>hiding.on&&plainPerspective(camera.projectionMatrix),pipeline:unseen.choose,
    eye:planes=>hiddenShoots(d,unseen,make,planes)}:null
  const cover={eye:uEye.value,old:eyeBefore,get sparse(){return profile.value.x}}
  const views=select?coverViews(d,select,object,active,make,makeMesh,cullReceivers,castTop,renderer,surface,hidden,bundle,castOf,
    ()=>far?coverStrips(d,far,make,cover,surface.settings):null):null
  const root=views?.full??object
  // A buffer of ours in the place of an attribute's.
  function placed(buffer){
    const a=new T.StorageBufferAttribute(new Uint32Array(1),1)
    backend.get(a).buffer=buffer
    return a
  }
  // ids: the list of a view, drawn in bundles. Without it every live shoot
  // is an instance. cast: the shape of its blades in a map of the sun.
  function makeMesh({g,list,name,simple,last},args,ids=null,cast=null){
    const source=meshes[g],m=material.clone(),shape=geometry(g,cast?.knots)
    let first=simple?joinCoverShapes(shape,simple(cast?.knots)):0
    if(ids)first=bundleShape(shape,first,bundle)
    const commands=coverCommands(shape.index.count,first),wider=cast?uniform(new T.Vector2(...cast.wider)):null
    // Draw this shape for a list of shoots, as often as its commands say.
    function feed(shape,args,ids){
      const indirect=new T.IndirectStorageBufferAttribute(commands,1)
      backend.get(indirect).buffer=args
      d.queue.writeBuffer(args,0,commands)
      shape.setIndirect(indirect,simple?[0,20]:0)
      shape.instanceCount=1
      let which=everyShoot(last),reindex=null
      if(ids){
        const numbers=storage(placed(ids),'uint').toReadOnly(),end=uniform(ids.size/4-1,'uint')
        which=keptShoots(numbers,storage(placed(args),'uint').toReadOnly(),end,bundle)
        reindex=ids=>{numbers.value=placed(ids);end.value=ids.size/4-1}
      }
      return {reindex,position:positions(list,uEye,oldEye,assign,castTop,folded,profile,keel,wear,distant,which,wider,lead)}
    }
    const {reindex,position}=feed(shape,args,ids)
    // The same corners for a second list.
    function again(args,ids){
      const copy=new T.InstancedBufferGeometry()
      copy.setAttribute('position',shape.attributes.position)
      copy.setIndex(shape.index)
      return {geometry:copy,...feed(copy,args,ids)}
    }
    m.positionNode=position
    const mesh=new T.Mesh(shape,m)
    mesh.name=name
    mesh.frustumCulled=false
    mesh.castShadow=source.castShadow
    mesh.receiveShadow=source.receiveShadow
    mesh.userData={...source.userData,noField:true,noDag:true,noMerge:true}
    mesh.raycast=source.raycast
    mesh.onBeforeRender=remember
    // Share the same count and placement node with the depth draw.
    const depth=earlyDepth?streamedDepth(m):null
    depth?.attach(mesh)
    return {mesh,reindex,again,dispose(){
      depth?.restore()
      mesh.removeFromParent()
      shape.dispose()
      m.dispose()
    }}
  }
  // The grow pass fills every live record again. Swap storage at a
  // frame boundary without copying stale roots. Keep the material,
  // shader, indirect commands and mesh even if the buffer grows.
  function resize(draw,capacity){
    const level=levels[draw.g]
    const shrinking=capacity<draw.capacity
    const jobs=make('Cover cells',capacity*COVER_FLOATS*4)
    const shoots=make('Live shoots',capacity*level.points*SHOOT_BYTES,U.STORAGE|U.COPY_SRC)
    const group=d.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
      {binding:0,resource:{buffer:frame}},...textures.map((resource,i)=>({binding:i+1,resource})),
      {binding:8,resource:occupied},
      ...[jobs,shoots,draw.args].map((buffer,i)=>({binding:i+5,resource:{buffer}}))]})
    reuse?.reset()
    if(wind)draw.wind=d.createBindGroup({layout:wind.getBindGroupLayout(0),entries:[
      {binding:0,resource:{buffer:frame}},{binding:1,resource:{buffer:shoots}},
      {binding:2,resource:{buffer:draw.args}}]})
    const data=new T.StorageBufferAttribute(new Float32Array(4),4)
    backend.get(data).buffer=shoots
    if(draw.list){
      draw.list.value=data
      bytes-=draw.jobs.size+draw.shoots.size
      draw.jobs.destroy()
      draw.shoots.destroy()
      if(shrinking)shrinks++
      else grows++
    }else draw.list=storage(data,'vec4').toReadOnly()
    if(draw.last)draw.last.value=capacity*level.points-1
    bytes+=jobs.size+shoots.size
    Object.assign(draw,{capacity,jobs,shoots,group,peak:0,quiet:0})
    if(shrinking)views?.shrink(draw)
  }
  function allocate(g){
    const level=levels[g],simple=basic(g)
    const args=make('Cover draw',simple?40:20,U.STORAGE|U.INDIRECT|U.COPY_SRC)
    const draw={g,args,capacity:0,shape:shapeOf?.(g),strips:far?stripsOf(g):null,distant,apart:0,record:SHOOT_BYTES,simple,last:simple?uniform(0,'uint'):null,name:meshes[g].name+' batch '+level.draws.length}
    level.draws.push(draw)
    bytes+=args.size
    return draw
  }
  function update(revision){
    version++
    dispatches=0
    for(const draw of active)draw.mesh.visible=false
    active.length=0
    // Reclaim at most one batch every eight updates, including
    // trailing batches no longer visited by the growth loop.
    for(const {draws,cells,step} of levels)for(let i=0;i<draws.length;i++){
      const draw=draws[i],count=Math.max(0,counts[draw.g]-i*cells)
      const smaller=smallerCover(draw,count,step,version>=nextShrink)
      if(smaller){
        resize(draw,smaller)
        nextShrink=version+8
      }
    }
    if(!counts.some(n=>n>0)){history=false;reuse?.reset();views?.reset();return}
    uEye.value.toArray(block)
    block[3]=profile.value.w
    uLod.value.toArray(block,4)
    uWind.value.toArray(block,8)
    uAir.value.toArray(block,12)
    // Changing the number of levels can move the root itself.
    block.set(history&&previous[5]===block[5]?previous:block.subarray(0,16),16)
    moving=previous.some((_,i)=>block[i]!==block[16+i])
    oldEye.value.fromArray(block,16)
    uDims.value.toArray(block,32)
    uMore.value.toArray(block,36)
    uRegion.value.toArray(block,40)
    uArea.value.toArray(block,44)
    for(let g=0;g<levels.length;g++){
      const {cells,points,step,draws}=levels[g]
      for(let i=0;i<counts[g];i+=cells){
        const draw=draws[i/cells]??allocate(g)
        const count=Math.min(cells,counts[g]-i)
        if(draw.capacity<count)resize(draw,Math.min(cells,Math.ceil(count/step)*step))
        if(!draw.mesh){
          Object.assign(draw,makeMesh(draw,draw.args))
          root.add(draw.mesh)
        }
        draw.mesh.visible=true
        if(far)draw.apart=apart(g)
        draw.points=count*points
        active.push(draw)
        draw.first=i
        draw.count=count
      }
    }
    const mode=reuse?.update(block,revision,mask?.map.version)??'grow'
    views?.reset(reuseViews&&mode!=='grow')
    if(mode==='hold'){held++;return}
    const growing=mode==='grow'
    d.queue.writeBuffer(frame,0,block)
    const encoder=d.createCommandEncoder({label:growing?'Meadow':'Meadow wind'})
    // Reuse both lists and their commands when only the wind changed.
    if(growing){
      regrown++
      for(const draw of active){
        d.queue.writeBuffer(draw.jobs,0,out[draw.g],draw.first*COVER_FLOATS,draw.count*COVER_FLOATS)
        resetCover(encoder,draw.args)
      }
    }else animated++
    const pass=encoder.beginComputePass()
    pass.setPipeline(growing?pipeline:wind)
    for(const draw of active){
      pass.setBindGroup(0,growing?draw.group:draw.wind)
      if(growing)pass.dispatchWorkgroups(Math.ceil(levels[draw.g].points/128),draw.count)
      else pass.dispatchWorkgroups(Math.ceil(draw.points/128))
      dispatches++
    }
    pass.end()
    d.queue.submit([encoder.finish()])
  }
  // Explicit diagnostic, outside measurements.
  // inspect optionally receives each draw's packed live shoots before
  // the buffers are reused. Otherwise only map the indirect arguments.
  async function audit(inspect,camera){
    const draws=active.slice()
    if(!draws.length)return []
    // Up to two indirect commands each for the full stream, eye and any
    // receiver maps. Non-casters leave their shadow command zero.
    const shadows=views?.receiverCameras()??[],cameras=[camera,...shadows]
    const words=VIEW_BYTES/4,stride=words*(2+cameras.length),own=new Set()
    const read=d.createBuffer({size:draws.length*stride*4,usage:U.COPY_DST|U.MAP_READ})
    const encoder=d.createCommandEncoder()
    const extra=[]
    draws.forEach((draw,i)=>{
      const {args,shoots}=draw
      encoder.copyBufferToBuffer(args,0,read,i*stride*4,args.size)
      cameras.forEach((c,j)=>{
        const command=views?.command(c,draw),at=i*stride+(j+1)*words
        if(command)own.add(at)
        if(command!==null)encoder.copyBufferToBuffer(command??args,0,read,at*4,command?VIEW_BYTES:args.size)
      })
      const late=views?.late(camera,draw)
      if(late)encoder.copyBufferToBuffer(late,0,read,((i+1)*stride-words)*4,VIEW_BYTES)
      if(inspect){
        const target=d.createBuffer({size:shoots.size,usage:U.COPY_DST|U.MAP_READ})
        encoder.copyBufferToBuffer(shoots,0,target,0,target.size)
        extra.push(target)
      }
    })
    d.queue.submit([encoder.finish()])
    try{
      await Promise.all([read,...extra].map(b=>b.mapAsync(GPUMapMode.READ)))
      const data=new Uint32Array(read.getMappedRange())
      extra.forEach((b,i)=>{
        const k=stride*i,high=SHOOT_FLOATS*data[k+1],low=SHOOT_FLOATS*data[k+6]
        const all=new Float32Array(b.getMappedRange())
        // Hide the unused gap between the two sets from inspectors.
        if(low)all.copyWithin(high,all.length-low)
        inspect(all.subarray(0,high+low))
      })
      return draws.map(({mesh},i)=>{
        // The commands of a view count bundles, those of all shoots do not.
        const k=stride*i,all=coverTotals(data,k),late=coverTotals(data,k+stride-words,bundle)
        const total=j=>coverTotals(data,k+(j+1)*words,own.has(k+(j+1)*words)?bundle:0),eye=total(0)
        for(const key in eye)eye[key]+=late[key]
        return {name:mesh.name,lattice:Math.max(0,mesh.userData.coverOrder),pixelLight:!!views?.shaded(camera),shoots:all.submitted,trimmed:all.basic,...eye,late:late.submitted,castShadow:mesh.castShadow,
          castTriangles:mesh.castShadow?all.triangles:0,
          receivers:shadows.map((c,j)=>({camera:c.id,width:(c.right-c.left)/c.zoom,...total(j+1)}))}
      })
    }finally{read.destroy();for(const b of extra)b.destroy()}
  }
  return {update,audit,release:views?.release,
    stats:()=>({coverDispatches:dispatches,coverReuse:!!reuse,coverReuseViews:!!(reuse&&views&&reuseViews),coverRetainedViews:views?.retained??0,coverRebuilds:regrown,coverHeld:held,coverWindUpdates:animated,coverGrows:grows,coverShrinks:shrinks,coverSplit:active.filter(d=>d.simple).length,coverBytes:bytes+(views?.bytes??0),coverCull:!!views,
      coverBundle:views?bundle:0,coverHidden:!!views?.hiding,
      coverSubgroups:!!d.features?.has('subgroups'),
      coverReceiverCull:!!views&&cullReceivers,coverShadowSelections:views?.shadowDispatches??0,
      coverSelections:views?.dispatches??0,coverDepth:earlyDepth?(views?.surface?1:active.length):0,
      coverSurfaceBytes:views?.surfaceBytes??0,coverSurface:!!views?.surface,coverSurfaceFallback:views?.surfaceFallback??null,
      ...far?{coverStrips:views.strips.batches,coverStripsBytes:views.strips.bytes,coverStripsHalves:views.strips.halves,coverStripsFallback:views.strips.reason}:
        surface&&strips?{coverStrips:0,coverStripsBytes:0,coverStripsFallback:'Too few storage buffers'}:{}}),
    dispose(){
      views?.dispose()
      for(const l of levels)for(const {jobs,args,shoots,dispose} of l.draws){
        dispose()
        jobs.destroy();args.destroy();shoots.destroy()
      }
      frame.destroy()
    }}
}
