// The cluster DAG as objects in a Three scene: the forward path.
//
// The cut is still chosen on the GPU by src/scene/gpu-scene.js. Instead of
// the visibility buffer, Three draws the chosen clusters itself: one
// indirect, instanced draw whose vertex stage pulls positions, normals and
// texture coordinates from the page pool, so the mesh takes the scene's
// own lights, shadows, fog and post. Two cuts are kept: the eye's, and one
// for the sun that is culled to the shadow camera's box but takes its
// level of detail from the eye.
//
// The buffers are the raw ones of the GPU scene. Three is handed them by
// registering the GPUBuffer under a one-item attribute before it has seen
// that attribute, which is the route src/render/grid-draw.js already uses
// in the other direction.
import * as T from "../../node_modules/three/build/three.webgpu.js"
import {detailRadius} from '../render/detail.js'
import {staticPlacement} from '../render/static-placement.js'
import {unsupportedSource} from './source.js'
import {readerOf,valuesOf} from '../mesh-numbers.js'
import {storage,instanceIndex,vertexIndex,varying,uintBitsToFloat,int,uint,float,vec2,vec3,vec4,ivec3,transformNormalToView,select,cameraWorldMatrix,modelWorldMatrixInverse,userData} from "../../node_modules/three/build/three.tsl.js"
import {CLUSTER_VERTICES,SMALL_VERTICES,CLASSES,CLASS_VERTICES,CLASS_MAP,SIZE_CLASSES,NO_SHADOW,CASTER_VIEW,FLAT_DETAIL} from './dag-wgsl.js'
import {readDag,classMaps,CLUSTER_WORDS} from './dag.js'
import {cookMeshes,cookedScene,breather} from './cook.js'
import {MAX_BINS,MAX_MESHES} from './gpu-scene.js'

// flags of gpu-scene's cut: frustum, keep the last level, small clusters
// apart; the sun's is a caster view (instances flagged NO_SHADOW stay out).
export const EYE_FLAGS=1,SUN_FLAGS=1|8|CASTER_VIEW,SMALL_FLAG=16

// The view record gpu-scene's `render` reads, from Three cameras. `lod`
// is the camera whose position and lens choose the detail; `cull` the one
// whose frustum culls (the same camera for the eye).
export function cutView(lod,cull,height,{tau=1,flags=EYE_FLAGS}={},scratch=new T.Matrix4()){
  scratch.multiplyMatrices(cull.projectionMatrix,cull.matrixWorldInverse)
  const e=lod.matrixWorld.elements,p=lod.projectionMatrix.elements
  // Pixels per unit of length at distance one: half the height times the
  // lens's vertical scale. An orthographic `lod` has no such distance:
  // its scale is pixels per unit everywhere (flag FLAT_DETAIL), which is
  // how a shadow map's own texels choose the detail of what is drawn into it.
  return {viewProj:scratch.elements.slice(),eye:[e[12],e[13],e[14]],scale:height*.5*p[5],tau,near:lod.near??.1,
    flags:lod.isOrthographicCamera?flags|FLAT_DETAIL:flags}
}

function adopt(backend,buffer,itemSize,type,Array_=Uint32Array){
  const attribute=new T.StorageBufferAttribute(new Array_(itemSize),itemSize)
  backend.get(attribute).buffer=buffer
  return storage(attribute,type,buffer.size/(4*itemSize)).toReadOnly()
}

