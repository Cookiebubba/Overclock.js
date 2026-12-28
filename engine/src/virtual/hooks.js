// How an unchanged Three material draws virtual geometry.
//
// A material asks for attributes by name and leaves the placing of
// instances to Three. A mesh whose vertices come from the card's own lists
// has neither, so it says in `userData.virtual` what stands for them:
//
//   attributes  name -> node, in the space of the source mesh. What a
//               material reads from its object by `referenceAttribute(name)`
//               is under the name with `of:` before it, a list for instances
//               that comes with a node under the name of that list (asks.js),
//               and the number of an instance under '#'.
//   matrix      the placement of the object this vertex belongs to, seen
//               from the place of the draw, or null when Three places the
//               object itself
//   body        {matrix, view, nodes} where many objects share the draw and their
//               material asks for places on its object, or where that is. `matrix`
//               above leads no further than into the space of that object then, and
//               is null for one that is there already. This one leads from there to
//               the place of the draw, `view` to the eye, and `nodes` are what
//               stands for the values that Three has for the object of a draw
//   stand       where a draw stands that is one for many (`stands` in nodes.js),
//               or null where Three asks the draw
//   way         -1 for a mirror image, whose normals the cofactors of `matrix`
//               would turn inwards, or 1. Null where that is not asked
//   before      `matrix` a frame ago, all the way to the place of the draw, or
//               null for what stands still
//   tint        its colour, or null
//   skin        its bones and their weights, now and on arrival
//   morph       what its morph targets do to it: {now(), before()}, or null
//   nearer      its place on the screen where that is not simply where it is:
//               a function that makes the node, or null
//   of          the one object of the game that it stands for, or null
//   within      `matrix` leads into the space of that object
//
// Both are used exactly where Three would have read a buffer or applied an
// InstancedMesh. Materials with nodes of their own, their shadow and depth
// versions, wind and cut-outs all follow without knowing about it.
import * as T from "../../node_modules/three/build/three.webgpu.js"
import {nameOf} from './asks.js'
import {originalOf} from './nodes.js'
import {earlierView} from '../render/history.js'
import {steady} from '../render/steady-draws.js'
import {onKin} from '../scene/roll-call.js'
import {attribute,varying,highpModelViewMatrix,modelViewMatrix,positionLocal,positionPrevious,normalLocal,tangentLocal,varyingProperty,vec4,mat3,cross,subBuild,reference,referenceBuffer} from "../../node_modules/three/build/three.tsl.js"

const colour=/*@__PURE__*/varyingProperty('vec3','vInstanceColor')
// Told of every object that is added to another, anywhere, at once, and of every
// one that is taken out, with what it was in.
export const onAdded=(came,went=()=>{})=>onKin((parent,child,added)=>{if(added)came(child);else went(child,parent)})
// Told of every list of numbers of which a game says that it has changed
// (needsUpdate). Of lists that lie in one buffer it is the buffer.
const editors=new Set()
export function onEdited(watcher){
  if(!editors.size)for(const {prototype} of [T.BufferAttribute,T.InterleavedBuffer]){
    const {set}=Object.getOwnPropertyDescriptor(prototype,'needsUpdate')
    if(!set.told)Object.defineProperty(prototype,'needsUpdate',{configurable:true,set:Object.assign(function(value){
      set.call(this,value)
      if(value===true)for(const watcher of editors)watcher(this)
    },{told:true})})
  }
  editors.add(watcher)
  return ()=>editors.delete(watcher)
}

// Where a thing was in the last picture, for one that Three has not drawn for
// a while. It would take the place where it drew it last for that.
const {updateAfter:remember}=T.VelocityNode.prototype,place=/*@__PURE__*/new T.Matrix4()
export function wasAt(object,elements){
  const {matrixWorld}=object
  // (Nothing that is not a number may get into a picture that lasts.)
  object.matrixWorld=place.fromArray(elements.every(Number.isFinite)?elements:matrixWorld.elements)
  try{remember({object})}finally{object.matrixWorld=matrixWorld}
}

// Where an object was in the last frame in which anything of it was drawn.
const places=new WeakMap()
function lastOf(o,frame){
  let at=places.get(o)
  if(!at)places.set(o,at={frame:-1,was:new T.Matrix4(),now:o.matrixWorld.clone()})
  if(at.frame!==frame){at.frame=frame;at.was.copy(at.now);at.now.copy(o.matrixWorld)}
  return at.was
}

