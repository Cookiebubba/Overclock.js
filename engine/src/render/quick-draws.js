import {DynamicDrawUsage,MaterialReferenceNode,Node,ReferenceNode} from "../../node_modules/three/build/three.webgpu.js"

// What a draw costs the page.
//
// Before each draw Three r187 finds what it knows of it through five maps,
// goes through some forty nodes, compares sixty numbers, ten textures and
// thirty states of its material with what the card has, and nearly always
// finds that nothing has changed. In a large world that takes ten times as
// long as handing the draw to WebGPU.
//
// Everything is still asked here, by the same rules and in the same order.
// What is saved is the looking up: a draw that was made before knows where
// its nodes, numbers, textures and buffers are, and a node that has already
// been told of this picture is not told again. As soon as something about a
// draw is new, Three does all of it, and this takes over with the next one.
//
// Most of what is left are reads of memory that other work has pushed out of the
// caches since the last frame. So what a material says is read where it stands:
// Three has a node for each of its numbers and textures, which copies it into a
// uniform, which is then compared. Here the material itself is compared, and of a
// copy that goes on following another material, that one.
const DRAWS=Symbol('draws'),NODES=Symbol('nodes'),NUMBERS=Symbol('numbers'),SEEN=Symbol('seen')

// copy: a material that looks up each of `keys` (names of properties) at the
// material `of` whenever it is asked (../virtual/nodes.js).
const followed=new WeakMap()
export const follows=(copy,of,keys)=>{followed.set(copy,{of,keys})}
// Where to read this property of a material. (Three keeps some under a name with a
// line before it, and has a function that finds them there.)
function holderOf(m,key){
  for(let f=followed.get(m);f&&(f.keys.has(key)||f.keys.has('_'+key));f=followed.get(m))m=f.of
  return m
}

// The nodes of one shader and where Three notes when it has told them last.
// One whose notes hang on something else than itself is left to Three.
function nodesOf(state,frame){
  const known=(list,map)=>list.map(node=>({node,last:node.updateReference===Node.prototype.updateReference?frame._getMaps(map,node):null}))
  return state[NODES]??={before:known(state.updateBeforeNodes,frame.updateBeforeMap),during:known(state.updateNodes,frame.updateMap),after:state.updateAfterNodes.length>0,
    rows:state.nodeAttributes.filter(a=>a.node?.attribute).map(a=>a.node),passing:new Map(state.updateNodes.filter(passesOn).map(node=>[node.node,node]))}
}
// Does a node do nothing but pass a property of a material or an object on to the
// uniform or the texture that a shader reads?
const as=(node,Kind,...names)=>names.every(name=>node[name]===Kind.prototype[name])
const passesOn=node=>node instanceof ReferenceNode&&node.node&&node.count===null&&node.properties.length===1&&node.updateType==='object'&&
  as(node,ReferenceNode,'update','updateValue','getValueFromReference','getUpdateType')&&as(node,node instanceof MaterialReferenceNode?MaterialReferenceNode:ReferenceNode,'updateReference')
function sourceOf(node,ro){
  const [key]=node.properties,at=node instanceof MaterialReferenceNode?node.material??ro.material:node.object??ro.object
  return {at:at.isMaterial?holderOf(at,key):at,key}
}
const told=(last,type,frame)=>last!==null&&(type==='render'?last.renderId===frame.renderId:type==='frame'&&last.frameId===frame.frameId)