// The vertex of one drawn cluster, as nodes. `visible` is that view's
// list and `index` the entry this instance of the draw stands for.
export function pulled(buffers,visible,index=instanceIndex){
  const {clusters,instances,geometry,meshes,errors}=buffers
  const entry=visible.element(index).toVar()
  const c=entry.y.mul(32).toVar()
  const word=i=>clusters.element(c.add(i))
  const triangle=vertexIndex.div(3).toVar()
  const inside=triangle.lessThan(word(21))
  const packed=geometry.element(word(20).add(select(inside,triangle,uint(0))))
  const local=packed.shiftRight(vertexIndex.mod(3).mul(10)).bitAnd(1023)
  const v=word(22).add(local.mul(3)).toVar()
  const a=geometry.element(v).toVar(),b=geometry.element(v.add(1)).toVar(),st=geometry.element(v.add(2))
  // Summed unsigned (the wrap is the signed sum's) and converted once: a
  // conversion of a bare buffer element can be dropped by the builder.
  const lattice=ivec3(int(word(24).add(a.bitAnd(0xffff))),int(word(25).add(a.shiftRight(16))),int(word(26).add(b.bitAnd(0xffff))))
  const object=vec3(lattice).mul(uintBitsToFloat(word(29))).toVar()
  // Instance: three matrix rows as float bits, then count, first cluster,
  // flags | mesh << 8, scale.
  const at=entry.x.mul(16).toVar()
  const row=i=>vec4(uintBitsToFloat(instances.element(at.add(i))),uintBitsToFloat(instances.element(at.add(i+1))),
    uintBitsToFloat(instances.element(at.add(i+2))),uintBitsToFloat(instances.element(at.add(i+3)))).toVar()
  const r0=row(0),r1=row(4),r2=row(8)
  const q=vec4(object,1)
  // A short cluster's spare triangles collapse onto one point.
  const position=select(inside,vec3(r0.dot(q),r1.dot(q),r2.dot(q)),vec3(r0.w,r1.w,r2.w))
  const o=vec2(float(b.shiftRight(16).bitAnd(255)),float(b.shiftRight(24))).div(127.5).sub(1).toVar()
  const z=o.x.abs().add(o.y.abs()).oneMinus().toVar()
  const fold=z.negate().max(0)
  const n=vec3(o.sub(o.sign().mul(fold)),z)
  const normal=vec3(r0.xyz.dot(n),r1.xyz.dot(n),r2.xyz.dot(n)).normalize()
  // A mesh record is three vec4: sphere, drop error, texture box.
  const uvBox=meshes.element(instances.element(at.add(14)).shiftRight(8).bitAnd(0xffff).mul(3).add(2))
  const uv=vec2(float(st.bitAnd(0xffff)),float(st.shiftRight(16))).mul(uvBox.zw).add(uvBox.xy)
  const slot=word(15).bitAnd(0xffff)
  // A mesh cooked with sourceUvs carries, in place of texture coordinates,
  // the number of the source vertex each of its vertices was (the
  // simplifier only ever collapses one vertex onto another).
  const source=uint(uv.x.add(.5)).add(uint(uv.y.add(.5)).shiftLeft(16))
  // turn: a direction of the mesh by the instance's matrix rows (exact for
  // normals under rotation and uniform scale).
  const turn=d=>vec3(r0.xyz.dot(d),r1.xyz.dot(d),r2.xyz.dot(d))
  // sink(k): the same vertex moved along the drawing camera's view
  // direction by k times the distance the cluster's simplified surface may
  // stand off the true one (its group's error, at the instance's scale; a
  // cluster of the finest level has none). For a caster: see `shadowSink`.
  const sink=k=>{
    const own=word(19),s=uintBitsToFloat(instances.element(at.add(15)))
    const e=select(own.equal(0xffffffff),float(0),errors.element(own).x).mul(k).toVar()
    const d=modelWorldMatrixInverse.mul(cameraWorldMatrix.mul(vec4(0,0,-1,0))).xyz.normalize().toVar()
    return {position:position.add(d.mul(e.mul(s))),
      local:select(inside,object.add(r0.xyz.mul(d.x).add(r1.xyz.mul(d.y)).add(r2.xyz.mul(d.z)).mul(e.div(s.max(1e-9)))),vec3(0))}
  }
  return {position,normal,uv,slot,cluster:entry.y,instance:entry.x,source,local:select(inside,object,vec3(0)),turn,sink}
}

// Texture coordinates that number the vertices: u is the low sixteen bits
// and v the high. The cook stores them in sixteen bits each over their
// own range, which keeps whole numbers apart (sourceOf is the decode).
// `base`: the number of the first vertex, for several meshes numbered
// through one table (sourceTables).
export function sourceUvs(count,base=0){
  const out=new Float32Array(count*2)
  for(let i=0;i<count;i++){out[i*2]=(base+i)&0xffff;out[i*2+1]=(base+i)>>>16}
  return out
}
// What the vertex stage recovers from the stored pair: box = [low u, low
// v, step u, step v] of the cooked mesh, st = the two sixteen-bit values.
export function sourceOf(st,box){
  const f=Math.fround
  return Math.floor(f(f(f(st[0])*f(box[2]))+f(box[0]))+.5)+Math.floor(f(f(f(st[1])*f(box[3]))+f(box[1]))+.5)*65536
}

// Every attribute of a geometry but its position, side by side in one
// array of floats: one storage buffer however many attributes a material
// reads. Normalized integers arrive as the floats a shader would see.
export function sourceTable(geometry,skip=['position']){
  const names=Object.keys(geometry.attributes).filter(n=>!skip.includes(n)&&!geometry.attributes[n].isInstancedBufferAttribute)
  const count=geometry.attributes.position.count,layout={}
  let stride=0
  for(const n of names){layout[n]={offset:stride,size:geometry.attributes[n].itemSize};stride+=geometry.attributes[n].itemSize}
  const data=new Float32Array(Math.max(1,count*stride))
  for(const n of names){
    const a=geometry.attributes[n],{offset,size}=layout[n]
    copyColumn(a,data,offset,stride,size,0,count)
  }
  return {data,stride,layout,count}
}
// One table for several geometries drawn by one material: the union of
// their attributes (zero where a geometry has none), vertices numbered on
// from one geometry to the next. bases[i] is geometry i's first number.
export function sourceTables(geometries,skip=['position']){
  const work=fillTables(geometries,skip)
  for(;;){const step=work.next();if(step.done)return step.value}
}
// The same, giving the page a turn when `breathe` (cook.js breather)
// says so: ten million vertices take a third of a second in one go.
export async function sourceTablesPaced(geometries,breathe,skip=['position']){
  const work=fillTables(geometries,skip)
  for(;;){const step=work.next();if(step.done)return step.value;await breathe()}
}
const TABLE_STEP=32768   // vertices copied between two looks at the clock
// One attribute's values for vertices [from, to) into every `stride`-th
// place of `data` from `at`, read straight from the array where the
// attribute holds plain numbers.
function copyColumn(a,data,at,stride,size,from,to){
  if(a.normalized||a.isFloat16BufferAttribute){
    const get=readerOf(a)
    for(let i=from;i<to;i++,at+=stride)for(let k=0;k<size;k++)data[at+k]=get(i,k)
    return
  }
  const inter=a.isInterleavedBufferAttribute,array=inter?a.data.array:a.array,step=inter?a.data.stride:a.itemSize
  for(let i=from,p=from*step+(inter?a.offset:0);i<to;i++,at+=stride,p+=step)for(let k=0;k<size;k++)data[at+k]=array[p+k]
}
function* fillTables(geometries,skip){
  const layout={},bases=[]
  let stride=0,count=0
  for(const g of geometries){
    bases.push(count)
    count+=g.attributes.position.count
    for(const [n,a] of Object.entries(g.attributes)){
      if(skip.includes(n)||a.isInstancedBufferAttribute||a.isInstancedInterleavedBufferAttribute||a.data?.isInstancedInterleavedBuffer)continue
      if(!layout[n]){layout[n]={offset:stride,size:a.itemSize};stride+=a.itemSize}
      else if(layout[n].size!==a.itemSize)throw Error('Attribute '+n+' has two sizes')
    }
  }
  const data=new Float32Array(Math.max(1,count*stride))
  for(let j=0;j<geometries.length;j++){
    for(const [n,{offset,size}] of Object.entries(layout)){
      const a=geometries[j].attributes[n]
      if(!a)continue
      for(let from=0;from<a.count;from+=TABLE_STEP){
        copyColumn(a,data,(bases[j]+from)*stride+offset,stride,size,from,Math.min(a.count,from+TABLE_STEP))
        yield
      }
    }
  }
  return {data,stride,layout,count,bases}
}

