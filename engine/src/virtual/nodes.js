// What the vertices of virtual geometry read, as shader nodes.
//
// One set of nodes serves every view, so that a material is compiled once
// for the eye and once for all shadow maps: the one buffer that belongs to
// a view, its list of visible clusters, is looked up when a mesh is drawn.
import * as T from "../../node_modules/three/build/three.webgpu.js"
import {storage,materialReference,varying,vertexIndex,modelWorldMatrix,modelWorldMatrixInverse,modelViewMatrix,highpModelViewMatrix,modelNormalMatrix,modelPosition,modelScale,modelDirection,modelViewPosition,cameraProjectionMatrix,cameraViewMatrix,positionView,uint,float,vec2,vec3,vec4,uvec2,uvec3,uvec4,ivec2,ivec3,ivec4,mat3,mat4,mix,bool,materialOpacity,reference,uintBitsToFloat,floatBitsToUint,floatBitsToInt,unpackUnorm2x16,unpackSnorm2x16,unpackUnorm4x8,unpackSnorm4x8,unpackHalf2x16,smoothstep,exp2,cross,context,nodeObject,renderGroup,objectGroup,Fn,If,Loop} from "../../node_modules/three/build/three.tsl.js"
import {CLUSTER_WORDS} from './mesh.js'
import {INSTANCE_WORDS,OWN_WORDS,PAIRED} from './shaders.js'
import {FINEST_GAP,LAID_AT,TOGETHER} from './layers.js'
import {plantTest} from '../render/plant-cutout.js'
import {perRender} from '../render/per-render.js'
import {follows} from '../render/quick-draws.js'
import {MORPH} from './table.js'

const VECTORS=INSTANCE_WORDS/4

// A buffer the engine owns, as an attribute Three can bind.
export function adopt(backend,buffer,size,Kind=T.StorageBufferAttribute){
  const attribute=new Kind(new Uint32Array(size),size)
  backend.get(attribute).buffer=buffer
  return attribute
}
// All draws of a picture read the same one, so it is looked up and bound once a
// picture. To compare, set `once` to false before the first world is made, and
// each draw asks for itself.
export const viewValues={once:true}
export function boundTo(type,size,read){
  const first=new T.StorageBufferAttribute(new Uint32Array(size),size)
  const node=storage(first,type,1).toReadOnly().setGroup(viewValues.once?renderGroup:objectGroup)
  Object.defineProperty(node,'value',{get:()=>read()??first,set(){},configurable:true})
  return node
}

// A direction folded onto a square, undone.
const unfold=n=>{
  const z=n.x.abs().add(n.y.abs()).oneMinus().toVar(),k=z.negate().max(0)
  return vec3(n.x.sub(n.x.sign().mul(k)),n.y.sub(n.y.sign().mul(k)),z).normalize()
}

// Where a draw stands that is one for many. All of a picture stand in one
// place, and what the eye sees from there is said once a picture and not with
// each of them: nothing of a draw is another one because the camera has moved,
// and Three need not look at it again (render/steady-draws.js).
//
//   at     the place, in the world
//   seen   leads from there to the eye. It is put together before it is rounded
//   was    the same a picture ago, written by whoever works out how far things
//          have moved (hooks.js), or null where that is the last view itself
//   nodes  what stands for the values that Three has for the object of a draw
const standsFor=([node,is])=>[node,()=>is]
const shifted=by=>mat4(vec4(1,0,0,0),vec4(0,1,0,0),vec4(0,0,1,0),vec4(by,1))
const standing=(at,seen,was=null)=>({at,seen,was,nodes:[[modelWorldMatrix,shifted(at)],[modelWorldMatrixInverse,shifted(at.negate())],[modelNormalMatrix,mat3(vec3(1,0,0),vec3(0,1,0),vec3(0,0,1))],
  [modelPosition,at],[modelScale,vec3(1)],[modelDirection,vec3(0,0,1)],[modelViewPosition,seen.mul(vec4(0,0,0,1)).xyz]].map(standsFor)})
