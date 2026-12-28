import {BufferGeometry,DepthTexture,DoubleSide,EqualDepth,Float32BufferAttribute,FloatType,Group,HalfFloatType,LessEqualDepth,Matrix4,Mesh,
  MeshPhysicalMaterial,MeshPhysicalNodeMaterial,MeshStandardMaterial,MeshStandardNodeMaterial,NearestFilter,NoBlending,NodeMaterial,NormalBlending,Object3D,
  RedFormat,RenderTarget,RGFormat,RGBAIntegerFormat,Scene,StorageBufferAttribute,UnsignedIntType} from "../../node_modules/three/build/three.webgpu.js"
import {ambientOcclusion,diffuseColor,float,metalness,mrt,normalView,normalize,
  overrideNodes,positionGeometry,positionView,positionViewDirection,positionWorld,roughness,screenCoordinate,storage,
  textureLoad,uniform,uvec4,vec2,vec4,wgslFn} from "../../node_modules/three/build/three.tsl.js"
import {colourPass,compiling,inAnyPicture,onceListed,recordingPass} from './three-adapter.js'
import {ASKS,depthsSoFar} from './depth-ahead.js'
import {hasStandardMotion} from './history.js'
import {pixelRay} from './pixel-ray.js'
import {perRender} from './per-render.js'
import {isLeaf,leafMaterial} from './leaf.js'
import {litBlocks} from './lit-blocks.js'

// Light what is made of many small triangles once a pixel.
//
// A card shades in blocks of two by two pixels, separately for every triangle
// that touches the block. A needle or a petal is a pixel or two wide, so a
// plant is lit three to four times for each of its pixels that is seen. Before
// that all of its triangles are drawn once more, for their depth alone.
//
// Here such a surface is drawn a single time. It writes down what a light has
// to know: how far away it is, which way it faces and which way its triangle
// does, its colour, how rough it is and how open to the sky. The nearest one
// stays. Every pixel is then lit from that record, block by block where there is
// something to light. Any number of materials share the shader that does it.
//
//   const lit=surfaceLight(renderer)
//   scene.add(lit.object)                       // the light, in the picture
//   if(!lit.takes(material))mesh.material=lit.record(material)
//   lit.scene.add(mesh)                         // the surface, in the record
//   lit.object.visible=!lit.fallback()          // in every view that is drawn
//   lit.refresh()                               // and once a frame
//
// What a material works out by itself, colour, relief, occlusion, holes, is
// worked out as before and with the same nodes. What it says to the light is
// kept in a table and may change at any time. A material with more to say than
// the table holds is drawn the ordinary way (recordFallback). One without nodes,
// as a loaded model brings it, is recorded as well.
//
// Objects that stand in a scene need nothing of this. `take(list,camera)`, called
// with all draws that Three has listed for a picture (takePart, `over`), moves those
// that the light can have into the record. None of them is changed: whoever looks
// at the scene without this light, a mirror or a map of the sun, finds each with
// its own material. So all ordinary surfaces of a scene share one long shader as
// well, where each material had a copy of its own before.

// R32F, RGBA16F, RGBA32U, RG16F: 36 bytes a pixel with the depth.
const names=['eye','colour','record','velocity'],BYTES=36,ROOM=1024,FULL='Too many materials for one light'
const LEAF=0x8000,NO_PLANE='0x80008000u'
const pack=wgslFn(`
fn packRecord(n: vec3f, dx: vec3f, dy: vec3f, rough: f32, metal: f32, open: f32, row: u32) -> vec4u {
  // Both directions folded onto a square. The plane of a triangle too small
  // to have one is left out: -32768 stands for nothing else.
  let c=cross(dx,dy);
  let sum=abs(c.x)+abs(c.y)+abs(c.z);
  let p=c/max(sum,1e-30);
  let m=n/max(abs(n.x)+abs(n.y)+abs(n.z),1e-30);
  let side=select(vec4f(-1),vec4f(1),vec4f(m.xy,p.xy)>=vec4f(0));
  let folded=(vec4f(1)-abs(vec4f(m.yx,p.yx)))*side;
  let plane=select(pack2x16snorm(select(p.xy,folded.zw,p.z<0.0)),${NO_PLANE},!(sum>0.0));
  return vec4u(pack2x16snorm(select(m.xy,folded.xy,m.z<0.0)),plane,
    pack2x16unorm(vec2f(rough,metal)),u32(round(saturate(open)*65535.0)) | (row << 16u));
}`)
const direction=wgslFn(`
fn recordDirection(packed: u32) -> vec3f {
  let p=unpack2x16snorm(packed);
  let z=1.0-abs(p.x)-abs(p.y);
  let q=select(p,(vec2f(1)-abs(p.yx))*select(vec2f(-1),vec2f(1),p>=vec2f(0)),z<0.0);
  return select(normalize(vec3f(q,z)),vec3f(0),packed==${NO_PLANE});
}`)