// Three's attribute nodes (position, normal, uv and any attribute() a
// material names) read vertex buffers. A mesh drawn from the cluster DAG
// has none: its vertices are pulled from the page pool. So an object may
// carry `userData.pulled`, a map from attribute name to the node that
// stands for it, and every material then draws that object unchanged,
// its shadow and depth variants included.
let serving=false,served=0
export function servePulled(){
  if(serving)return
  serving=true
  const generate=T.AttributeNode.prototype.generate
  T.AttributeNode.prototype.generate=function(builder){
    const served=builder.object?.userData?.pulled?.[this.getAttributeName(builder)]
    if(!served)return generate.call(this,builder)
    const type=this.getNodeType(builder)
    return builder.shaderStage==='vertex'?served.build(builder,type):varying(this).build(builder,type)
  }
}
// The nodes that stand for a source mesh's attributes at a pulled vertex.
export const servedCells=table=>storage(new T.StorageBufferAttribute(table.data,1),'float',table.data.length).toReadOnly()
// rows: {data, stride, layout} holds what the source drew from instanced
// attributes, one row a placement of the scene, read by instance number.
// placed: the position, normal and tangent arrive in world space, each by
// its own instance's matrix (objects of many transforms in one scene; the
// drawn object's own matrix is then the identity).
export function servedAttributes(surface,table,cells=servedCells(table),rows=null,rowCells=rows&&servedCells(rows),placed=false){
  const out={position:placed?surface.position:surface.local}
  const serve=(from,at,layout)=>{
    for(const [name,{offset,size}] of Object.entries(layout)){
      const part=k=>from.element(at.add(offset+k))
      out[name]=size===1?part(0):size===2?vec2(part(0),part(1)):size===3?vec3(part(0),part(1),part(2)):vec4(part(0),part(1),part(2),part(3))
    }
  }
  if(table.stride)serve(cells,surface.source.mul(table.stride).toVar(),table.layout)
  if(rows)serve(rowCells,surface.instance.mul(rows.stride).toVar(),rows.layout)
  if(placed){
    if(out.normal)out.normal=surface.turn(out.normal).normalize()
    if(out.tangent)out.tangent=vec4(surface.turn(out.tangent.xyz).normalize(),out.tangent.w)
  }
  return out
}
export function dagObjects(renderer,scene,{materials,shade,shadows=true,prepass=false,name='dag',through=null,small=false,classes=null,steadySun=false,holdSun=false,shadowSink=0,sharedShaders=false,drawOffsets=false}={}){
  const backend=renderer.backend,device=backend.device
  if(!backend?.isWebGPUBackend||!device)throw Error('The cluster DAG needs the WebGPU backend')
  const g=scene.gpu
  const table=new T.StorageBufferAttribute(materials??new Float32Array([.6,.6,.6,.8,0,0,0,0]),4)
  const buffers={clusters:adopt(backend,g.clusters,1,'uint'),instances:adopt(backend,g.instances,1,'uint'),
    geometry:adopt(backend,g.geometry,1,'uint'),meshes:adopt(backend,g.meshes,4,'vec4',Float32Array),
    errors:adopt(backend,g.groupErr,2,'vec2',Float32Array),
    materials:storage(table,'vec4',table.count).toReadOnly()}
  // through.materials: one material a bin instead of through.material. The
  // scene's views must have been made with as many bins (gpuScene `bins`),
  // and each instance names its bin; every bin and size class is an object.
  const binMaterials=through?.materials??null
  if(binMaterials&&scene.main.bins<binMaterials.length)throw Error('The scene has fewer bins than materials')
  const sun=shadows?scene.addView({raster:false,bins:binMaterials?scene.main.bins:0,hold:holdSun}):null
  const cells=through?servedCells(through.table):null,rowCells=through?.rows?servedCells(through.rows):null,lists=new Map()
  if(binMaterials){
    // Nothing known about the bins: every class of each, or none but the whole cluster.
    classes??=small?{words:new Uint32Array(binMaterials.length).fill(CLASS_MAP),used:binMaterials.map(()=>SIZE_CLASSES.map((_,c)=>c))}:
      classMaps([],binMaterials.length,{fold:'all'})
    scene.setClassMaps(classes.words)
  }
  // short: the small list's object of an unbinned view; in a binned view the size class.
  function object(view,label,caster,short=false,bin=-1){
    const binnedList=bin>=0
    if(!lists.has(view))lists.set(view,binnedList?{visible:adopt(backend,view.gpu.binned,2,'uvec2'),bins:adopt(backend,view.gpu.bins,1,'uint')}:
      {visible:adopt(backend,view.gpu.visible,2,'uvec2')})
    const {visible,bins}=lists.get(view),k=bin*CLASSES+(binnedList?short:0)
    // A bin's clusters start where the bins buffer says, in this frame's sorted list.
    // Shared: one set of nodes a view, and the object says which bin and class it is.
    const shared=sharedShaders&&binnedList&&!!through
    let nodes=shared?lists.get(view).nodes:null
    if(!nodes){
      const whole=pulled(buffers,visible,binnedList?bins.element(shared?userData('dagSlot','uint').mul(4).add(1):k*4+1).add(instanceIndex):short?uint(view.capacity*2-1).sub(instanceIndex):instanceIndex)
      const surface=caster&&shadowSink>0?{...whole,...whole.sink(shadowSink)}:whole
      // Three shares a compiled shader between objects of one material
      // whose geometries name the same attributes. This one reads its own
      // buffers, so it names an attribute no other geometry has; shared,
      // no geometry of another view has it.
      nodes={surface,attributes:through?servedAttributes(surface,through.table,cells,through.rows,rowCells,through.placed):null,tag:'pulled'+(++served)}
      if(shared)lists.get(view).nodes=nodes
    }
    const {surface}=nodes
    const geometry=new T.BufferGeometry()
    geometry.setAttribute('position',new T.BufferAttribute(new Float32Array((binnedList?CLASS_VERTICES[short]:short?SMALL_VERTICES:CLUSTER_VERTICES)*3),3))
    const args=new T.IndirectStorageBufferAttribute(new Uint32Array(4),1)
    backend.get(args).buffer=binnedList?drawOffsets?view.gpu.draws:view.gpu.binDraw(k):short?view.gpu.small:view.gpu.counts
    geometry.setIndirect(args,binnedList&&drawOffsets?k*16:0)
    geometry.boundingSphere=new T.Sphere(new T.Vector3(),Infinity)
    const finish=(mesh,caster)=>{
      mesh.name=name+'/'+label
      mesh.frustumCulled=false
      mesh.matrixAutoUpdate=false
      mesh.castShadow=caster
      mesh.receiveShadow=!caster
      mesh.userData.clusterDag=label
      if(binnedList)mesh.userData.dagSlot=k
      return mesh
    }
    if(through){
      // Attributes a material may ask Three about must exist by name;
      // none is bound, since every read is served.
      for(const [n,{size}] of Object.entries({...through.table.layout,...through.rows?.layout}))geometry.setAttribute(n,new T.BufferAttribute(new Float32Array(size*3),size))
      geometry.setAttribute(nodes.tag,new T.BufferAttribute(new Float32Array(3),1))
      const mesh=finish(new T.Mesh(geometry,binnedList?binMaterials[bin]:through.material),caster)
      mesh.userData.pulled=nodes.attributes
      mesh.matrix.fromArray(through.matrix)
      mesh.matrixWorld.fromArray(through.matrix)
      return mesh
    }
    const material=new T.MeshStandardNodeMaterial()
    material.positionNode=staticPlacement(surface.position)
    material.normalNode=transformNormalToView(varying(surface.normal)).normalize()
    const base=varying(buffers.materials.element(surface.slot.mul(2)))
    const glow=varying(buffers.materials.element(surface.slot.mul(2).add(1)))
    const fields=shade?.({...surface,uv:varying(surface.uv),albedo:base.rgb,roughness:base.a,emissive:glow.rgb},material)??
      {colorNode:base.rgb,roughnessNode:base.a,emissiveNode:glow.rgb}
    Object.assign(material,fields)
    material.metalness=0
    return finish(new T.Mesh(geometry,material),caster)
  }
  if(through)servePulled()
  const eyes=[],casters=[]
  if(binMaterials)binMaterials.forEach((m,bin)=>{
    const tag=(m.name||'bin')+'/'
    for(const c of classes.used[bin].slice().reverse()){
      const size=c===CLASSES-1?'':'-'+SIZE_CLASSES[c]
      eyes.push(object(scene.main,tag+'eye'+size,false,c,bin))
      if(sun&&!through?.shadowless?.[bin])casters.push(object(sun,tag+'sun'+size,true,c,bin))
    }
  })
  else{
    eyes.push(object(scene.main,'eye',false))
    if(sun)casters.push(object(sun,'sun',true))
    if(small){
      eyes.push(object(scene.main,'eye-small',false,true))
      if(sun)casters.push(object(sun,'sun-small',true,true))
    }
  }
  const eye=eyes[0],caster=casters[0]??null
  const group=new T.Group()
  group.name=name
  group.add(...eyes)
  const fillers=prepass?eyes.map(eye=>{
    const depth=new T.NodeMaterial()
    depth.positionNode=eye.material.positionNode??null
    depth.fragmentNode=vec4(0)
    depth.fog=false
    depth.colorWrite=false
    depth.side=eye.material.side
    const filler=new T.Mesh(eye.geometry,depth)
    filler.userData.pulled=eye.userData.pulled
    filler.userData.dagSlot=eye.userData.dagSlot
    filler.matrix.copy(eye.matrix);filler.matrixWorld.copy(eye.matrixWorld)
    filler.name=eye.name.replace('/eye','/depth')
    filler.renderOrder=-100
    filler.frustumCulled=false
    filler.matrixAutoUpdate=false
    filler.raycast=()=>{}
    group.add(filler)
    return filler
  }):[]
  const filler=fillers[0]??null
  if(casters.length)group.add(...casters)
  const scratch=new T.Matrix4(),size=new T.Vector2(),extra=small&&!binMaterials?SMALL_FLAG:0
  let cuts=0
  // Call from scene.onBeforeRender for every view Three is about to draw.
  // `kind` is 'eye', 'sun' or anything else (mirrors: nothing is drawn).
  // The cut is submitted here, ahead of the pass that draws it.
  // The sun's cut takes twice the eye's error: a shadow texel is coarser
  // than a pixel wherever the eye is close. With `texels` (the height of
  // the shadow map) the sun's cut takes its detail from the map instead:
  // an error of twice `tau` in texels, wherever the eye is, so that what was drawn
  // can be kept while the eye moves. `cut: false` draws the casters'
  // objects from the lists of the last cut, or nothing if the caller's
  // pass leaves them out, and spends nothing; `sunRevision` is the
  // scene's revision at the sun's last cut.
  // `steadySun` (an option of the objects, for hosts that draw the shadow
  // map every frame): the sun's cut always takes its detail from the map
  // being drawn into, so it depends on the shadow camera and the scene
  // only, and is made again only when one of the two changed. A sun that
  // stands still over a scene that stands still costs no cut at all.
  // `holdSun` (an option of the objects): the sun's view keeps its own
  // page requests between its cuts (createView `hold`), so what a kept cut
  // asked for stays wanted and still arrives, and `sunStale` only answers
  // to changes that can alter what that cut draws; pages the eye alone
  // streams no longer make a cached shadow out of date. Only a cut by
  // texels is held and heard: the cuts at the eye's detail, in the frames
  // a page waits to be redrawn, draw from what is loaded and ask for
  // nothing (`loose`). Their other set of pages would compete with the
  // held one, and in a full pool the two evict each other for ever, each
  // exchange making the page out of date again (measured: 150 installs
  // and 7 redraws of the whole page a second, at rest).
  let sunRevision=-1,sunRecord=null
  const sunNow=()=>holdSun&&sun?sun.revision:scene.revision
  const radius=detailRadius(renderer,'clusters')
  const same=(a,b)=>a.scale===b.scale&&a.tau===b.tau&&a.viewProj.every((v,i)=>v===b.viewProj[i])&&
    (!radius||a.detail.every((v,i)=>v===b.detail[i]))
  function select_(view,kind,{tau=1,camera=view,texels=0,cut=true}={}){
    for(const o of eyes)o.visible=kind==='eye'
    for(const o of fillers)o.visible=kind==='eye'
    for(const o of casters)o.visible=kind==='sun'
    const target=kind==='eye'?scene:kind==='sun'?sun:null
    if(!target||!cut)return
    if(kind==='sun'&&steadySun&&!texels)texels=renderer.getRenderTarget()?.height??0
    renderer.getDrawingBufferSize(size)
    const record=kind==='sun'&&texels?cutView(view,view,texels,{tau:tau*2,flags:SUN_FLAGS|extra},scratch):
      cutView(camera,view,size.y,kind==='eye'?{tau,flags:EYE_FLAGS|extra}:{tau:tau*2,flags:SUN_FLAGS|extra},scratch)
    if(radius){
      // A cached page can measure normal error in its own texels. The
      // full-detail sphere still belongs to the observer, even there.
      const e=camera.matrixWorld.elements
      record.detail=[e[12],e[13],e[14],radius]
    }
    if(kind==='sun'){
      const steady=steadySun&&texels>0
      if(holdSun)record.loose=!texels
      if(steady&&sunRecord&&sunRevision===sunNow()&&same(sunRecord,record))return
      sunRecord=steady?record:null
      sunRevision=sunNow()
    }
    const encoder=device.createCommandEncoder()
    target.render(encoder,record)
    device.queue.submit([encoder.finish()])
    cuts++
  }
  return {group,eye,caster,filler,eyes,casters,fillers,sun,select:select_,get cuts(){return cuts},
    // True when the scene changed since the sun's last cut: what a cached shadow holds is out of date.
    get sunStale(){return !!sun&&sunRevision!==sunNow()},
    // Counts the changes the sun's cut answers to (the scene's revision, or the held view's).
    get sunChanges(){return sunNow()}}
}