const its=({drawn,object})=>(drawn??object).matrixWorld
const seen=perRender(new T.Matrix4()).onRenderUpdate((frame,self)=>self.value.multiplyMatrices(frame.camera.matrixWorldInverse,its(frame)))
export const stands={
  // Beside the eye. (Of several cameras that share a draw each sees it from
  // somewhere else, and Three finds that out itself.)
  beside:standing(perRender(new T.Vector3()).onRenderUpdate((frame,self)=>self.value.setFromMatrixPosition(its(frame))),
    Fn(({camera})=>camera.isArrayCamera&&camera.cameras.length?highpModelViewMatrix:seen).once()().toVar(),perRender(new T.Matrix4())),
  // In the middle of the world.
  middle:standing(vec3(0),cameraViewMatrix)
}
// One value, found in one way for a corner and in another for a pixel.
class EitherNode extends T.Node{
  static get type(){return 'EitherNode'}
  constructor(type,corner,pixel){super(type);this._corner=corner;this._pixel=pixel}
  generate(builder){return (builder.shaderStage==='vertex'?this._corner:this._pixel).build(builder,this.getNodeType(builder))}
}
// What a material reads of the place of its object, in a draw that stands for
// many: from the one {x, y, z, origin} a vertex belongs to and not from the values
// Three has for the object of a draw (hooks.js). matrix: from there to the place of
// the draw. record(k): line k of its placement, for a pixel, which looks that up
// for itself: a mean of three equal numbers can be off by the last bit, and a colour
// that is chosen by where a thing stands would be a different one from pixel to
// pixel.
function bodyOf({x,y,z,origin},matrix,{at:home,seen},record){
  const rows=['x','y','z'].map((k,r)=>nodeObject(new EitherNode('vec4',vec4(x[k],y[k],z[k],origin[k]),record(r))).toVar()),column=k=>vec3(rows[0][k],rows[1][k],rows[2][k])
  const [X,Y,Z,at]=['x','y','z','w'].map(column),columns=(x,y,z,at)=>mat4(vec4(x,0),vec4(y,0),vec4(z,0),vec4(at,1))
  const u=cross(Y,Z),v=cross(Z,X),w=cross(X,Y),k=X.dot(u).reciprocal(),back=['x','y','z'].map(a=>vec3(u[a],v[a],w[a]).mul(k))
  return {matrix,view:seen.mul(columns(X,Y,Z,at.sub(home))),nodes:[
    [modelWorldMatrix,columns(X,Y,Z,at)],[modelPosition,at],[modelScale,vec3(X.length(),Y.length(),Z.length())],[modelDirection,Z.normalize()],
    [modelViewPosition,seen.mul(vec4(at.sub(home),1)).xyz],[modelNormalMatrix,mat3(u.mul(k),v.mul(k),w.mul(k))],
    [modelWorldMatrixInverse,columns(...back,vec3(u.dot(at),v.dot(at),w.dot(at)).mul(k).negate())]].map(standsFor)}
}

