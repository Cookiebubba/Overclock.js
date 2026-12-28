// What has to be known of a thing before it can share a draw with others: what
// its material asks about the object it is on, and when it wants to be told.
import * as T from "../../node_modules/three/build/three.webgpu.js"
import {positionLocal,normalLocal,tangentLocal,positionPrevious,positionWorld,positionView,positionViewDirection,positionWorldDirection,
  normalView,normalWorld,normalFlat,normalViewGeometry,normalWorldGeometry,clearcoatNormalView,tangentView,tangentWorld,bitangentView,bitangentWorld,
  modelViewProjection,clipSpace,modelNormalMatrix,modelWorldMatrixInverse,modelViewMatrix,mediumpModelViewMatrix,highpModelViewMatrix,highpModelNormalViewMatrix,
  materialEnvRotation,materialEnvIntensity,materialRefractionRatio} from "../../node_modules/three/build/three.tsl.js"
import {movedBy,nodesBehind,calmMirror} from '../render/three-adapter.js'
import {placesItself} from '../render/static-placement.js'

// LOCAL: where on its object a vertex is. WHERE: where that object is. ITSELF:
// anything else about it. EACH: which of many it is, or what each of them has for
// itself.
// NUMBERS: the number of a vertex, which clusters do not keep. HOLES: no copy
// of the material knows where it leaves pixels out. SO_FAR: what has been drawn
// until then. MIRROR: a picture of all the rest that Three takes while it draws
// this. SHUT: nobody can tell. SAID: a value for which the game is asked with
// each object (onObjectUpdate). WHICH: EACH, by its number. CARD: EACH, and only
// the card knows it.
export const LOCAL=1,ITSELF=2,EACH=4,NUMBERS=8,HOLES=16,SO_FAR=32,MIRROR=64,SHUT=128,SAID=256,WHICH=512,CARD=1024,WHERE=2048

// Values that mean the same whether Three places an object or the list of
// clusters does, or that are the material's. Not what they are made from.
const plain=new Set([positionWorld,positionView,positionViewDirection,normalView,normalWorld,normalFlat,normalViewGeometry,normalWorldGeometry,clearcoatNormalView,
  tangentView,tangentWorld,bitangentView,bitangentWorld,modelViewProjection,clipSpace,materialEnvRotation,materialEnvIntensity,materialRefractionRatio])
const bound=new Map([...[positionLocal,normalLocal,tangentLocal,positionWorldDirection].map(n=>[n,LOCAL]),
  ...[modelNormalMatrix,modelWorldMatrixInverse,modelViewMatrix,mediumpModelViewMatrix].map(n=>[n,WHERE]),
  ...[positionPrevious,highpModelViewMatrix,highpModelNormalViewMatrix].map(n=>[n,ITSELF])])
// How a thing moves is worked out in a shared draw as well (hooks.js), also by a
// class of its own such as that of the engine (render/history.js).
const known=n=>plain.has(n)||bound.has(n)||n instanceof T.VelocityNode