// Options for select(view, 'sun') under a cached shadow page (anything
// with `pass` and `shadow.mapSize`, as StaticShadowPage of
// src/render/shadow-cache.js): detail by the map's texels for what the
// page keeps, the eye's detail while the map is redrawn every frame (the
// eye is moving: its detail is the cheaper), and no cut while the page
// only draws its movers. The host invalidates the page when `sunStale`
// says the scene changed since the cut it holds (keepPage).
export const pagedSun=page=>page?{texels:page.pass==='static'?page.shadow.mapSize.height:0,cut:page.pass!=='moving'}:{}
// Call the result once a frame: it invalidates the page when a scene
// changed after the sun's cut the page was drawn from, once the scenes
// have been still for `quiet` frames (pages arrive in bursts; redrawing
// the page for each would be the cost the page exists to avoid).
export function keepPage(page,dags,{quiet=15}={}){
  let last=-1,still=0
  return ()=>{
    if(!page)return false
    const now=dags.reduce((sum,dag)=>sum+(dag.sunChanges??dag.scene?.revision??0),0)
    still=now===last?still+1:0
    last=now
    if(still<quiet||!page.valid||!dags.some(dag=>dag.sunStale))return false
    page.invalidate()
    return true
  }
}

// What the cook takes for each geometry, its vertices numbered through
// `table` (sourceTables); `breathe` as above.
const INPUT_STEP=1<<17
export async function cookInputs(geometries,table,breathe){
  const out=[]
  for(let j=0;j<geometries.length;j++){
    const g=geometries[j],position=g.attributes.position,count=position.count,base=table.bases[j]
    const n=g.index?g.index.count:count-count%3,indices=new Uint32Array(n),from=g.index?.array
    // A large geometry a piece at a time: these two copies are 0.2 s for two million triangles.
    for(let at=0;at<n;at+=INPUT_STEP){
      const end=Math.min(n,at+INPUT_STEP)
      if(from?.subarray)indices.set(from.subarray(at,end),at)
      else for(let i=at;i<end;i++)indices[i]=from?from[i]:i
      await breathe()
    }
    const uvs=new Float32Array(count*2)
    for(let at=0;at<count;at+=INPUT_STEP){
      for(let i=at,end=Math.min(count,at+INPUT_STEP);i<end;i++){uvs[i*2]=(base+i)&0xffff;uvs[i*2+1]=(base+i)>>>16}
      await breathe()
    }
    out.push({positions:floats(position,3),normals:g.attributes.normal?floats(g.attributes.normal,3):null,uvs,indices})
  }
  return out
}
const floats=(attribute,size)=>{
  if(!attribute.isInterleavedBufferAttribute&&attribute.array instanceof Float32Array&&attribute.itemSize===size&&!attribute.normalized)
    return attribute.array.subarray(0,attribute.count*size)
  return valuesOf(attribute,size)
}