let hooked=false
export function serveVirtual(){
  if(hooked)return
  hooked=true
  const generate=T.AttributeNode.prototype.generate
  T.AttributeNode.prototype.generate=function(builder){
    const node=builder.object?.userData?.virtual?.attributes[this.getAttributeName(builder)]
    if(!node)return generate.call(this,builder)
    const type=this.getNodeType(builder)
    return builder.shaderStage==='vertex'?node.build(builder,type):varying(this).build(builder,type)
  }
  // A value for each object, like the buffers of an InstancedMesh.
  const refer=T.ReferenceAttributeNode.prototype.setup
  T.ReferenceAttributeNode.prototype.setup=function(builder){
    const name='of:'+this.property
    return this.object===null&&builder.object?.userData?.virtual?.attributes[name]?attribute(name,this.getNodeType(builder)):refer.call(this,builder)
  }
  // Lists for instances that come with a node, and which instance it is.
  const list=T.BufferAttributeNode.prototype.generate,index=T.IndexNode.prototype.generate
  const read=(self,builder,node,type)=>builder.shaderStage==='vertex'?node.build(builder,type):varying(self).build(builder,type)
  T.BufferAttributeNode.prototype.generate=function(builder){
    const has=builder.object?.userData?.virtual?.attributes,node=has&&this.value&&has[nameOf(this)]
    return node?read(this,builder,node,this.getNodeType(builder)):list.call(this,builder)
  }
  T.IndexNode.prototype.generate=function(builder){
    const node=this.scope===T.IndexNode.INSTANCE&&builder.object?.userData?.virtual?.attributes['#']
    return node?read(this,builder,node,'uint'):index.call(this,builder)
  }
  // Three leaves out the bindings of an object that looks the same as in
  // the last frame. The lists behind these draws can have moved to larger
  // buffers, which nothing on the object shows. For a draw that is one for
  // many it is known what it is made of (steady-draws.js).
  const observe=T.NodeMaterial.prototype.setupObserver
  T.NodeMaterial.prototype.setupObserver=function(builder){
    const observer=observe.call(this,builder),virtual=builder.object?.userData?.virtual
    if(virtual){
      observer.hasNode=true
      if(virtual.stand)steady(observer,originalOf)
    }
    return observer
  }
  const setup=T.NodeMaterial.prototype.setupPosition
  T.NodeMaterial.prototype.setupPosition=function(builder){
    const virtual=builder.object?.userData?.virtual
    if(!virtual)return setup.call(this,builder)
    const own=this.positionNode,rest=(virtual.skin||virtual.morph)&&{p:positionLocal.toVar(),n:builder.hasGeometryAttribute('normal')?normalLocal.toVar():null,t:builder.hasGeometryAttribute('tangent')?tangentLocal.toVar():null}
    // Its own rule for vertices comes last, once they are placed. Set aside
    // as a property: on a copy that follows its original (nodes.js) an
    // assignment would do nothing.
    const held=Object.getOwnPropertyDescriptor(this,'positionNode')
    Object.defineProperty(this,'positionNode',{value:null,writable:true,enumerable:true,configurable:true})
    try{setup.call(this,builder)}finally{if(held)Object.defineProperty(this,'positionNode',held);else delete this.positionNode}
    if(virtual.morph)morphInstance(builder,virtual,rest)
    if(virtual.skin)poseInstance(builder,virtual,rest)
    const {matrix,body,stand}=virtual,{context}=builder,from=(view,nodes)=>Object.assign(context,{modelViewMatrix:view,modelNormalViewMatrix:null,overrideNodes:new Map([...context.overrideNodes??[],...nodes])})
    if(body){
      // Here, before a rule of the game's could ask for it within a branch.
      body.matrix.toStack()
      from(body.view,body.nodes)
    }else if(stand)from(stand.seen,stand.nodes)
    else if(matrix)context.modelViewMatrix=highpModelViewMatrix
    if(matrix)placeInstance(builder,virtual,rest)
    else if(body&&builder.needsPreviousData())positionPrevious.assign(virtual.before.mul(vec4(positionLocal,1)).xyz)
    if(own)positionLocal.assign(subBuild(own,'POSITION','vec3'))
    return positionLocal
  }
  // In the same steps as in a draw that asks for nothing: of two passes that
  // place a vertex, both have to come to the same number.
  const see=T.NodeMaterial.prototype.setupPositionView
  T.NodeMaterial.prototype.setupPositionView=function(builder){
    const {body,stand}=builder.object?.userData?.virtual??{}
    return body?stand.seen.mul(vec4(body.matrix.mul(vec4(positionLocal,1)).xyz,1)).xyz:see.call(this,builder)
  }
  // What lies on something else is drawn a little nearer (layers.js). Only
  // its place on the screen is another one: its light, its fog and its motion
  // go by where it is.
  const project=T.NodeMaterial.prototype.setupModelViewProjection
  T.NodeMaterial.prototype.setupModelViewProjection=function(builder){
    const nearer=builder.object?.userData?.virtual?.nearer
    return nearer?nearer():project.call(this,builder)
  }
  // A draw that follows the eye has not moved what it shows (plantOrigin, as
  // in render/history.js). Three's own motion vectors take where it was a
  // frame ago for where its vertices were, which are given from where it is.
  // As there, the last view and the place are put together before they are
  // rounded.
  // Where a thing was is kept for each draw, and not for the object that it
  // stands for: that can have several, one for each of its materials.
  const {update,updateAfter,setup:motion}=T.VelocityNode.prototype
  const drawn=(node,frame,tell)=>{
    const {object}=frame
    frame.object=frame.drawn??object
    try{tell.call(node,frame)}finally{frame.object=object}
  }
  T.VelocityNode.prototype.updateAfter=function(frame){drawn(this,frame,updateAfter)}
  T.VelocityNode.prototype.update=function(frame){
    drawn(this,frame,update)
    const one=frame.drawn??frame.object,{of,within,stand}=one.userData.virtual??{}
    // A single object may have had another draw in the last frame.
    if(of)this.previousModelWorldMatrix.value.copy(lastOf(of,frame.frameId))
    // Of what is placed within one object both places are given from where that
    // is now.
    if(within)this.previousModelWorldMatrix.value.copy(one.matrixWorld)
    if(stand?.was)stand.was.value.multiplyMatrices(this.previousCameraViewMatrix.value,one.matrixWorld)
  }
  T.VelocityNode.prototype.setup=function(builder){
    const {object}=builder,past=this.constructor===T.VelocityNode&&object.userData.virtual?.stand?earlierView(this,object):null
    if(!past)return motion.call(this,builder)
    const seen=(lens,view,p)=>{const clip=lens.mul(view.mul(vec4(p,1)));return clip.xy.div(clip.w)}
    return seen(this.currentProjectionMatrix,modelViewMatrix,positionLocal).sub(seen(this.previousProjectionMatrix,past,positionPrevious))
  }
}