// The numbers in a block of uniforms, or null if it has any of a kind that
// is not known here.
const kinds=[['isNumberUniform',1],['isVector2Uniform',2],['isVector3Uniform',3],['isVector4Uniform',4],['isColorUniform',5],['isMatrix3Uniform',9],['isMatrix4Uniform',16]]
function numbersOf(block){
  if(block[NUMBERS]!==undefined)return block[NUMBERS]
  const list=block.uniforms.map(uniform=>({uniform,from:uniform.nodeUniform?.node,kind:kinds.find(([k])=>uniform[k])?.[1]??0}))
  return block[NUMBERS]=list.every(n=>n.kind&&n.from)?list:null
}
function differs(kind,o,v,a){
  switch(kind){
    case 1:return a[o]!==v
    case 2:return a[o]!==v.x||a[o+1]!==v.y
    case 3:return a[o]!==v.x||a[o+1]!==v.y||a[o+2]!==v.z
    case 4:return a[o]!==v.x||a[o+1]!==v.y||a[o+2]!==v.z||a[o+3]!==v.w
    case 5:return a[o]!==v.r||a[o+1]!==v.g||a[o+2]!==v.b
  }
  const e=v.elements
  if(kind===9)return a[o]!==e[0]||a[o+1]!==e[1]||a[o+2]!==e[2]||a[o+4]!==e[3]||a[o+5]!==e[4]||a[o+6]!==e[5]||a[o+8]!==e[6]||a[o+9]!==e[7]||a[o+10]!==e[8]
  for(let i=0;i<16;i++)if(a[o+i]!==e[i])return true
  return false
}

// Levels of a texture that Three makes anew when a shader has written it.
const kept=t=>t.isStorageTexture===true&&t.mipmapsAutoUpdate===true&&(t.generateMipmaps===true||t.mipmaps?.length>0)

// Everything that belongs to a draw and stays for as long as Three keeps it.
// What is the same for a whole picture (`shared`) is asked once a picture.
// `passed`: nodes whose whole work is done where their value is compared. A
// texture that is bound is read from its material (`from`), and so is its matrix.
function inputsOf(ro,{passing}){
  const blocks=[],textures=[],stores=[],passed=new Set()
  let odd=false
  const placed=new Map(),bindings=ro.getBindings().flatMap(group=>group.bindings),baseOf=({textureNode:t})=>t?.getBase?.()??t
  for(const b of bindings){
    const base=b.isSampler&&baseOf(b),node=passing.get(base)
    if(base?._matrixUniform)placed.set(base._matrixUniform,node?sourceOf(node,ro):{at:base,key:'value'})
  }
  for(const b of bindings){
    const shared=b.groupNode.updateType==='object'?null:b.groupNode
    if(b.isUniformBuffer){
      const all=b.isNodeUniformsGroup?numbersOf(b):null,numbers=all===null?null:[],direct=[]
      for(const n of all??[]){
        const node=passing.get(n.from),matrix=placed.has(n.from)
        if(shared!==null||!node&&!matrix){numbers.push(n);continue}
        passed.add(node??n.from)
        direct.push({...matrix?placed.get(n.from):sourceOf(node,ro),matrix,kind:n.kind,offset:n.uniform.offset,uniform:n.uniform,from:n.from})
      }
      blocks.push({block:b,shared,numbers,direct})
    }else if(b.isSampler){
      if(!b.textureNode)odd=true
      const node=shared===null&&passing.get(baseOf(b))
      if(node)passed.add(node)
      textures.push({read:b,shared,from:node?sourceOf(node,ro):null})
    }else if(b.isStorageBuffer)stores.push({store:b,shared,attribute:null,version:-1,data:null})
    else odd=true
  }
  return {blocks,textures,stores,odd,passed}
}

// Is a pipeline made for these states still the right one? `d` is what Three
// noted when it made it (WebGPUBackend.needsRenderUpdate asks the same), or
// what was noted of the material that its own follows. (What kind of lines or triangles
// it draws hangs on the object and the index, which are what they were.)
const statesOf=m=>({transparent:m.transparent,blending:m.blending,premultipliedAlpha:m.premultipliedAlpha,
  blendSrc:m.blendSrc,blendDst:m.blendDst,blendEquation:m.blendEquation,
  blendSrcAlpha:m.blendSrcAlpha,blendDstAlpha:m.blendDstAlpha,blendEquationAlpha:m.blendEquationAlpha,
  colorWrite:m.colorWrite,depthWrite:m.depthWrite,depthTest:m.depthTest,depthFunc:m.depthFunc,
  stencilWrite:m.stencilWrite,stencilFunc:m.stencilFunc,
  stencilFail:m.stencilFail,stencilZFail:m.stencilZFail,stencilZPass:m.stencilZPass,
  stencilFuncMask:m.stencilFuncMask,stencilWriteMask:m.stencilWriteMask,
  polygonOffset:m.polygonOffset,polygonOffsetFactor:m.polygonOffsetFactor,polygonOffsetUnits:m.polygonOffsetUnits,
  side:m.side,alphaToCoverage:m.alphaToCoverage})