// Every static mesh under `root` as input for the cook (src/scene/cook.js):
// one entry per distinct geometry and material assignment, an instance per
// placement (each matrix of an InstancedMesh is one), and the materials in
// slot order. Skinned and morphed meshes are left to Three.
export function collectMeshes(root,{skip}={}){
  root.updateMatrixWorld(true)
  const meshes=[],instances=[],materials=[],slots=new Map(),known=new Map(),sources=[]
  const slot=m=>{
    if(!slots.has(m)){slots.set(m,materials.length);materials.push(m)}
    return slots.get(m)
  }
  const local=new T.Matrix4()
  root.traverse(o=>{
    const g=o.geometry
    if(!o.isMesh||unsupportedSource(o)||skip?.(o))return
    const list=Array.isArray(o.material)?o.material.map(slot):[slot(o.material)]
    const key=g.uuid+':'+list.join(',')
    if(!known.has(key)){
      const position=g.attributes.position,total=g.index?g.index.count:position.count
      const start=Math.min(total,g.drawRange.start),count=Math.min(total-start,g.drawRange.count)
      const first=start-start%3,triangles=Math.floor((start+count-first)/3)
      const indices=new Uint32Array(triangles*3)
      for(let i=0;i<indices.length;i++)indices[i]=g.index?g.index.getX(first+i):first+i
      // Groups give each range a material; what no group covers takes the first.
      const per=new Uint32Array(triangles).fill(list[0])
      if(Array.isArray(o.material))for(const group of g.groups){
        const a=Math.max(0,Math.floor((group.start-first)/3)),b=Math.min(triangles,Math.ceil((group.start+group.count-first)/3))
        if(list[group.materialIndex]!==undefined)per.fill(list[group.materialIndex],a,b)
      }
      known.set(key,meshes.length)
      meshes.push({positions:floats(position,3),normals:g.attributes.normal?floats(g.attributes.normal,3):null,
        uvs:g.attributes.uv?floats(g.attributes.uv,2):null,indices,materials:per})
    }
    const mesh=known.get(key)
    sources.push(o)
    if(o.isInstancedMesh)for(let i=0;i<o.count;i++){
      o.getMatrixAt(i,local)
      instances.push({mesh,matrix:local.premultiply(o.matrixWorld).elements.slice()})
    }else instances.push({mesh,matrix:o.matrixWorld.elements.slice()})
  })
  return {meshes,instances,materials,sources}
}