// What a material may not have, because the record has no room for it or the
// light would not know it. Everything that is worked out before the light, as
// colorNode, normalNode, aoNode, maskNode, positionNode, is as it was.
const alien=['outputNode','fragmentNode','vertexNode','depthNode','geometryNode','mrtNode','lightsNode','envNode','backdropNode','emissiveNode',
  'receivedShadowNode','receivedShadowPositionNode','receiverNormal','diffusionNode','irradianceSamplerNode','leafFilterNode','leafAxisA','leafAxisB','leafSpread',
  'specularColorNode','specularIntensityNode','iorNode','envMap','lightMap','emissiveMap','specularIntensityMap','specularColorMap',
  'useClearcoat','useSheen','useIridescence','useAnisotropy','useTransmission','useDispersion','useRetroreflection','useDiffuseRoughness']
// The last eight as a material without nodes has them.
const asNumbers=['clearcoat','sheen','iridescence','anisotropy','transmission','dispersion','retroreflectivity','diffuseRoughness']
// And what is on it beside all that Three gives a material, a light of its own for
// one: nobody here knows what it is for. (Where a surface is, is written down.)
const told=['skyBeyond','leafFilter','leafIndirect','reflectorNode','customProgramCacheKey','setupPosition','setupPositionView','setupModelViewProjection','setupVertex']
let threes=null
function strange(m){
  threes??=new Set([...told,...alien,...[...ordinary].flatMap(Kind=>Object.keys(new Kind()))])
  return Object.keys(m).find(key=>!threes.has(key)&&m[key]!=null&&m[key]!==false&&!/^_|^is[A-Z]/.test(key))
}
// A material without nodes, as a loaded model brings it, is one of these too. Three
// makes the node material of its kind out of it for every shader it writes.
const ordinary=new Set([MeshStandardNodeMaterial,MeshPhysicalNodeMaterial,MeshStandardMaterial,MeshPhysicalMaterial])
const glows=m=>m.emissive?.isColor&&m.emissiveIntensity>0&&m.emissive.r+m.emissive.g+m.emissive.b>0
export function recordFallback(m,twin=false){
  if(!isLeaf(m)&&!ordinary.has(m.constructor))return 'Lit in a way of its own'
  if(m.transparent||m.wireframe||m.isNodeMaterial&&!m.lights||!m.fog||!m.colorWrite||!m.depthWrite&&twin!==true)return 'Not an ordinary solid surface'
  const more=alien.find(key=>m[key])??(m.isNodeMaterial?null:asNumbers.find(key=>m[key]>0))??strange(m)
  if(more)return 'The light does not know its '+more
  if(glows(m))return 'It glows'
  if(m.specularColor&&m.specularColor.getHex()!==0xffffff)return 'The light does not know its specularColor'
  if(m.leafIndirect?.isNode)return 'The light does not know its leafIndirect'
  // How the light around it is read is a matter of the shader: leaves from
  // filtered probes, everything else from the nearest ones.
  if((m.userData.irradianceFilter==='linear')!==isLeaf(m))return 'It reads the light around it in another way'
  return null
}

// Does its depth and nothing else decide where a surface shows? twin: that depth
// is laid down by an object of its own before (merged-draw.js).
const plainDepth=(m,twin)=>m.depthTest&&(m.depthFunc===LessEqualDepth&&m.depthWrite||!!twin&&m.depthFunc===EqualDepth)&&!m.polygonOffset&&!m.stencilWrite&&
  !m.clippingPlanes?.length&&(m.blending===NormalBlending||m.blending===NoBlending)&&!m.alphaToCoverage&&
  (!m.contextNode||!!m.contextNode.isContextNode&&Object.keys(m.contextNode.value).every(k=>k==='invariant'))
// Nothing is done right before or after it is drawn that has to do with the picture
// it stands in.
const usual=new Set([Object3D.prototype.onBeforeRender,Object3D.prototype.onAfterRender])
const quiet=o=>[o.onBeforeRender,o.onAfterRender].every(f=>usual.has(f)||inAnyPicture.has(f))