// The entry of the view's list a vertex stands for, the corner of the
// cluster, the two rows that corner is and becomes, and the object.
// alone: the object is drawn by itself, and Three knows where it stands.
// stand: where any other draw stands (stands).
//
// Placements lead from a mesh to the draw it is in. That stands beside the
// eye (objects.js), and is put there with the camera at the precision of
// JavaScript. A place in the world has a quarter of a millimetre between
// two numbers three kilometres from the middle, and a petal shows that.
// within: they are the instances of one object, and their material asks about
// that. Then they lead into its space, and Three goes on from there.
// body: a material asks for places on its object or where that is, and of those
// that share the draw each has its own answer: 'own', which is where it was
// placed, or 'twin', a record of the object that a placement is in, whose number
// comes along as '@'.
// hair: by how much a surface may be off, for each metre from the eye and
// anywhere.
// own: what each brings itself, {name, size, whole}, up to fifteen numbers.
export function vertexNodes({visible,clusters,vertices,rows,instances,bones},{fields,morph:targets=null},{focus,ease,stand,hair=null,own=[],alone=false,within=false,body=null,posed=false}){
  const entry=visible.element(vertexIndex.shiftRight(8)).toVar()
  const slide=float(entry.x.shiftRight(24)).div(255).toVar()
  // Its first vertex, and the line that says where its mesh lies.
  const cluster=clusters.element(entry.y.mul(CLUSTER_WORDS/4).add(1)).toVar()
  const pair=vertices.element(cluster.x.add(vertexIndex.bitAnd(255))).toVar()
  const at=entry.x.bitAnd(0xffffff).mul(VECTORS).toVar()
  const placed=at=>{
    const r0=instances.element(at).toVar(),r1=instances.element(at.add(1)).toVar(),r2=instances.element(at.add(2)).toVar()
    return {origin:vec3(r0.w,r1.w,r2.w),x:vec3(r0.x,r1.x,r2.x),y:vec3(r0.y,r1.y,r2.y),z:vec3(r0.z,r1.z,r2.z)}
  }
  const more=instances.element(at.add(4)).toVar()
  // Cofactors turn a normal inwards where a thing is a mirror image. (Of an
  // instance that is one only by its own place Three shows the inside.)
  const way=float(1).sub(floatBitsToUint(more.z).shiftRight(31).toFloat().mul(2))
  // The lines of the row it is and of the row it becomes.
  const lines=[]
  const line=k=>lines[k]??=[pair.x,pair.y].map(row=>rows.element(row.add(k)).toVar())
  const words=(w,k,n=1)=>line(k>>2)[w]['xyzw'.slice(k&3,(k&3)+n)],reals=(w,k,n)=>uintBitsToFloat(words(w,k,n)),word=words
  const both=read=>mix(read(0),read(1),slide)
  // Before the rows of a mesh the box they lie in, and before that where the
  // steps of a field begin and how long they are, two fields a line.
  const box=uintBitsToFloat(rows.element(cluster.w)).toVar(),heads=[]
  const steps=grid=>(heads[grid>>1]??=uintBitsToFloat(rows.element(cluster.w.sub(1+(grid>>1)))).toVar())[grid&1?'zw':'xy']
  const place=w=>{
    const a=words(w,0),b=words(w,1)
    return vec3(uvec3(a.bitAnd(0x1fffff),a.shiftRight(21).bitOr(b.bitAnd(1023).shiftLeft(11)),b.shiftRight(10).bitAnd(0x1fffff))).mul(box.w).add(box.xyz)
  }
  const attributes={position:both(place).toVar()}
  for(const [name,{offset:k,code,size,grid}] of Object.entries(fields)){
    attributes[name]=code==='direction'?both(a=>unfold(unpackUnorm2x16(word(a,k)).mul(2).sub(1))).normalize()
      :code==='tangent'?both(a=>{
        const w=word(a,k)
        return vec4(unfold(vec2(float(w.bitAnd(0xffff)).div(65535),float(w.shiftRight(16).bitAnd(0x7fff)).div(32767)).mul(2).sub(1)),float(w.shiftRight(31)).mul(-2).add(1))
      })
      :code==='pigment'?both(a=>{
        const w=word(a,k),c=vec3(uvec3(w.bitAnd(1023),w.shiftRight(10).bitAnd(1023),w.shiftRight(20).bitAnd(1023))).mul(float(uint(1).shiftLeft(w.shiftRight(30))).div(1023))
        return size===3?c.mul(c):vec4(c.mul(c),reals(a,k+1,1))
      })
      :code==='grid'?both(a=>{
        const half=w=>[w.bitAnd(0xffff),w.shiftRight(16)],n=[0,1].slice(0,size+1>>1).flatMap(i=>half(word(a,k+i))).slice(0,size)
        return size===2?vec2(uvec2(...n)):size===3?vec3(uvec3(...n)):vec4(uvec4(...n))
      }).mul(steps(grid).y).add(steps(grid).x)
      :code==='bytes'||code==='shorts'||code==='morph'?null:code==='float'?both(a=>reals(a,k,size)):code==='unit'?both(a=>unpackUnorm2x16(word(a,k)))
      :both(a=>{
        const v=(code==='signed'?unpackSnorm4x8:unpackUnorm4x8)(word(a,k))
        return size===1?v.x:size===2?v.xy:size===3?v.xyz:v
      })
  }
  // Whole numbers name something and have no middle. A skin is asked for
  // twice instead, as it is here and as it becomes.
  const whole4=(a,{offset:k,code})=>{
    const w=word(a,k)
    if(code==='bytes')return uvec4(w.bitAnd(255),w.shiftRight(8).bitAnd(255),w.shiftRight(16).bitAnd(255),w.shiftRight(24))
    const v=word(a,k+1)
    return uvec4(w.bitAnd(0xffff),w.shiftRight(16),v.bitAnd(0xffff),v.shiftRight(16))
  }
  for(const [name,f] of Object.entries(fields))if(f.code==='bytes'||f.code==='shorts')attributes[name]=whole4(0,f)
  let skin=null
  if(fields.skinIndex&&fields.skinWeight){
    const weight=(a,{offset:k,code})=>code==='float'?reals(a,k,4):unpackUnorm4x8(word(a,k))
    skin=[0,1].map(a=>({index:whole4(a,fields.skinIndex).toVar(),weight:weight(a,fields.skinWeight).toVar()}))
  }
  for(const name of Object.keys(attributes))if(!attributes[name])delete attributes[name]
  // How much there is of each morph target lies before the bones, now and a
  // frame ago. Each row has a list of the targets that move it. On its way to
  // another row it is moved by some of what moves that one. To be called where
  // the shader needs it (hooks.js).
  const poses=posed||targets?floatBitsToUint(instances.element(at)).toVar():null,lead=targets?Math.ceil(targets.count/12)*3:0
  const morph=targets&&(pose=>{
    // Read here: what a loop reads first is not there without a turn of it.
    const from=pose.toVar(),{offset:k,grid}=fields[MORPH],place=vec3(0).toVar(),normal=vec3(0).toVar(),scale=steps(grid).y
    const add=(a,share)=>{
      const list=word(a,k)
      Loop({start:uint(0),end:list.bitAnd(1023),type:'uint'},({i})=>{
        const e=rows.element(cluster.w.add(list.shiftRight(10)).add(i)).toVar(),b=unpackSnorm2x16(e.z).toVar()
        const much=bones.element(from.add(e.x.shiftRight(2))).element(e.x.bitAnd(3)).mul(share).toVar()
        place.addAssign(vec3(unpackSnorm2x16(e.y),b.x).mul(much))
        normal.addAssign(vec3(b.y,unpackSnorm2x16(e.w)).mul(much))
      })
    }
    add(0,slide.oneMinus())
    If(slide.greaterThan(0),()=>add(1,slide))
    return {place:place.mul(scale),normal:normal.mul(2)}
  })
  const change=morph?{now:()=>morph(poses.x),before:()=>morph(poses.y).place}:null
  // Its place on the screen. What lies on something else (layers.js) is drawn
  // nearer to the eye than it is, along the way there and so in depth alone:
  // by as much as both can be off, less the gap between them, and the more
  // the more it is seen from the side. What faces away stays where it is.
  const nearerBy=(matrix,way=null)=>()=>Fn(()=>{
    const seen=positionView.toVar(),bits=floatBitsToUint(more.w).shiftRight(16).toVar()
    If(bits.bitAnd(1).equal(1),()=>{
      const held=floatBitsToUint(instances.element(at.add(3)).z).shiftRight(LAID_AT).toVar(),flat=hair.y.greaterThan(0),far=seen.length().max(1e-6).toVar()
      const back=flat.select(vec3(0,0,1),seen.div(far).negate()).toVar(),off=hair.x.mul(far).add(hair.y).mul(TOGETHER).toVar()
      const part=(w,k,n)=>float(w.shiftRight(k).bitAnd(n)),gaps=(step,per)=>exp2(step.div(per)).mul(FINEST_GAP)
      const of=k=>off.mul(part(held,k,7)).sub(gaps(part(held,k+3,127),8))
      const by=off.sub(gaps(part(bits,3,63),4)).max(of(0)).max(of(10)).max(0).toVar()
      const side=bits.shiftRight(1).bitAnd(3).toVar(),faces=float(1).toVar()
      If(side.notEqual(0),()=>{
        const n=unfold(unpackUnorm2x16(line(0)[0].z).mul(2).sub(1)).toVar()
        const [x,y,z]=matrix?[0,1,2].map(k=>matrix[k].xyz):[]
        const turned=matrix?cross(y,z).mul(n.x).add(cross(z,x).mul(n.y)).add(cross(x,y).mul(n.z)):n
        faces.assign(modelViewMatrix.mul(vec4(way?turned.mul(way):turned,0)).xyz.normalize().dot(back).mul(side.equal(1).select(float(1),float(-1))))
      })
      // Of a body that only stands there with its foot all parts come forward
      // by about as much, or its inside would come through its outside.
      const steep=bits.shiftRight(15).equal(1).select(float(.7),float(.3))
      by.assign(by.div(faces.max(steep)).min(gaps(part(bits,9,63),2)))
      seen.addAssign(back.mul(flat.select(by,by.min(far.mul(.5)))).mul(smoothstep(0,.15,faces)))
    })
    return cameraProjectionMatrix.mul(vec4(seen,1))
  })()
  if(alone)return {attributes,matrix:null,before:null,tint:null,skin,slide,morph:change,nearer:nearerBy(null)}
  const home=within?modelWorldMatrix[3].xyz:stand.at
  if(posed){
    // The matrix of a vertex is what its bones make of it, here and on
    // arrival, and in between it is between the two. What has no bones hangs
    // on one, which is where it stands.
    const pose=base=>Fn(()=>{
      const row=({index,weight},r)=>['x','y','z','w'].map(k=>bones.element(base.add(index[k].mul(3)).add(lead+r)).mul(weight[k])).reduce((s,x)=>s.add(x))
      const m=[0,1,2].map(r=>(skin?row(skin[0],r):bones.element(base.add(lead+r))).toVar())
      if(skin)If(slide.greaterThan(0),()=>{m.forEach((x,r)=>x.assign(mix(x,row(skin[1],r),slide)))})
      return mat4(vec4(m[0].x,m[1].x,m[2].x,0),vec4(m[0].y,m[1].y,m[2].y,0),vec4(m[0].z,m[1].z,m[2].z,0),vec4(vec3(m[0].w,m[1].w,m[2].w).sub(home),1))
    })().toVar()
    const matrix=pose(poses.x),[a,b]=[poses,instances.element(at.add(1))]
    // What its own scale does to a normal after its bones (adopt.js, evenOf).
    const even=skin?mat3(vec3(uintBitsToFloat(a.zw),b.x),vec3(uintBitsToFloat(a.w),b.yz),vec3(b.x,b.zw)).toVar():null
    return {attributes,matrix,way,even,before:pose(poses.y),tint:null,skin:null,slide,morph:change,nearer:nearerBy(matrix,way)}
  }
  // An object with an end shrinks into its own foot before it is left out.
  // Where it begins to can be its own (scene.js, addObjects).
  const now=placed(at),reach=more.x,part=unpackHalf2x16(floatBitsToUint(more.w)).x,from=part.lessThan(0).select(part.negate(),ease)
  const left=reach.greaterThan(0).select(smoothstep(reach.mul(from),reach,now.origin.sub(focus).length()).oneMinus(),float(1)).toVar()
  const back=within?v=>mat3(modelWorldMatrixInverse).mul(v):v=>v
  const whole=({x,y,z,origin})=>mat4(vec4(back(x.mul(left)),0),vec4(back(y.mul(left)),0),vec4(back(z.mul(left)),0),vec4(back(origin.sub(home)),1)).toVar()
  const placement=whole(now),tint=vec3(unpackHalf2x16(floatBitsToUint(more.y)),unpackHalf2x16(floatBitsToUint(more.z)).x)
  // The values its placements bring themselves.
  let k=0
  const number=()=>{const w=OWN_WORDS[k++];return instances.element(at.add(w>>2))['xyzw'[w&3]]}
  for(const {name,size,whole:bits} of own){
    const all=Array.from({length:size},()=>bits?(bits==='int'?floatBitsToInt:floatBitsToUint)(number()):number())
    attributes[name]=size===1?all[0]:(bits==='int'?[ivec2,ivec3,ivec4]:bits?[uvec2,uvec3,uvec4]:[vec2,vec3,vec4])[size-2](...all)
  }
  let matrix=placement,stood=null
  if(body==='own'){
    const from=varying(uvec2(at,floatBitsToUint(left)))
    stood=bodyOf({x:now.x.mul(left),y:now.y.mul(left),z:now.z.mul(left),origin:now.origin},placement,stand,k=>instances.element(from.x.add(k)).mul(vec4(vec3(uintBitsToFloat(from.y)),1)))
    matrix=null
  }else if(body==='twin'){
    const its=attributes['@'].mul(VECTORS).toVar(),from=varying(its),it=placed(its),{x,y,z,origin}=it,[u,v,w]=[cross(y,z),cross(z,x),cross(x,y)].map(n=>n.toVar()),k=x.dot(u).reciprocal().toVar()
    const inside=p=>vec3(u.dot(p),v.dot(p),w.dot(p)).mul(k)
    matrix=mat4(...['x','y','z'].map(a=>vec4(inside(now[a].mul(left)),0)),vec4(inside(now.origin.sub(origin)),1)).toVar()
    stood=bodyOf(it,mat4(vec4(x,0),vec4(y,0),vec4(z,0),vec4(origin.sub(home),1)).toVar(),stand,k=>instances.element(from.add(k)))
  }
  // What the engine's materials read from an InstancedMesh of plants.
  const as=matrix??placement
  Object.assign(attributes,{'of:instanceMatrix':as,'of:instanceColor':tint,'of:plantX':as[0].xyz,'of:plantY':as[1].xyz,'of:plantZ':as[2].xyz,'of:plantAxis':as[1].xyz,'of:plantBase':as[3].xyz})
  // Where a moving object stood a frame ago lies in the next record.
  const paired=floatBitsToUint(instances.element(at.add(3)).z).bitAnd(PAIRED).notEqual(uint(0))
  const before=Fn(()=>{
    const m=placement.toVar()
    If(paired,()=>{m.assign(whole(placed(at.add(VECTORS))))})
    return m
  })().toVar()
  // (Three's own rule for normals comes after a matrix of the object alone.)
  const turns=body?null:way
  return {attributes,matrix,way:turns,body:stood,before,tint,skin:null,slide,morph:null,nearer:nearerBy(matrix,turns)}
}