// Three materials as the scene's flat table: albedo and roughness,
// emissive and a spare. Colours are already in the working space.
export function materialTable(materials){
  const out=new Float32Array(Math.max(1,materials.length)*8)
  materials.forEach((m,i)=>{
    const c=m.color??{r:.6,g:.6,b:.6},e=m.emissive??{r:0,g:0,b:0},k=m.emissiveIntensity??1
    out.set([c.r,c.g,c.b,m.roughness??1,e.r*k,e.g*k,e.b*k,0],i*8)
  })
  return out
}

// An imported object as cluster DAG meshes, cooked now. Returns what
// dagObjects returns, with the GPU scene, what was collected (hide or
// remove `found.sources` yourself) and the cook time.
export async function dagFromObject(renderer,root,{cook=cookMeshes,table=materialTable,skip,field,core,progress,slice=0,...options}={}){
  const found=collectMeshes(root,{skip}),start=performance.now()
  const cooked=await cook(found.meshes,{field,core,progress})
  const cookMs=performance.now()-start
  const scene=await cookedScene(renderer.backend.device,cooked,found.instances,{slice})
  return Object.assign(dagObjects(renderer,scene,{...options,materials:table(found.materials)}),
    {scene,found,cooked,cookMs,coreMs:cooked.reduce((s,c)=>s+(c.ms??0),0),fieldMs:cooked.reduce((s,c)=>s+(c.fieldMs??0),0)})
}