// Why the pass being drawn cannot be lit this way, or null.
export function lightFallback(renderer){
  const target=renderer.getRenderTarget(),output=renderer.getMRT(),{backend}=renderer
  if(!backend.isWebGPUBackend)return 'Expected WebGPU'
  const {limits}=backend.device
  if(!(limits.maxColorAttachmentBytesPerSample>=32&&limits.maxSampledTexturesPerShaderStage>=24))return 'The record exceeds device limits'
  if(renderer.sortObjects===false)return 'Expected opaque depth order'
  if(renderer.getRenderObjectFunction?.())return 'A pass that says itself how things are drawn'
  if(renderer.reversedDepthBuffer||renderer.logarithmicDepthBuffer)return 'Alternate depth projection'
  // (Then Three asks for places from the object that is drawn, and this light is none.)
  if(renderer.highPrecision)return 'Matrices at the precision of the page'
  if(!target?.isRenderTarget||!target.depthBuffer||target.samples||target.isCubeRenderTarget||
      renderer.getActiveMipmapLevel?.())return 'Expected a single-sampled depth target'
  if(!hasStandardMotion(output)||!output.has('output')||Object.keys(output.outputNodes).length!==2)return 'Expected colour and motion'
  const {viewport:v,width,height}=target
  if(v&&(v.x||v.y||v.z!==width||v.w!==height)||target.scissorTest)return 'Expected a full viewport'
  return null
}

function recordTarget(){
  const target=new RenderTarget(1,1,{count:names.length,type:HalfFloatType,magFilter:NearestFilter,minFilter:NearestFilter,depthTexture:new DepthTexture(1,1)})
  target.textures.forEach((t,i)=>{t.name=names[i]})
  const [eye,,record,velocity]=target.textures
  eye.type=FloatType;eye.format=RedFormat
  record.type=UnsignedIntType;record.format=RGBAIntegerFormat
  velocity.format=RGFormat
  return target
}

// Out of the eye into the world. Not the camera's own matrix: Three leaves a scale
// above a camera out of what it draws with, and then the two are no longer inverse.
const eyeWorld=perRender(new Matrix4()).onRenderUpdate(({camera},{value})=>{value.copy(camera.matrixWorldInverse).invert()})

