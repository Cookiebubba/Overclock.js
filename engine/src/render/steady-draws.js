// A draw that is the same as the last time is only drawn.
//
// Before each draw Three asks whether anything about it is another one than
// the last time (NodeMaterialObserver, r187). Where a picture has motion
// vectors, or a material a node of its own, its answer is always yes. Then it
// finds all values of the draw again, compares each with what its buffer
// holds, goes through everything that is bound, and compares thirty rules by
// which it is tested and blended. That is most of what a draw costs the
// processor.
//
// Here a draw is a row of numbers: the values of its material, its textures
// and lists with their versions, its rules. They are read where the nodes of
// its shader would read them. As long as they stay the same nothing is found,
// written or bound again.
//
// This is for draws that ask nothing of the object they are on, neither where
// it is nor where it has been: what an eye sees from there has to be said for
// a whole picture (`stands` in virtual/nodes.js). What feeds a shader is looked
// up once for all draws that share it. If there is something among it that
// this does not know, as a value that a game finds for each object, Three
// goes on as before.
import * as T from "../../node_modules/three/build/three.webgpu.js"
import {materialEnvIntensity,materialEnvRotation,materialRefractionRatio} from "../../node_modules/three/build/three.tsl.js"
import {drawState} from './three-adapter.js'

const {NONE,SHARED,FULL}=T.RenderObjectRefreshType,{OBJECT}=T.NodeUpdateType

// observer: what Three asks for one shader. originalOf(material): whose
// values it shows, for one that follows another.
export function steady(observer,originalOf=material=>material){
  const rows=new WeakMap()
  let plan,picture=-1,target=0
  observer.needsRefresh=(draw,frame)=>{
    const state=drawState(draw.renderer)
    state.same=null
    if(plan===undefined)plan=planOf(draw,frame)
    if(!plan||draw.bundle)return state.count(FULL)
    // What is said once for a picture is said with the first draw of a shader.
    // Only then is it known what values from elsewhere are now.
    const first=picture!==frame.renderId
    if(first){state.prepare(draw);picture=frame.renderId;target=state.targetOf(draw.context)}
    let row=rows.get(draw)
    if(!row)rows.set(draw,row={numbers:[],material:originalOf(draw.material),clipping:null,given:0,lost:0})
    const {material}=row,{index,indirect}=draw.geometry
    numbers=row.numbers;at=0;same=row.clipping===draw.clippingContextCacheKey;restless=false;levels=state.levels
    row.clipping=draw.clippingContextCacheKey
    // (Something has been given back since: was it one of its own?)
    gone=row.given!==state.given?state.gone:null;lost=0
    note(target);note(draw.geometryVersion)
    list(index);list(indirect)
    rulesOf(material)
    for(const {node,from,path,read} of plan.inputs){
      if(read)read(material,draw.scene)
      else if(!path)value(node.value)
      else{
        let v=from??material
        for(const key of path)v=v?.[key]
        value(v)
      }
    }
    if(numbers.length!==at){numbers.length=at;same=false}
    if(gone){
      if(row.lost!==lost)same=false
      row.lost=lost;row.given=state.given
    }
    if(!same||restless)return state.count(FULL)
    state.same=draw
    return state.count(first&&plan.after?SHARED:NONE)
  }
}

let numbers=null,at=0,same=true,restless=false,levels=null,gone=null,lost=0
function note(v){
  if(numbers[at]!==v){numbers[at]=v;same=false}
  at++
}
const NOTHING=Number.MIN_VALUE
function list(attribute){
  note(attribute?attribute.id:NOTHING)
  note(attribute?attribute.version:NOTHING)
  if(gone&&attribute)lost+=gone.get(attribute)??0
}
function value(v){
  if(typeof v==='number')note(v)
  else if(v===null||v===undefined)note(NOTHING)
  else if(v===true||v===false)note(v?1:0)
  else if(v.isColor){note(v.r);note(v.g);note(v.b)}
  else if(v.isTexture){
    note(v.id);note(v.version)
    if(gone)lost+=gone.get(v)??0
    if(v.isVideoTexture||v.isExternalTexture||v.isHTMLTexture||v.isStorageTexture&&levels(v))restless=true
  }else if(v.isBufferAttribute||v.isInterleavedBuffer)list(v)
  else if(v.isVector2){note(v.x);note(v.y)}
  else if(v.isVector3){note(v.x);note(v.y);note(v.z)}
  else if(v.isVector4||v.isQuaternion){note(v.x);note(v.y);note(v.z);note(v.w)}
  else if(v.elements)for(let i=0;i<v.elements.length;i++)note(v.elements[i])
  else restless=true
}
// Where a texture lies on a surface (TextureNode, the uniform for its matrix).
function layOf(t){
  if(!t)note(NOTHING)
  else if(!t.matrixAutoUpdate)value(t.matrix)
  else{note(t.offset.x);note(t.offset.y);note(t.repeat.x);note(t.repeat.y);note(t.rotation);note(t.center.x);note(t.center.y)}
}
// All that a pipeline goes by (WebGPUBackend.needsRenderUpdate).
function rulesOf(m){
  note(m.version)
  note(m.side);note(+m.transparent);note(m.blending);note(+m.premultipliedAlpha);note(+m.alphaToCoverage)
  if(m.blending===T.CustomBlending){note(m.blendSrc);note(m.blendDst);note(m.blendEquation);value(m.blendSrcAlpha);value(m.blendDstAlpha);value(m.blendEquationAlpha)}
  note(+m.colorWrite);note(+m.depthWrite);note(+m.depthTest);note(m.depthFunc)
  note(+m.polygonOffset);note(m.polygonOffsetFactor);note(m.polygonOffsetUnits)
  note(+m.stencilWrite)
  if(m.stencilWrite){note(m.stencilFunc);note(m.stencilFail);note(m.stencilZFail);note(m.stencilZPass);note(m.stencilFuncMask);note(m.stencilWriteMask)}
}
// What Three finds for a material together with the scene (MaterialProperties.js).
const turned=r=>{if(!r)return note(NOTHING);note(r.x);note(r.y);note(r.z);note(ORDERS.indexOf(r.order))}
const ORDERS=['XYZ','YZX','ZXY','XZY','YXZ','ZYX']
const WITH_SCENE=new Map([
  [materialRefractionRatio,m=>value(m.refractionRatio)],
  [materialEnvIntensity,(m,scene)=>value(m.envMap?m.envMapIntensity:scene.environmentIntensity)],
  [materialEnvRotation,(m,scene)=>turned((scene.environment!==null||scene.environmentNode?.isNode)&&m.envMap===null?scene.environmentRotation:m.envMapRotation)]
])