// One static Three mesh through the cluster DAG with its own material:
// cooked now with its vertices numbered, drawn where it stands. The
// source keeps its vertex buffers and stays in the scene for the caller
// to hide from the views these objects are selected for.
export async function dagFromMesh(renderer,source,{cook=cookMeshes,core,progress,slice=0,...options}={}){
  source.updateMatrixWorld(true)
  const g=source.geometry,position=g.attributes.position,start=performance.now()
  const indices=g.index?Uint32Array.from(g.index.array):Uint32Array.from({length:position.count-position.count%3},(_,i)=>i)
  const cooked=await cook([{positions:floats(position,3),normals:g.attributes.normal?floats(g.attributes.normal,3):null,uvs:sourceUvs(position.count),indices}],{core,progress})
  const cookMs=performance.now()-start,matrix=source.matrixWorld.elements.slice()
  const scene=await cookedScene(renderer.backend.device,cooked,[{mesh:0,matrix}],{slice})
  const table=sourceTable(g)
  return Object.assign(dagObjects(renderer,scene,{name:source.name||'mesh',...options,through:{material:source.material,table,matrix}}),
    {scene,cooked,cookMs,coreMs:cooked[0].ms??0,builder:cooked[0].builder??'rust',triangles:indices.length/3,tableBytes:table.data.byteLength})
}

// Any static Three subtree (a loaded GLB's scene, a level) through the
// cluster DAG with its own materials: one scene, one cut, an object a
// material. Meshes that share a geometry become instances of one cooked
// mesh, an InstancedMesh one instance a placement, and each distinct
// material a bin, so textures, normal maps and alpha tests draw exactly
// as the source did. What it cannot take is left alone and listed in
// `skipped`: skinned and morphed meshes, material arrays, transparent
// materials (they need sorting, which a cut does not give), instance
// colours, and whatever `accept(mesh)` refuses. `sources` are the meshes
// it took over; the caller hides them in the passes the DAG draws.
// Normals are turned by the matrix rows: exact under rotation and uniform
// scale, approximate under a sheared or unevenly scaled node.
// `reach(mesh)` gives a geometry its cull distance (0: none).
// `shadow(mesh)` false keeps a mesh's instances out of caster views
// (a host passes o=>o.castShadow; by default everything casts).
export function sceneSources(root,{accept=()=>true,reach=()=>0,shadow=()=>true}={}){
  root.updateMatrixWorld(true)
  const geometries=[],materials=[],reaches=[],instances=[],sources=[],skipped=[],placedMatrix=new T.Matrix4()
  let triangles=0,placed=0
  root.traverse(o=>{
    if(!o.isMesh)return
    const m=o.material,g=o.geometry
    if(unsupportedSource(o)||Array.isArray(m)||m.transparent||!accept(o)||
      (!materials.includes(m)&&materials.length===MAX_BINS)||(!geometries.includes(g)&&geometries.length===MAX_MESHES)){skipped.push(o);return}
    if(!geometries.includes(g)){geometries.push(g);reaches.push(reach(o));triangles+=(g.index?g.index.count:g.attributes.position.count)/3}
    if(!materials.includes(m))materials.push(m)
    const mesh=geometries.indexOf(g),bin=materials.indexOf(m),each=(g.index?g.index.count:g.attributes.position.count)/3
    for(let i=0,n=o.isInstancedMesh?o.count:1;i<n;i++){
      if(o.isInstancedMesh){o.getMatrixAt(i,placedMatrix);placedMatrix.premultiply(o.matrixWorld)}else placedMatrix.copy(o.matrixWorld)
      instances.push({mesh,bin,matrix:placedMatrix.elements.slice(),flags:shadow(o)?0:NO_SHADOW})
      placed+=each
    }
    sources.push(o)
  })
  return {geometries,materials,reaches,instances,sources,skipped,triangles,placed}
}
export async function dagFromScene(renderer,root,{cook=cookMeshes,core,progress,slice=0,accept,reach,shadow,...options}={}){
  const start=performance.now()
  const {geometries,materials,reaches,instances,sources,skipped,triangles,placed}=sceneSources(root,{accept,reach,shadow})
  if(!geometries.length)return {group:null,sources,skipped,materials,triangles:0,placed:0,instances:0}
  const breathe=breather(slice),table=await sourceTablesPaced(geometries,breathe)
  const cooked=await cook(await cookInputs(geometries,table,breathe),{core,progress})
  const cookMs=performance.now()-start,binned=materials.length>1
  const scene=await cookedScene(renderer.backend.device,cooked,instances,{bins:binned?materials.length:0,reach:reaches,slice})
  const classes=binned?binClasses(cooked,instances.map(n=>({mesh:n.mesh,bin:n.bin??0,instances:1})),materials.length,options):null
  return Object.assign(dagObjects(renderer,scene,{name:root.name||'scene',...options,classes,
    through:{material:materials[0],materials:binned?materials:null,table,matrix:new T.Matrix4().elements,placed:true}}),
    {scene,cooked,materials,sources,skipped,cookMs,coreMs:cooked.reduce((s,c)=>s+(c.ms??0),0),builder:cooked[0]?.builder??'rust',triangles,placed,instances:instances.length,
      tableBytes:table.data.byteLength})
}