// name: for whoever looks at the draws of a frame. before(camera): called
// right before the record of a view is drawn, to show what belongs into it.
// blocks: one light for leaves and everything else, and only for the blocks of
// the picture that hold some of it (lit-blocks.js). Without: one for each of the
// two, each a triangle over the whole picture. behind: whatever has been drawn before
// it in the same picture hides what lies behind (depth-ahead.js).
export function surfaceLight(renderer,{name='surfaces',before=null,blocks:listed=true,behind=true}={}){
  const target=recordTarget(),scene=new Scene(),object=new Group()
  scene.name=object.name=name+' lit once a pixel'
  object.visible=false
  // One row a material: what passes through it, how much of that comes from
  // the light around it, how far the picture's own light is trusted, and how
  // it shines.
  const rows=new Float32Array(ROOM*8),table=new StorageBufferAttribute(rows,4),records=new Map(),free=[]
  let used=0,layout=null,motion=null,bytes=0,edition=0,there=[false,false]
  const at=screenCoordinate.xy,read=t=>textureLoad(t,at)
  // The depth may be that of something else. The eye's distance is below zero
  // wherever one of these was drawn, and nowhere else.
  const [eye,colour,record,velocity]=target.textures.map(read),z=read(target.depthTexture).x,here=eye.x.lessThan(0)
  const view=pixelRay().mul(eye.x),world=eyeWorld.mul(vec4(view,1)).xyz
  const row=record.w.shiftRight(16),values=storage(table,'vec4',ROOM*2).toReadOnly()
  const own=k=>values.element(row.bitAnd(LEAF-1).mul(2).add(k))
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3))
  const vertexNode=vec4(positionGeometry.xy,0,1),blocks=listed?litBlocks(renderer,{name}):null
  function whole(material,order,shape=geometry){
    const mesh=new Mesh(shape,material)
    mesh.name=material.name
    mesh.frustumCulled=false
    mesh.userData={noField:true,noDag:true,noMerge:true}
    mesh.raycast=()=>{}
    mesh.renderOrder=order
    object.add(mesh)
    return mesh
  }
  // Its depth first, so that nothing behind it is lit.
  const depth=new NodeMaterial()
  depth.name=name+' light:depth'
  depth.lights=depth.fog=depth.colorWrite=false
  Object.assign(depth,{vertexNode,depthNode:z,maskNode:here,mrtNode:mrt({velocity:vec4(0)})})
  const twin=whole(depth,ASKS)
  twin.userData.depthOnly=true

  // Leaves let light through and take the light around them from filtered
  // probes. Everything else does neither. A light for both does both: nothing
  // comes through what has nothing in its row, and a filter between two probes
  // gives what the eight around a place do.
  const LEAVES=1,SOLIDS=0,BOTH=2
  function light(kind){
    const leaf=kind!==SOLIDS,material=leaf?leafMaterial(new MeshPhysicalMaterial({ior:1.5}),{filter:[1,1,1],indirect:true}):new MeshPhysicalNodeMaterial({ior:1.5})
    const first=own(0),second=own(1)
    material.name=name+' light'+(leaf?'':' of solids')
    material.side=DoubleSide
    material.contextNode=overrideNodes([[positionWorld,world],[positionView,view],[positionViewDirection,normalize(view.negate())]],null,'fragment')
    Object.assign(material,{vertexNode:blocks?.corner??vertexNode,depthNode:z,maskNode:kind===BOTH?here:here.and(row.shiftRight(15).equal(kind)),colorNode:colour.rgb,aoNode:colour.a,
      normalNode:direction({packed:record.x}),receiverNormal:eyeWorld.mul(vec4(direction({packed:record.y}),0)).xyz,
      roughnessNode:record.z.bitAnd(0xffff).toFloat().div(65535),metalnessNode:record.z.shiftRight(16).toFloat().div(65535),
      specularIntensityNode:second.y,iorNode:second.z,skyBeyond:record.w.bitAnd(0xffff).toFloat().div(65535),
      ...(leaf?{leafFilterNode:first.xyz,leafIndirect:first.w}:{}),screenWeightNode:second.x,
      mrtNode:mrt({velocity:vec4(velocity.xy,eye.x.negate(),0)})})
    if(leaf)material.userData.irradianceFilter='linear'
    const mesh=whole(material,0,blocks?.geometry)
    mesh.receiveShadow=true
    if(blocks)mesh.onBeforeRender=()=>blocks.planNow()
    return mesh
  }
  const lights=blocks?[light(BOTH)]:[light(SOLIDS),light(LEAVES)]
  // What is known to hide some of them, laid down before any of them is drawn: the
  // nearest of so many depths. A shader for each number of them.
  const fronts=[]
  function layDown(depths){
    for(const f of fronts)if(f)f.mesh.visible=false
    // Whoever has the shaders made for a first picture wants those for fewer, too.
    for(let n=compiling(renderer)?1:depths.length;n&&n<=depths.length;n++){
      const front=fronts[n]??=(()=>{
        const reads=depths.slice(0,n).map(read),m=new NodeMaterial()
        m.name=name+' what hides them'
        m.lights=m.fog=m.colorWrite=false
        Object.assign(m,{vertexNode,depthNode:reads.map(t=>t.x).reduce((a,b)=>a.min(b)),mrtNode:mrt({eye:float(0),colour:vec4(0),record:uvec4(0),velocity:vec2(0)})})
        const mesh=whole(m,-1e6)
        scene.add(mesh)
        return {mesh,reads}
      })()
      front.reads.forEach((t,k)=>{t.value=depths[k]})
      front.mesh.visible=true
    }
    return depths.length
  }
  let hiding=0

  // What the light has to know of a material that is no part of the record.
  function said(m,k){
    if(k<3)return m.leafFilter?m.leafFilter.toArray()[k]:0
    if(k===3)return m.leafIndirect===true?1:0
    if(k===4)return Math.min(1,Math.max(0,m.userData.irradianceScreenWeight??1))
    return k===5?m.specularIntensity??1:k===6?m.ior??1.5:0
  }
  // The material that writes the record for m. copy(material,own,fresh): how it is
  // made, for whoever wants it to go on following m; fresh() is a new node material
  // like m. cut: what decides about the holes, in place of the material's own test,
  // so that a hole is known before anything is worked out for it. `own`: more for
  // the copy alone.
  function put(m,{copy=(m,own,fresh)=>Object.assign(fresh(),own),cut=null,own:more={}}={}){
    // Whoever asks for a row by name goes before what is merely in the scene.
    if(!free.length&&used>=ROOM)for(const one of kept)evict(one)
    if(!free.length&&used>=ROOM)throw RangeError(FULL)
    const at=free.pop()??used++
    const number=uniform(at|(isLeaf(m)?LEAF:0),'uint')
    const made=copy(m,{lights:false,fog:false,...(cut?{_alphaTest:0,alphaTestNode:null,maskNode:cut}:{}),
      aoNode:m.aoNode??(m.aoMap?null:float(1)),
      mrtNode:mrt({record:pack({n:normalView,dx:positionView.dFdx(),dy:positionView.dFdy(),rough:roughness,metal:metalness,open:m.skyBeyond??float(1),row:number})}),...more},
    ()=>m.isNodeMaterial?m.clone():renderer.library.fromMaterial(m.clone()))
    made.name=name+' record:'+(m.name||m.uuid)
    records.set(made,{m,at})
    edition++
    return made
  }
  function forget(made){
    const r=records.get(made)
    if(!r)return
    records.delete(made)
    free.push(r.at)
    made.dispose()
    edition++
  }
  // Ordinary objects. Of every material: what records it, or why it cannot be.
  const known=new WeakMap(),kept=new Set(),taken=new WeakMap()
  let swept=0
  function drop(one){
    if(one.made)forget(one.made)
    one.made=null
    kept.delete(one)
  }
  const evict=one=>{drop(one);one.version=null}
  // ahead: for a draw that is yet to come.
  function ofMaterial(m,o,{may=null,copy,beside=null},ahead){
    let one=known.get(m)
    // (A lamp may be switched on, which no version tells.)
    const glow=glows(m)
    if(!one||one.version!==m.version||one.glow!==glow){
      if(!one){
        known.set(m,one={made:null,turning:false})
        const gone=()=>{drop(one);known.delete(m);m.removeEventListener('dispose',gone)}
        m.addEventListener('dispose',gone)
      }
      const why=recordFallback(m,true)??may?.(m,o)??(one.made||records.size<ROOM?null:FULL)
      // What can no longer be recorded needs a shader with a light of its own. Until
      // that is there it goes on as it was.
      if(why&&one.made&&beside&&!one.turning){
        one.turning=true
        beside(o).catch(()=>{}).then(()=>{one.turning=false;if(one.why)drop(one)})
      }
      Object.assign(one,{version:m.version,glow,why})
      if(why&&!one.turning)drop(one)
      else if(!why&&!one.made){one.made=put(m,{copy});kept.add(one)}
    }
    one.used=renderer.info.frame
    return ahead&&one.why?null:one.made
  }
  // What records this draw, or null for one that is to stay as it is.
  function writes({object:o,material:m,groupOrder,clippingContext:cuts},how,ahead=false){
    const own=o.userData.depthOnly?o.parent:o
    if(own!==o&&own?.userData.depthTwin!==o||!own.isMesh||!own.receiveShadow||own.occlusionTest||own.userData.virtual||!quiet(o)||own!==o&&!quiet(own)||
      // What is meant to come after others can lie in one plane with them.
      own.renderOrder>0||groupOrder>0||cuts?.unionPlanes.length||cuts?.intersectionPlanes.length)return null
    const its=own===o?m:own.material
    if(!its?.isMaterial||!plainDepth(its,!!own.userData.depthTwin))return null
    const made=ofMaterial(its,own,how,ahead)
    return made&&(own===o?made:m)
  }
  // From the draws that Three has listed for a picture of this camera into the
  // record that is drawn for it. may(material, object): why not, for whoever
  // knows more about them. copy: as for `record`. beside(object): compiles it as
  // Three draws it, beside the frames.
  function take(list,camera,how={}){
    let mine=taken.get(camera)
    if(!mine)taken.set(camera,mine={items:[],n:0})
    const {opaque}=list,before=edition,dark=object.children.filter(o=>!o.visible)
    let left=0,some=null
    mine.n=0
    for(const item of opaque){
      const material=writes(item,how)
      if(!material){opaque[left++]=item;continue}
      const to=mine.items[mine.n++]??={},{object,geometry,groupOrder,z,group,clippingContext}=item
      Object.assign(to,{object,geometry,material,groupOrder,z,group,clippingContext})
      some??=clippingContext
    }
    opaque.length=left
    // What has not been needed for a while makes room.
    const now=renderer.info.frame
    if(now-swept>256){
      swept=now
      for(const one of kept)if(now-one.used>1800)evict(one)
    }
    if(edition!==before){
      refresh()
      // Three has listed the lights before, those that had something to light.
      for(const o of dark)if(o.visible)list.push(o,o.geometry,o.material,0,0,null,some)
    }
    return mine.n
  }
  // The same for objects that are compiled before they come: only those that the
  // record takes, with what records them (true), or only the others (false).
  function sort(list,recorded,how={}){
    const {opaque}=list
    let left=0
    for(const item of opaque){
      const material=writes(item,how,true)
      if(!!material!==recorded)continue
      if(material)item.material=material
      opaque[left++]=item
    }
    opaque.length=left
    if(recorded)list.transparent.length=list.transparentDoublePass.length=list.bundles.length=0
  }
  // Which of them have changed what they say, and which kinds there are. Returns
  // those that the light can no longer light: the material glows by now, or it has
  // got something else that the light knows nothing of.
  function refresh(){
    let from=Infinity,to=0
    const kinds=[false,false],lost=[]
    for(const [made,r] of records){
      const {m,at}=r
      kinds[+isLeaf(m)]=true
      if(r.version!==m.version){r.version=m.version;r.alien=!!recordFallback(m,true)}
      if(r.alien||glows(m))lost.push(made)
      for(let k=0;k<8;k++){
        const v=Math.fround(said(m,k)),i=at*8+k
        if(rows[i]===v)continue
        rows[i]=v
        from=Math.min(from,i);to=Math.max(to,i+1)
      }
    }
    if(to){table.addUpdateRange(from,to-from);table.needsUpdate=true}
    // While shaders are being prepared for a first picture nobody knows yet
    // which kind comes, and the two are long.
    if(compiling(renderer))kinds.fill(true)
    there=kinds
    twin.visible=kinds[0]||kinds[1]
    lights.forEach((mesh,k)=>{mesh.visible=blocks?twin.visible:kinds[k]})
    return lost
  }
  function outputs(r){
    const now=r.getMRT().get('velocity')
    if(motion!==now){
      motion=now
      layout=mrt({eye:positionView.z,colour:vec4(diffuseColor.rgb,ambientOcclusion),record:vec4(0),velocity:motion.xy})
    }
    return layout
  }
  function fit(r){
    const {width,height}=r.getRenderTarget()
    target.setSize(width,height)
    bytes=width*height*BYTES
  }
  twin.onBeforeRender=(r,world,camera)=>{
    if(compiling(r)&&!recordingPass(r))return
    const into=outputs(r)
    fit(r)
    hiding=layDown(lit.behind?depthsSoFar(r,target):[])
    before?.(camera)
    const mine=taken.get(camera)
    colourPass(r,()=>{
      r.setRenderTarget(target)
      r.setMRT(into)
      const end=mine?.n?onceListed(r,scene,list=>{
        for(let i=0;i<mine.n;i++){
          const {object,geometry,material,groupOrder,z,group,clippingContext}=mine.items[i]
          list.push(object,geometry,material,groupOrder,z,group,clippingContext)
        }
      }):null
      try{r.render(scene,camera)}finally{
        end?.()
        for(;mine?.n>0;)Object.assign(mine.items[--mine.n],{object:null,geometry:null,material:null,group:null,clippingContext:null})
      }
    })
    blocks?.planLater(target)
  }
  // on: for whoever decides about a view, see `fallback`.
  const lit={on:true,behind,object,scene,target,table,lights,twin,takes:m=>recordFallback(m)??(records.size-kept.size<ROOM?null:FULL),
    record:put,forget,take,sort,refresh,fallback:()=>lightFallback(renderer),
    // Why an ordinary material is not recorded, null if it is, undefined for one
    // that has not been met.
    whyNot:m=>known.get(m)?.why,
    // What the draws into the record are made for, to compile them beside
    // the frames (compileFor). Ask while the picture is being drawn.
    into(){const mrt=outputs(renderer);fit(renderer);return {target,mrt,depth:true,stencil:false}},
    get bytes(){return bytes+(blocks?.bytes??0)},
    stats:()=>({materials:records.size,ordinary:kept.size,kinds:there.filter(Boolean).length,blocks:!!blocks,behind:hiding,megabytes:+(bytes/2**20).toFixed(1)}),
    dispose(){
      object.removeFromParent();scene.clear()
      for(const made of [...records.keys()])forget(made)
      for(const {material} of lights)material.dispose()
      for(const f of fronts)f?.mesh.material.dispose()
      depth.dispose();geometry.dispose();target.dispose();blocks?.dispose()
    }}
  return lit
}