// Is this what each of many has, and not each vertex?
export const ofEach=a=>!!(a.isInstancedBufferAttribute||a.data?.isInstancedInterleavedBuffer||a.data?.isInstancedBufferAttribute)
// Which list it is, for a game may put another in its place, and that together
// with what state it is in, as one number. (Three numbers its lists itself, but
// not those that are woven into one.)
const others=new WeakMap()
let named=0
export function numberOf(a){
  if(a.data)a=a.data
  else if(a.id!==undefined)return a.id
  if(!others.has(a))others.set(a,--named)
  return others.get(a)
}
export const markOf=a=>a?numberOf(a)*2**20+(a.data??a).version:undefined
export const onCard=a=>!!(a?.isStorageBufferAttribute||a?.isStorageInstancedBufferAttribute||a?.isGLBufferAttribute)
// What each of many has for itself, from a list of the game's: {name, size,
// whole, at(i, k), version()}. name: under which a shader finds it (hooks.js).
// size: how many numbers for each. whole: 'uint' or 'int', of which every bit
// counts, or null. from, step: where the first begins and how far it is from one
// to the next, where a list holds more than these. now(): the list that is in
// its place by now, if that can be another one. The version is -1 then. Null for
// what only the card knows.
const READ=['getX','getY','getZ','getW']
export function listOf(name,a,{size=a?.itemSize,from=0,step=0,now=null}={}){
  if(!a||onCard(a))return null
  const list=a.array??a,row=a.stride??(step||a.itemSize||size),version=()=>now&&now()!==a?-1:a.version??a.data?.version??0
  const whole=a.normalized||a.isFloat16BufferAttribute?null:/^(Uint|Int)\d+(Clamped)?Array$/.exec(list.constructor.name)?.[1].toLowerCase()??null
  // (Three's own way of reading them knows bytes that stand for parts, and halves.)
  return a.itemSize<=4?{name,size:a.itemSize,whole,at:(i,k)=>i<a.count?a[READ[k]](i):0,version}
    :{name,size,whole,at:(i,k)=>list[i*row+from+k]??0,version}
}
// One that a node brings with it goes by a name of its own.
const lists=new WeakMap()
let numbered=0
export function nameOf({value,bufferStride,bufferOffset}){
  if(!lists.has(value))lists.set(value,++numbered)
  return ['list',lists.get(value),bufferStride,bufferOffset].join('.')
}
const listIn=n=>listOf(nameOf(n),n.value,{size:!n.bufferType?n.value.itemSize:n.bufferType==='color'?3:+(/\d$/.exec(n.bufferType)?.[0]??1),from:n.bufferOffset,step:n.bufferStride})
// What the place of each of many says, by the names under which a material asks
// for it on the object (nodes.js).
const PLACE={instanceMatrix:LOCAL,instanceColor:0,plantX:0,plantY:0,plantZ:0,plantAxis:0,plantBase:0}
function kindOfList(n){
  const on=n.referenceNode
  if(on?.object===null&&on.property in PLACE)return PLACE[on.property]
  if(!n.instanced&&!(n.attribute&&ofEach(n.attribute)))return NUMBERS
  return (on?on.object===null&&listOf('',n.attribute):listIn(n))?EACH:EACH|CARD
}

const drops=n=>/\bdiscard\b/.test(n.code)||!!n.includes?.some(drops)
function kindOf(n){
  if(bound.has(n))return bound.get(n)
  if(known(n)||n.isMaterialReferenceNode)return 0
  const {type}=n
  switch(type){
    case 'ExpressionNode':return n.snippet==='discard'?HOLES:0
    case 'CodeNode':case 'FunctionNode':return drops(n)?HOLES:0
    case 'IndexNode':return {vertex:NUMBERS,instance:EACH|WHICH,draw:EACH|WHICH}[n.scope]??0
    case 'ModelNode':return n.scope==='radius'?ITSELF:WHERE
    case 'RendererReferenceNode':case 'UniformGroupNode':return 0
  }
  if(/BufferAttributeNode$/.test(type))return kindOfList(n)
  if(/^Viewport\w*TextureNode$/.test(type))return SO_FAR
  if(/^Reflector/.test(type))return MIRROR
  // One that has been given its object asks that one, wherever it stands.
  if(![n.updateType,n.updateBeforeType,n.updateAfterType].includes('object')||(n.object??n.object3d??n.userData))return 0
  return n.isUniformNode&&Object.hasOwn(n,'update')&&n.updateBeforeType===n.updateAfterType?SAID:ITSELF
}
// (Where a picture lies on a surface is a matter of the picture.)
// said: takes those that ask the game. has: takes what they read for each of
// many, by name, as a function of the object.
function all(nodes,said,has){
  const moves=new Set()
  let what=0
  for(const n of nodes)if(n.isTextureNode)moves.add(movedBy(n))
  for(const n of nodes)if(!moves.has(n)){
    const kind=kindOf(n)
    if(kind&SAID)said?.add(n)
    if(kind&MIRROR)calmMirror(n)
    if(has&&n.type==='ReferenceAttributeNode'&&n.object===null&&!(n.property in PLACE)){
      const name='of:'+n.property
      has.set(name,o=>{const now=()=>n.getAttribute(o);return listOf(name,now(),{now})})
    }else if(has&&kind===EACH&&n.value)has.set(nameOf(n),()=>listIn(n))
    what|=kind
  }
  return what
}

// The nodes a game has given to a material. (How its light falls is no
// matter of the object. What it adds to further pictures comes one by one:
// these are only known in a pass.)
const NOT=new Set(['lightsNode','contextNode'])
const given=m=>Object.entries(m).filter(([k,v])=>v?.isNode&&!NOT.has(k)&&!(k==='positionNode'&&placesItself(v))).flatMap(e=>e[1].isMRTNode?Object.entries(e[1].outputNodes):[e])
// A class of the game's own that puts its shader together itself. (A lighting
// model gets what it needs from Three.)
const threes=new Set([T.NodeMaterial,T.NodeMaterialInstance,T.MeshBasicNodeMaterial,T.MeshLambertNodeMaterial,T.MeshMatcapNodeMaterial,T.MeshNormalNodeMaterial,T.MeshPhongNodeMaterial,
  T.MeshPhysicalNodeMaterial,T.MeshSSSNodeMaterial,T.MeshStandardNodeMaterial,T.MeshToonNodeMaterial].map(C=>C.prototype))