// Its shape under its morph targets, before its bones take it, and what that
// was a frame ago, which Three does not know.
function morphInstance(builder,{morph},rest){
  const {place,normal}=morph.now(),{p,n}=rest
  if(builder.needsPreviousData()){
    rest.past=p.add(morph.before()).toVar()
    positionPrevious.assign(rest.past)
  }
  rest.p=p.add(place).toVar()
  positionLocal.assign(rest.p)
  if(!n)return
  rest.n=n.add(normal).toVar()
  normalLocal.assign(rest.n)
}
// Three has just posed the vertex by the bones of the row it is. On its way
// to another row it goes from one pose to the other, so both are needed.
// Three's own steps stay for their bookkeeping of bones and of the last frame.
function poseInstance(builder,{skin,slide},{p,n,t,past=p}){
  const {skeleton}=builder.object,bind=reference('bindMatrix','mat4'),back=reference('bindMatrixInverse','mat4')
  const pose=bones=>{
    const [a,b]=skin.map(({index,weight})=>['x','y','z','w'].map(k=>bones.element(index[k]).mul(weight[k])).reduce((s,m)=>s.add(m)))
    return back.mul(a.mul(slide.oneMinus()).add(b.mul(slide))).mul(bind).toVar()
  }
  const now=pose(referenceBuffer('skeleton.boneMatrices','mat4',skeleton.bones.length))
  if(builder.needsPreviousData()&&skeleton.previousBoneMatrices)
    positionPrevious.assign(pose(referenceBuffer('skeleton.previousBoneMatrices','mat4',skeleton.bones.length)).mul(vec4(past,1)).xyz)
  positionLocal.assign(now.mul(vec4(p,1)).xyz)
  if(n)normalLocal.assign(mat3(now).mul(n))
  if(t)tangentLocal.assign(mat3(now).mul(t))
}

// What Three does for an instanced mesh, from this vertex's own matrix.
function placeInstance(builder,{matrix,way,even,before,tint},rest){
  const point=vec4(positionLocal,1).toVar()
  positionLocal.assign(matrix.mul(point).xyz)
  // A material that moves its vertices says so itself, after this.
  if(builder.needsPreviousData())positionPrevious.assign(before.mul(rest?.past?vec4(rest.past,1):point).xyz)
  const x=matrix[0].xyz,y=matrix[1].xyz,z=matrix[2].xyz
  // (What bones have made of it Three turns by their matrix as it is, and then
  // by what the scale of the whole body makes of a normal.)
  if(builder.hasGeometryAttribute('normal')&&even)normalLocal.assign(even.mul(mat3(matrix).mul(normalLocal)).normalize())
  else if(builder.hasGeometryAttribute('normal')){
    // Cofactors: the inverse transpose, up to a factor that is positive but for
    // a mirror image.
    const turned=cross(y,z).mul(normalLocal.x).add(cross(z,x).mul(normalLocal.y)).add(cross(x,y).mul(normalLocal.z)).normalize()
    normalLocal.assign(way?turned.mul(way):turned)
  }
  if(builder.hasGeometryAttribute('tangent'))tangentLocal.assign(x.mul(tangentLocal.x).add(y.mul(tangentLocal.y)).add(z.mul(tangentLocal.z)).normalize())
  if(tint&&builder.object.instanceColor)colour.assign(tint)
}