const alike=(d,m)=>d.transparent===m.transparent&&d.blending===m.blending&&d.premultipliedAlpha===m.premultipliedAlpha&&
  d.blendSrc===m.blendSrc&&d.blendDst===m.blendDst&&d.blendEquation===m.blendEquation&&
  d.blendSrcAlpha===m.blendSrcAlpha&&d.blendDstAlpha===m.blendDstAlpha&&d.blendEquationAlpha===m.blendEquationAlpha&&
  d.colorWrite===m.colorWrite&&d.depthWrite===m.depthWrite&&d.depthTest===m.depthTest&&d.depthFunc===m.depthFunc&&
  d.stencilWrite===m.stencilWrite&&d.stencilFunc===m.stencilFunc&&
  d.stencilFail===m.stencilFail&&d.stencilZFail===m.stencilZFail&&d.stencilZPass===m.stencilZPass&&
  d.stencilFuncMask===m.stencilFuncMask&&d.stencilWriteMask===m.stencilWriteMask&&
  d.polygonOffset===m.polygonOffset&&d.polygonOffsetFactor===m.polygonOffsetFactor&&d.polygonOffsetUnits===m.polygonOffsetUnits&&
  d.side===m.side&&d.alphaToCoverage===m.alphaToCoverage
function fits({made:d,of,at,was,mine},ro,target){
  const {material:m,object:o}=ro
  if(d.material!==m||d.materialVersion!==of.version||!alike(was??d,at))return false
  for(let i=0;i<mine.length;i++)if(d[mine[i]]!==m[mine[i]])return false
  return d.sampleCount===target.sampleCount&&d.colorSpace===target.colorSpace&&
    d.colorFormat===target.colorFormat&&d.depthStencilFormat===target.depthStencilFormat&&
    d.frontFaceCW===(o.isMesh===true&&o.matrixWorld.determinantAffine()<0)&&
    d.geometryVersion===ro.geometryVersion&&d.clippingContextCacheKey===ro.clippingContextCacheKey
}

// A way of drawing an object that was not used for so many pictures (sun
// maps and mirrors count as well) is forgotten with its materials.
const FORGET=20000

const hooked=new WeakMap()
export const quickDrawsOf=renderer=>hooked.get(renderer)??null