function builds(m){
  for(let p=Object.getPrototypeOf(m);p&&!threes.has(p);p=Object.getPrototypeOf(p))
    if(Object.getOwnPropertyNames(p).some(k=>/^(setup(?!LightingModel$)|build|generate)/.test(k)))return true
  return false
}

// A shader can ask from inside a function, and some nodes say only when a
// shader is made what they read. So the nodes of a material are built once on
// the object, as far as Three's first stage goes. The answer holds for the
// material until that is another one.
const looked=new WeakMap(),camera=new T.PerspectiveCamera()
function lookAt(renderer,scene,material,object,nodes,said,has){
  if(!nodes.length)return 0
  try{return all(nodesBehind(renderer,{scene,camera,object,material},nodes.map(([k,n])=>[/^(castShadowP|p)ositionNode$/.test(k)?'vertex':'fragment',n]),known),said,has)}
  catch{
    // What can be seen without that: nothing inside of functions.
    const seen=new Set(),look=n=>{
      if(seen.has(n))return
      seen.add(n)
      if(!known(n))for(const child of n.getChildren?.()??[])look(child)
    }
    for(const [,n] of nodes)look(n)
    return all(seen,said,has)|SHUT
  }
}
function remembered(key,which,find){
  let of=looked.get(key)
  if(of?.version!==key.version)looked.set(key,of={version:key.version,answers:[]})
  return of.answers[which]??=find()
}
const lookedAt=(renderer,scene,m,object)=>remembered(m,+!!(object.isInstancedMesh||object.isBatchedMesh||object.batch),()=>{
  const has=new Map(),what=lookAt(renderer,scene,m,object,given(m),null,has)|(builds(m)?SHUT:0)|(m.isNodeMaterialInstance?HOLES:0)|(m.normalMap&&m.normalMapType===T.ObjectSpaceNormalMap?WHERE:0)
  return {what:what&SAID?what|ITSELF:what,has}
})
export const asksOf=(...of)=>lookedAt(...of).what
// What it reads for each of many: name -> list, as a function of the object.
export const listsIn=(...of)=>lookedAt(...of).has
// What a pass asks about each object that it draws, with a material that it puts
// in place of all others or for a further picture beside the main one. names: of
// what Three alone can answer. each: what the game has a value for with every
// object. object: any of them.
const ONE=LOCAL|WHERE|ITSELF|EACH|NUMBERS|SHUT,nothing={names:[],each:[]}
export function askersOf(renderer,scene,object){
  const {overrideMaterial:m}=scene,further=renderer.getMRT()
  if(!m&&!further)return nothing
  const look=(key,which,nodes,name)=>remembered(key,which,()=>{
    const said=new Set(),names=new Set()
    for(const one of nodes())if(lookAt(renderer,scene,m??object.material,object,[one],said)&ONE)names.add(name??one[0])
    return {names:[...names],each:[...said]}
  })
  const a=m?look(m,2,()=>given(m),m.name||m.type):nothing,b=further?look(further,0,()=>Object.entries(further.outputNodes)):nothing
  return {names:[...a.names,...b.names],each:[...a.each,...b.each]}
}

// Is it told when it is drawn? Then it may change on that very occasion.
// (A batch has some of these from Three. This is asked of all things in every
// frame.)
const {onBeforeRender,onAfterRender,onBeforeShadow,onAfterShadow}=T.Object3D.prototype,batch=T.BatchedMesh.prototype
export const told=o=>o.onBeforeRender!==onBeforeRender&&o.onBeforeRender!==batch.onBeforeRender||o.onAfterRender!==onAfterRender||
  o.onBeforeShadow!==onBeforeShadow&&o.onBeforeShadow!==batch.onBeforeShadow||o.onAfterShadow!==onAfterShadow
// Does it go into shadow maps? For shadows that are soft by the spread of what
// a map holds (VSM) Three also draws into them what only receives shadows.
export const casts=(renderer,o)=>o.castShadow||o.receiveShadow&&renderer.shadowMap.type===T.VSMShadowMap