// What feeds a shader: {inputs, after}, or null if some of it is not known.
//   inputs  {node} whose value it is, {from, path} of what else has it (its
//           material if `from` is not given), or how to read it
//   after   is there something to do once it has been drawn?
export function planOf(draw,frame){
  const {updateNodes,updateBeforeNodes,updateAfterNodes}=draw.getNodeBuilderState()
  // Vertices that a geometry brings are sent to the card with its draw.
  if(draw.getVertexBuffers()?.length)return null
  // Said once a picture, but for each material or object?
  const each=node=>{const by=node.updateReference(frame);return by===frame.material||by===frame.object}
  for(const node of updateBeforeNodes)if(node.getUpdateBeforeType(frame)===OBJECT||each(node))return null
  for(const node of updateAfterNodes)if(!(node instanceof T.VelocityNode)&&(node.getUpdateAfterType(frame)===OBJECT||each(node)))return null
  // uniform or texture -> where its value is from, null if nobody knows. And the
  // uniform for the place of a texture -> that of this texture.
  const fed=new Map(),lays=new Map()
  const layBy=(uniform,node,by)=>lays.set(uniform,{read(material){
    let t=by?by.from??material:node.value
    if(by)for(const key of by.path)t=t?.[key]
    layOf(t)
  }})
  for(const node of updateNodes){
    if(node.isUniformGroup)continue
    if(node.getUpdateType(frame)!==OBJECT){if(each(node))return null}
    else if(WITH_SCENE.has(node))fed.set(node,{read:WITH_SCENE.get(node)})
    else if(node instanceof T.VelocityNode)fed.set(node.previousModelWorldMatrix,null)
    else if(node instanceof T.ReferenceNode){
      const from=node.isMaterialReferenceNode?node.material:node.object,by=node.count===null&&(from||node.isMaterialReferenceNode)?{from,path:node.properties}:null
      fed.set(node.node,by)
      // (Two maps of a material that are one texture are bound as one. Each is
      // still asked where it lies.)
      if(by&&node.node.isTextureNode&&node.node._matrixUniform)layBy(node.node._matrixUniform,node.node,by)
    }else if(node instanceof T.Object3DNode)fed.set(node.uniformNode,null)
    else if(node instanceof T.UniformNode)fed.set(node,null)
    else return null
  }
  const inputs=[],met=new Set(),bound=draw.getBindings().flatMap(group=>group.bindings)
  for(const b of bound){
    if(!b.isSampler)continue
    if(b.store)return null
    const node=b.textureNode.getBase(),by=fed.get(node)
    if(by===null)return null
    if(met.has(node))continue
    met.add(node)
    // One that is bound for a whole picture is looked after by its first draw.
    if(!b.groupNode.shared)inputs.push({node,...by})
    if(by)continue
    // (The same goes for nodes that name one texture. Another of them may have
    // asked where it lies: that is known by its matrix.)
    if(node._matrixUniform)layBy(node._matrixUniform,node)
    if(node.value?.matrix)layBy(node.value.matrix,node)
  }
  for(const b of bound){
    if(b.isSampler||b.groupNode.shared)continue
    if(b.isUniformsGroup)for(const {nodeUniform:{node}} of b.uniforms){
      const by=lays.get(node)??fed.get(node)??lays.get(node.value)
      if(!by&&fed.has(node))return null
      inputs.push({node,...by})
    }
    // (Named so, but it is the node of the list itself.)
    else if(b.isStorageBuffer)inputs.push({node:b.nodeUniform})
    else return null
  }
  return {inputs,after:updateAfterNodes.some(node=>!(node instanceof T.VelocityNode))}
}