// The depth of a surface on its own, and the colour that then matches it:
// only what is seen gets shaded, however many leaves lie over each other.
// Not for a material that decides by itself what is there, that lies on
// another surface like a decal, or that does not hide what is behind it.
export const depthFirst=m=>m.depthWrite&&m.depthTest&&m.depthFunc===T.LessEqualDepth&&!m.polygonOffset&&!m.stencilWrite&&!m.clippingPlanes?.length&&
  [T.NormalBlending,T.NoBlending].includes(m.blending)&&!m.transparent&&!m.fragmentNode&&!m.vertexNode&&!m.depthNode&&!m.outputNode&&!m.contextNode&&!m.alphaHash&&!m.alphaToCoverage&&
  (!(m.alphaTest>0)||!m.colorNode&&!m.opacityNode&&(!m.alphaTestNode||!!plantTest(m)))
// Is its depth its shape and nothing more, seen from the front or from
// both sides? Then it can be laid down together with all others like it.
export const shapeOnly=m=>!(m.alphaTest>0)&&!m.positionNode&&!m.maskNode&&!m.maskShadowNode&&!m.castShadowNode&&!m.castShadowPositionNode&&m.side!==T.BackSide&&(m.shadowSide===null||m.shadowSide===m.side)&&depthFirst(m)
// A copy of a material that remains that material: what a game changes on it
// later, a colour, a strength, a texture, holds for the copy as well. `own`
// is what the copy has for itself. Three looks a material's properties up
// by name, so each of them leads back to the original's.
// (A material without nodes says of which kind it is; its copy with nodes knows that.)
const ITS_OWN=new Set(['uuid','name','type','defines','_listeners']),originals=new WeakMap()
// Both draws of a thing have to put it in the very same place. One node for
// all of them, for a node is part of what makes a shader another one.
const EXACT=context({invariant:true})
export const originalOf=m=>originals.get(m)??m
// Mirrors: Three hides the material of one while it takes the picture that
// is to be seen in it. It does so on what it is drawing, which is a copy.
// known: how many so far.
export const mirrors=Object.assign(new WeakSet(),{known:0})
const named=new WeakMap()
function texturesIn(m){
  const was=named.get(m)
  if(was?.version===m.version)return was.nodes
  const met=new Set(),ahead=Object.values(m).filter(v=>v?.isNode),nodes=[]
  while(ahead.length){
    const n=ahead.pop()
    if(met.has(n))continue
    met.add(n)
    if(n.isTextureNode)nodes.push(n)
    for(const child of n.getChildren())ahead.push(child)
  }
  named.set(m,{version:m.version,nodes})
  return nodes
}
export const texturesOf=m=>[...Object.values(m),...texturesIn(m).map(n=>n.value)].filter(t=>t?.isTexture)
// Does it show the picture that goes into this target?
const shows=new WeakMap()
export function showsPicture(m,target){
  if(!shows.has(target))shows.set(target,new WeakMap())
  const of=shows.get(target),was=of.get(m)
  if(was?.version===m.version)return was.yes
  const {textures,depthTexture}=target,its=t=>!!t&&(t===depthTexture||textures.includes(t))
  const yes=Object.values(m).some(v=>v?.isTexture&&its(v))||texturesIn(m).some(n=>its(n.value))
  of.set(m,{version:m.version,yes})
  return yes
}
const away=new WeakSet(),sight=m=>({get:()=>m.visible&&!away.has(m),set(v){if(v)away.delete(m);else if(m.visible){away.add(m);if(!mirrors.has(m)){mirrors.add(m);mirrors.known++}}},enumerable:true,configurable:true})
export function follow(copy,m,own,keys=Object.keys(m)){
  // (The side a shadow is cast with is lent for a single draw, shadow-side.js.)
  originals.set(copy,m)
  const back=key=>({get:()=>m[key],set:key==='shadowSide'?v=>{m[key]=v}:()=>{},enumerable:true,configurable:true})
  for(const key of keys)if(!ITS_OWN.has(key)&&!(key in own))Object.defineProperty(copy,key,key==='visible'?sight(m):back(key))
  Object.defineProperty(copy,'version',back('version'))
  for(const [key,value] of Object.entries(own))Object.defineProperty(copy,key,{value,writable:true,enumerable:true,configurable:true})
  // Whoever asks often may go to the original at once (../render/quick-draws.js).
  follows(copy,m,new Set(['version',...keys.filter(key=>!ITS_OWN.has(key)&&!(key in own)&&key!=='visible')]))
  return copy
}
// The depth of what is solid is laid down a hair behind it: three of the
// smallest steps of the depth buffer, and what the surface falls back by
// within a sixty-fourth of a pixel. The colour then writes its own, by the
// rules Three has without this pass, and nothing depends on how a driver
// rounds. What is cut out cannot do that: a card shades what is hidden when
// a surface with holes also writes its depth. There the two depths have to
// be equal, which `@invariant` promises for places worked out the same way.
const BEHIND={polygonOffset:true,polygonOffsetFactor:1/64,polygonOffsetUnits:3}
// finer: a node, by how many levels its holes are read finer than the
// colour of its texture.
let threes=null
// What a game has put on a material for its nodes to read (materialReference).
function added(m){
  threes??=new Set([T.MeshPhysicalNodeMaterial,T.MeshPhongNodeMaterial,T.MeshToonNodeMaterial,T.MeshMatcapNodeMaterial].flatMap(C=>Object.keys(new C())))
  return Object.keys(m).filter(k=>k==='userData'||!threes.has(k)&&!/^_|^is[A-Z]|Node$/.test(k))
}
export function depthOnly(m,finer=null){
  const only=new T.MeshBasicNodeMaterial(),cut=m.alphaTest>0,holes=cut||!!m.maskNode
  only.name='virtual depth:'+(m.name||m.uuid)
  return follow(only,m,{colorWrite:false,fog:false,lights:false,...holes?{}:BEHIND,...cut&&finer?{colorNode:holesOf(finer)}:{},contextNode:EXACT},
    ['side','shadowSide','visible','allowOverride',...['maskNode','positionNode'].filter(k=>m[k]),...holes||m.positionNode?added(m):[],...cut?['map','alphaMap','opacity','_alphaTest','vertexColors',...m.alphaTestNode?['alphaTestNode']:[]]:[]])
}
// The same surface for a light that comes later, once a pixel: it only writes
// down what it looks like (../render/surface-light.js). Its holes are those
// of `depthOnly`, and nothing is worked out for a place that has none of it.
// first: that depth has been laid down before.
export function recordOnly(m,light,{finer=null,first=false}={}){
  const holes=m.alphaTest>0||!!m.maskNode
  const cut=m.alphaTest>0&&finer&&!first?Fn(()=>{
    const there=holesOf(finer).a.mul(materialOpacity).greaterThan(m.alphaTestNode?float(m.alphaTestNode):reference('alphaTest','float',m)).toVar()
    return m.maskNode?bool(m.maskNode).and(there):there
  })():null
  return light.record(m,{copy:(m,own,fresh)=>follow(fresh(),m,own),cut,
    own:first?{...holes?{_alphaTest:0,alphaTestNode:null,maskNode:null,depthFunc:T.EqualDepth,depthWrite:false}:{},contextNode:EXACT}:{}})
}
// Why it cannot be, or null. Vertex colours can have an alpha of their own,
// which `cut` does not know.
export const recordFallback=(m,light)=>!depthFirst(m)?'Its depth is not its shape':m.alphaTest>0&&m.vertexColors?'Its colours may have holes':light.takes(m)
// The alpha of its texture where the texture is by now, for a game can give
// the material another one at any time. One without levels has nothing finer.
// All materials share it, and so the shader that comes of it: a page full of
// leaves of a hundred kinds has one for their depth.
class FinerMap extends T.MaterialReferenceNode{
  static get type(){return 'FinerMap'}
  constructor(finer){super('map','texture');this._finer=finer}
  setNodeType(type){super.setNodeType(type);this.node.biasNode=this._finer.negate()}
}
const holes=new WeakMap()
function holesOf(finer){
  if(!holes.has(finer)){
    const plain=materialReference('map','texture'),biased=nodeObject(new FinerMap(finer))
    holes.set(finer,Fn(builder=>{
      const {map}=builder.material
      if(!map?.isTexture)return vec4(1)
      const levels=![T.NearestFilter,T.LinearFilter].includes(map.minFilter)&&!builder.isUnfilterable?.(map)
      return vec4(vec3(1),(levels?biased:plain).a)
    })())
  }
  return holes.get(finer)
}
export function afterDepth(m){
  const copy=m.clone()
  copy.name='virtual colour:'+(m.name||m.uuid)
  // Only what has passed the tests for holes already lies at this depth.
  return follow(copy,m,{...m.alphaTest>0||m.maskNode?{_alphaTest:0,alphaTestNode:null,maskNode:null,depthFunc:T.EqualDepth,depthWrite:false}:{},contextNode:EXACT})
}