// A size class is an object of its own when it spares a bin this many
// vertices (about a thousand whole clusters): see `worth` of classMaps.
export const CLASS_WORTH=2**17
// classMaps of dag.js for cooked meshes: uses = [{mesh, bin, instances}].
// options.small off: everything as whole clusters; options.classShare:
// the share of a bin's clusters under which a class folds into a larger;
// options.classWorth: the vertices a class must spare (0: any).
export function binClasses(cooked,uses,bins,{small=false,classShare,classWorth=CLASS_WORTH}={}){
  const counts=cooked.map(({hierarchy})=>{
    const dag=readDag(hierarchy)
    return Array.from({length:dag.count},(_,i)=>dag.clusters[i*CLUSTER_WORDS+21])
  })
  const total=new Map()
  for(const u of uses)total.set(u.mesh+':'+u.bin,(total.get(u.mesh+':'+u.bin)??0)+u.instances)
  return classMaps([...total].map(([key,instances])=>{const [mesh,bin]=key.split(':').map(Number);return {bin,instances,triangles:counts[mesh]}}),bins,
    {fold:small?true:'all',worth:classWorth,...(classShare!=null?{share:classShare}:{})})
}

// Many placements of a few geometries under one material that reads
// instanced attributes: one scene, one cut and one draw for all of them.
// shapes: [{geometry, matrices (Float32Array, sixteen floats a placement,
// world space), rows (Float32Array, `stride` floats a placement)}];
// layout: {name: {offset, size}} names the attributes within a row.
// `matrix` is the world matrix the source objects had; the material must
// place a vertex from its row exactly where matrices put it.
export async function dagFromInstances(renderer,shapes,{material,layout,stride,matrix=new T.Matrix4().elements,cook=cookMeshes,core,progress,slice=0,...options}={}){
  const start=performance.now(),breathe=breather(slice),table=await sourceTablesPaced(shapes.map(s=>s.geometry),breathe)
  let triangles=0,placed=0,total=0
  for(const s of shapes)total+=s.matrices.length/16
  // A shape may name its own material: each distinct one is a bin of the
  // one scene, drawn by its own objects from one cut. A shape's `reach` is
  // the distance from a view's eye past which its placements are not drawn.
  const materials=[...new Set(shapes.map(s=>s.material??material))],binned=materials.length>1||!material
  const rows=new Float32Array(Math.max(1,total*stride)),instances=[]
  const cooked=await cook(await cookInputs(shapes.map(s=>s.geometry),table,breathe),{core,progress})
  shapes.forEach((s,mesh)=>{
    const n=s.matrices.length/16,each=(s.geometry.index?s.geometry.index.count:s.geometry.attributes.position.count)/3
    if(s.rows.length!==n*stride)throw Error('A shape needs one row a placement')
    rows.set(s.rows,instances.length*stride)
    const bin=binned?materials.indexOf(s.material??material):0
    const flags=s.shadow===false?NO_SHADOW:0
    for(let i=0;i<n;i++)instances.push({mesh,matrix:s.matrices.subarray(i*16,i*16+16),bin,flags})
    triangles+=each;placed+=each*n
  })
  // A bin none of whose shapes casts a shadow needs no caster objects.
  const shadowless=materials.map((_,b)=>shapes.every(s=>(binned?materials.indexOf(s.material??material):0)!==b||s.shadow===false))
  const classes=binned?binClasses(cooked,shapes.map((s,mesh)=>({mesh,bin:materials.indexOf(s.material??material),instances:s.matrices.length/16})),materials.length,options):null
  const cookMs=performance.now()-start
  const scene=await cookedScene(renderer.backend.device,cooked,instances,{bins:binned?materials.length:0,reach:shapes.map(s=>s.reach??0),slice})
  return Object.assign(dagObjects(renderer,scene,{name:material?.name||'instances',...options,classes,
    through:{material,materials:binned?materials:null,table,matrix,rows:{data:rows,stride,layout},shadowless}}),
    {scene,cooked,materials,cookMs,coreMs:cooked.reduce((s,c)=>s+(c.ms??0),0),builder:cooked[0]?.builder??'rust',triangles,placed,instances:instances.length,
      tableBytes:table.data.byteLength+rows.byteLength})
}