// Returns {stats, stop}. The counts are of draws since the start: those that
// Three had to look at, and the others.
export function quickDraws(renderer){
  if(hooked.has(renderer))return hooked.get(renderer)
  const {backend,_objects:objects,_nodes:nodes,_geometries:geometries,_bindings:bindings,_pipelines:pipelines,info}=renderer
  if(!backend?.isWebGPUBackend||!objects?.get||!nodes?.getNodeFrameForRender||!bindings?._update||!pipelines?._needsRenderUpdate)return null
  const {attributes}=geometries,three=renderer._renderObjectDirect,own=Object.hasOwn(renderer,'_renderObjectDirect')
  const stats={quick:0,whole:0}

  // What Three's key of a draw is made of besides the draw (getDynamicCacheKey):
  // the same for all draws of a picture.
  const place={calls:-1,scene:null,lights:null,mrt:undefined,key:0}
  function placeOf(scene,lights){
    const {calls}=info,mrt=renderer.getMRT()
    if(place.calls!==calls||place.scene!==scene||place.lights!==lights||place.mrt!==mrt){
      place.key=nodes.getCacheKey(scene,lights)
      place.calls=calls;place.scene=scene;place.lights=lights;place.mrt=mrt
    }
    return place.key
  }
  const targets=new WeakMap()
  function targetOf(context){
    let t=targets.get(context)
    if(!t)targets.set(context,t={utils:backend.utils,calls:-1})
    if(t.calls!==info.calls){
      const {utils}=t
      t.calls=info.calls
      t.sampleCount=utils.getSampleCountRenderContext(context)
      t.colorSpace=utils.getCurrentColorSpace(context)
      t.colorFormat=utils.getCurrentColorFormat(context)
      t.depthStencilFormat=utils.getCurrentDepthStencilFormat(context)
    }
    return t
  }

  function find(object,material,context,lights,source,passId){
    const list=object[DRAWS]
    if(list)for(let i=0;i<list.length;i++){
      const d=list[i],{ro}=d
      if(ro.context===context&&ro.material===material&&ro.lightsNode===lights&&ro._sourceMaterial===source&&d.passId===passId)return d
    }
    return null
  }
  // Is it the draw it was, as far as Three's own keys tell?
  function same(d,object,material,scene,camera,lights,source,clipping){
    const {ro}=d,{geometry}=object
    if(!d.whole||ro.version!==d.of.version||ro.sourceMaterialVersion!==(source!==null?source.version:0)||ro.geometry!==geometry||ro.scene!==scene)return false
    if(clipping!==ro.clippingContext||clipping!==null&&clipping.cacheKey!==ro.clippingContextCacheKey)return false
    if(d.receive!==object.receiveShadow||d.context!==renderer.contextNode||d.contextVersion!==d.context.version||d.cameras!==(camera.isArrayCamera?camera.cameras.length:0))return false
    if(!d.casts&&d.place!==placeOf(scene,lights))return false
    const {names,rows,given}=d
    for(let i=0;i<names.length;i++)if(geometry.attributes[names[i]]!==rows[i])return false
    for(let i=0;i<given.length;i++)if(given[i].node.getObjectAttribute(object)!==given[i].attribute)return false
    return geometry.index===d.index&&geometry.indirect===d.indirect&&d.wires.wireframe!==true
  }
  // Are all buffers there, and as they were?
  function held(d){
    const {buffers}=d,gone=d.gone!==attributes.disposeVersion
    for(let i=0;i<buffers.length;i++){
      const b=buffers[i],a=b.attribute
      if(a.version!==b.version||a.usage===DynamicDrawUsage||gone&&attributes.data.get(a)!==b.data)return false
    }
    return true
  }
  function buffersOf(ro){
    const {geometry}=ro,own=new Set(ro.getAttributes().map(a=>backend.getBufferAttribute(a)))
    if(geometry.index)own.add(geometry.index)
    if(geometry.indirect)own.add(geometry.indirect)
    return own
  }
  // Three brings a buffer up to date when a picture first draws from it, and
  // leaves what changes after that for the next one: a draw that was written
  // down with the old count must not find the new rows. The draws made here in
  // this picture count for that as well.
  const made=[]
  let picture=-1
  function refresh(ro){
    if(picture===info.render.calls)for(const a of buffersOf(ro))
      if((a.version!==attributes.data.get(a)?.version||a.usage===DynamicDrawUsage)&&made.some(d=>d.buffers.some(b=>b.attribute===a)))
        geometries.attributeCall.set(a,picture)
    geometries.updateForRender(ro)
  }
  // What the card has is noted, not what it was asked to have.
  function hold(d){
    d.buffers=[...buffersOf(d.ro)].map(attribute=>{
      const data=attributes.data.get(attribute)
      return {attribute,version:data?.version,data}
    })
    d.gone=attributes.disposeVersion
  }
  // Textures and storage that are bound, and the blocks of uniforms: what is
  // new in those goes to the card. False if something else has to be bound.
  function bound(d){
    const {inputs:{blocks,textures,stores}}=d
    for(let i=0;i<textures.length;i++){
      const {read,shared,from}=textures[i]
      if(shared!==null&&read[SEEN]===shared.version)continue
      const t=from===null?read.textureNode.value:from.at[from.key]
      if(read._texture!==t||read.version!==t.version||kept(t))return false
      if(shared!==null)read[SEEN]=shared.version
    }
    const gone=d.goneStores!==attributes.disposeVersion
    for(let i=0;i<stores.length;i++){
      const s=stores[i],{store,shared}=s
      if(shared!==null&&store[SEEN]===shared.version)continue
      const a=store.attribute
      if(a!==s.attribute||a.version!==s.version||a.usage===DynamicDrawUsage||gone&&attributes.data.get(a)!==s.data)return false
      if(shared!==null)store[SEEN]=shared.version
    }
    if(gone)d.goneStores=attributes.disposeVersion
    for(let i=0;i<blocks.length;i++){
      const {block,shared,numbers,direct}=blocks[i]
      if(shared!==null){
        if(block[SEEN]===shared.version)continue
        block[SEEN]=shared.version
      }
      if(numbers===null){if(block.update())backend.updateBinding(block)}
      else{
        const values=block.values
        let changed=false
        for(let k=0;k<numbers.length;k++){
          const {uniform,from,kind}=numbers[k]
          if(differs(kind,uniform.offset,from.value,values)){block.updateByType(uniform);changed=true}
        }
        for(let k=0;k<direct.length;k++){
          const n=direct[k]
          let v=n.at[n.key]
          if(n.matrix){
            if(v.matrixAutoUpdate===true)v.updateMatrix()
            v=v.matrix
          }
          if(differs(n.kind,n.offset,v,values)){n.from.value=v;block.updateByType(n.uniform);changed=true}
        }
        if(changed)backend.updateBinding(block)
      }
      if(block.updateRanges.length>0)block.clearUpdateRanges()
    }
    return true
  }
  // Three asks about what a picture shares only once as well, and has to know
  // what was asked here.
  function rebind(ro){
    for(const group of ro.getBindings())for(const b of group.bindings){
      const {groupNode}=b
      if(groupNode.updateType==='object')continue
      if(b[SEEN]===groupNode.version)nodes.updateGroup(b)
      b[SEEN]=groupNode.version
    }
    bindings.updateForRender(ro)
  }
  function bind(d){
    for(const s of d.inputs.stores){
      s.attribute=backend.get(s.store).attribute
      s.data=s.attribute&&attributes.data.get(s.attribute)
      s.version=s.data?.version
    }
    d.goneStores=attributes.disposeVersion
  }

  function before(ro,list){
    for(let i=0;i<list.length;i++){
      const {node,last}=list[i],frame=nodes.nodeFrame
      if(!told(last,node.getUpdateBeforeType(frame),frame))nodes.getNodeFrameForRender(ro).updateBeforeNode(node)
    }
  }
  function during(ro,list){
    const frame=nodes.getNodeFrameForRender(ro)
    for(let i=0;i<list.length;i++){
      const {node,last}=list[i],type=node.getUpdateType(frame)
      if(type==='object'){node.updateReference(frame);node.update(frame)}
      else if(type!=='none'&&!told(last,type,frame))frame.updateNode(node)
    }
  }

  function direct(object,material,scene,camera,lights,group,clipping,passId){
    // (Three has just told it that its turn has come, placeInOrder.)
    if(object.isPlaceInOrder===true)return
    // What is written down for a bundle is Three's own affair.
    if(renderer._currentRenderBundle!==null)return three.call(renderer,object,material,scene,camera,lights,group,clipping,passId)
    const source=renderer._currentSourceMaterial,context=renderer._currentRenderContext
    let d=find(object,material,context,lights,source,passId)
    const quick=d!==null&&same(d,object,material,scene,camera,lights,source,clipping)
    const ro=quick?d.ro:objects.get(object,material,scene,camera,lights,context,clipping,passId)
    if(quick){ro.camera=camera;d.used=info.calls}
    ro.drawRange=object.geometry.drawRange
    ro.group=group
    const state=ro.getNodeBuilderState(),list=nodesOf(state,nodes.nodeFrame)
    before(ro,list.before)
    if(quick&&held(d)){
      if(picture!==info.render.calls){picture=info.render.calls;made.length=0}
      made.push(d)
    }else{
      refresh(ro)
      if(quick)hold(d)
    }
    during(ro,quick?d.during:list.during)
    if(!quick||d.inputs.odd||!bound(d)){
      if(quick){
        during(ro,d.passed)
        rebind(ro);bind(d)
      }else rebind(ro)
    }
    if(!quick||ro.pipeline!==d.pipeline||!fits(d,ro,targetOf(context))){
      pipelines.updateForRender(ro)
      if(!pipelines.isReady(ro)){if(d)d.whole=false;return}
      if(quick){d.pipeline=ro.pipeline;stand(d)}
    }
    backend.draw(ro,info)
    if(quick?d.after:list.after)nodes.updateAfter(ro)
    if(quick){stats.quick++;return}
    stats.whole++
    if(!d||d.ro!==ro)d=meet(object,ro,passId,list)
    const {geometry}=ro,names=Object.keys(ro.attributesId??{})
    // (What shows only its edges is always left to Three.)
    Object.assign(d,{whole:d.wires.wireframe!==true,used:info.calls,receive:object.receiveShadow,context:renderer.contextNode,contextVersion:renderer.contextNode.version,
      cameras:camera.isArrayCamera?camera.cameras.length:0,place:material.isShadowPassMaterial===true?0:placeOf(scene,lights),
      names,rows:names.map(k=>geometry.attributes[k]),given:list.rows.map(node=>({node,attribute:node.getObjectAttribute(object)})),index:geometry.index,indirect:geometry.indirect,pipeline:ro.pipeline,made:backend.get(ro)})
    hold(d)
    bind(d)
    stand(d)
  }
  // The states of the material that its own follows, as they are by now.
  function stand(d){if(d.at!==d.ro.material)d.was=statesOf(d.at)}
  // A draw seen for the first time. It goes with what Three keeps of it.
  function meet(object,ro,passId,{during,after}){
    const {material}=ro,state=ro.getNodeBuilderState(),inputs=inputsOf(ro,nodesOf(state,nodes.nodeFrame)),{passed}=inputs,frame=nodes.getNodeFrameForRender(ro)
    // Its version and its states are those of the material that it follows, but for
    // a few that it has for itself (`mine`).
    const of=holderOf(material,'version'),own=of===material?[]:Object.keys(statesOf(of)).filter(key=>holderOf(material,key)!==of),at=own.length>8?material:of
    const list=object[DRAWS]??=[],gone=ro.onDispose,d={ro,passId,whole:false,used:info.calls,inputs,of,at,was:null,mine:at===of?own:[],
      wires:holderOf(material,'wireframe'),casts:material.isShadowPassMaterial===true,
      during:during.filter(n=>!passed.has(n.node)),passed:during.filter(n=>passed.has(n.node)),
      // (Whether a node is told after a draw can hang on the object.)
      after:after&&state.updateAfterNodes.some(node=>node.getUpdateAfterType(frame)!=='none')}
    for(let i=list.length;i--;)if(info.calls-list[i].used>FORGET)list.splice(i,1)
    list.push(d)
    ro.onDispose=()=>{
      const i=list.indexOf(d)
      if(i>=0)list.splice(i,1)
      d.whole=false
      gone()
    }
    return d
  }
  renderer._renderObjectDirect=direct
  if(renderer._handleObjectFunction===three)renderer._handleObjectFunction=direct
  const hook={stats,stop(){
    if(own)renderer._renderObjectDirect=three
    else delete renderer._renderObjectDirect
    if(renderer._handleObjectFunction===direct)renderer._handleObjectFunction=three
    hooked.delete(renderer)
  }}
  hooked.set(renderer,hook)
  return hook
}
