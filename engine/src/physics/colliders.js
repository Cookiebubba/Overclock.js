// What an object of three.js is to physics: the form of a mesh that is to
// fall and roll, and a whole scene that stands still.
//
// An object says what it is in userData.physics (from a model file: its
// extras or custom properties):
//   false            nothing runs into it
//   true             it counts, although it is not seen, is cut out of cards or
//                    can move (userData.movingShadow): it stands still until
//                    somebody takes it out of its level (physics.add)
//   'hull'           the form it is to have: auto, box, ball, capsule,
//                    cylinder, hull, mesh or trunk (of a tree: trunks.js)
//   {shape:'hull',matter:'wood'}
//   {coarse:.02}     by how many metres at most it may be off from what is seen
//   {type:'loose',mass:12,..}   physics.level() makes a thing of its own of it
// What moves has the form it is drawn with too: a mesh is cut into convex
// pieces (carve.js), up to {most:16} of them, {close:.02} m to what is drawn if
// that many do it. A 'hull' is one piece around everything, with the weight of
// what is drawn, and the quickest.
import {Box3,Group,Matrix4,Quaternion,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {feltCalled,matterCalled} from './matter.js'
import {stemsOf,trunk} from './trunks.js'
import {about,turnTurn,turnVector} from './turns.js'
import {createTwins} from './twins.js'

export const isObject=what=>what?.isObject3D===true
const KINDS=['auto','box','ball','capsule','cylinder','hull','mesh','trunk']
const place=new Vector3(),turn=new Quaternion(),size=new Vector3(),one=new Vector3(1,1,1),whole=new Matrix4(),world=new Matrix4(),test=new Matrix4(),point=new Vector3()

// What an object says about itself: false, null when it says nothing, or a
// description.
export function wishOf(o){
  const p=o.userData?.physics
  if(p===undefined||p===null)return null
  return !p?false:p===true||p===1?{}:typeof p==='string'?{shape:p}:p
}

// Geometry ------------------------------------------------------------------

const read=new WeakMap()
// The corners and triangles of a geometry as flat lists, read once. Lists
// that have been given to the world are never changed: a geometry that was
// changed since (needsUpdate) gets new ones.
function listsOf(geometry){
  const p=geometry.attributes?.position,version=(p?.version??p?.data?.version??0)+(geometry.index?.version??0)*1e6,before=read.get(geometry)
  if(before?.version===version)return before
  if(!p?.count)return null
  let points
  if(p.array instanceof Float32Array&&p.itemSize===3&&!p.isInterleavedBufferAttribute)points=before?p.array.slice():p.array
  else{points=new Float32Array(p.count*3);for(let i=0;i<p.count;i++){points[i*3]=p.getX(i);points[i*3+1]=p.getY(i);points[i*3+2]=p.getZ(i)}}
  const all=geometry.index?.count??p.count,from=geometry.drawRange?.start??0,to=Math.min(all,from+(geometry.drawRange?.count??Infinity)),n=Math.max(0,Math.floor((to-from)/3)*3)
  const triangles=new Int32Array(n)
  if(geometry.index)for(let i=0;i<n;i++)triangles[i]=geometry.index.getX(from+i)
  else for(let i=0;i<n;i++)triangles[i]=from+i
  const lists=listed(points,triangles,from,version)
  read.set(geometry,lists)
  return lists
}
// And how far the triangles reach.
function listed(points,triangles,from=0,version=0){
  const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity]
  for(const i of triangles)for(let j=0;j<3;j++){const v=points[i*3+j];if(v<low[j])low[j]=v;if(v>high[j])high[j]=v}
  return {points,triangles,from,version,low,high,simple:undefined,corners:null,stems:new Map()}
}

// The corners the triangles use, each once: a hull needs no others.
function cornersOf(lists){
  if(lists.corners)return lists.corners
  const {points,triangles}=lists,seen=new Set(),out=[]
  for(const i of triangles){
    const p=[points[i*3],points[i*3+1],points[i*3+2]],key=p.join()
    if(seen.has(key))continue
    seen.add(key);out.push(...p)
  }
  return lists.corners=Float32Array.from(out)
}

const even=(a,b)=>Math.abs(a-b)<=1e-3*Math.max(Math.abs(a),Math.abs(b))
// The simple form a geometry was made as, if it still is that: somebody may
// have moved its corners since. It may lie beside the middle (many have their
// origin at the bottom), be larger, and lie on its side or on its head.
const LAID=[[1,1,[0,0,0,1]],[1,-1,[1,0,0,0]],[0,1,[0,0,-Math.SQRT1_2,Math.SQRT1_2]],[0,-1,[0,0,Math.SQRT1_2,Math.SQRT1_2]],[2,1,[Math.SQRT1_2,0,0,Math.SQRT1_2]],[2,-1,[-Math.SQRT1_2,0,0,Math.SQRT1_2]]]
function simpleOf(geometry,lists){
  if(lists.simple!==undefined)return lists.simple
  return lists.simple=look()
  function look(){
    const g=geometry.parameters,type=geometry.type,{points,low,high}=lists
    if(!g||lists.from||geometry.drawRange?.count<points.length/3)return null
    const full=(v,of)=>v===undefined||Math.abs(v-of)<1e-3,round=full(g.phiLength,Math.PI*2)&&full(g.thetaLength,/^Sphere/.test(type)?Math.PI:Math.PI*2)
    const mid=low.map((v,i)=>(v+high[i])/2),half=high.map((v,i)=>v-mid[i]),e=1e-3*Math.max(...half)
    const all=use=>{for(let i=0;i<points.length;i+=3)if(!use(points[i],points[i+1],points[i+2]))return false;return true}
    const at=c=>c.some(v=>Math.abs(v)>e)?{at:c}:{}
    if(type==='BoxGeometry'){
      let corners=0
      const on=all((...p)=>{const out=p.map((v,i)=>Math.abs(v-mid[i])>=half[i]-e);if(out.every(o=>o))corners|=1<<p.reduce((n,v,i)=>n*2+(v>mid[i]),0);return out.some(o=>o)})
      return on&&corners===255?{type:'box',size:half.map(v=>+(v*2).toPrecision(6)),...at(mid)}:null
    }
    // What is around an axis with an odd number of corners has it beside the
    // middle of its bounds: so where the origin is comes first.
    const middles=mid.some(v=>Math.abs(v)>e)?[[0,0,0],mid]:[[0,0,0]]
    // With few corners it is a die, not a ball.
    if(type==='SphereGeometry'||/^(Icosa|Octa|Dodeca|Tetra)hedronGeometry$/.test(type)){
      if(round&&points.length>=180)for(const c of middles){
        const r=Math.hypot(points[0]-c[0],points[1]-c[1],points[2]-c[2])
        if(all((x,y,z)=>Math.abs(Math.hypot(x-c[0],y-c[1],z-c[2])-r)<=.01*r))return {type:'ball',radius:+r.toPrecision(6),...at(c)}
      }
      return null
    }
    const capsule=type==='CapsuleGeometry'
    if(!capsule&&(!round||type!=='CylinderGeometry'&&type!=='ConeGeometry'))return null
    const sides=Math.max(3,g.radialSegments??32)
    for(const c of middles)for(const [axis,up,turn] of LAID){
      const u=[1,2,0][axis],v=[2,0,1][axis],h=half[axis],own=[...c];own[axis]=mid[axis]
      const along=(x,y,z)=>up*([x,y,z][axis]-mid[axis]),wide=(x,y,z)=>{const p=[x,y,z];return Math.hypot(p[u]-c[u],p[v]-c[v])},laid={...at(own),...axis!==1||up<0?{turn}:{}}
      let bottom=0,top=0,most=0
      all((x,y,z)=>{const a=along(x,y,z),l=wide(x,y,z);if(a<e-h)bottom=Math.max(bottom,l);if(a>h-e)top=Math.max(top,l);most=Math.max(most,l);return true})
      if(capsule){
        const straight=h-most
        if(up>0&&straight>=0&&all((x,y,z)=>Math.abs(Math.hypot(wide(x,y,z),Math.max(0,Math.abs(along(x,y,z))-straight))-most)<=.02*most))return {type:'capsule',radius:+most.toPrecision(6),height:+(h*2).toPrecision(6),...laid}
        continue
      }
      // Its corners have to be where a new one would have them, too.
      const q=new Quaternion(...turn).invert()
      if(bottom>=top*.999&&bottom>e&&all((x,y,z)=>{
        const l=wide(x,y,z)
        if(l<e)return true
        if(Math.abs(l-(bottom+(top-bottom)*(along(x,y,z)/h+1)/2))>.02*bottom)return false
        point.set(x-own[0],y-own[1],z-own[2]).applyQuaternion(q)
        const n=Math.atan2(point.x,point.z)/(2*Math.PI)*sides
        return sides>=24||Math.abs(n-Math.round(n))<.05
      })){
        const a={radius:+bottom.toPrecision(6),height:+(h*2).toPrecision(6),sides:Math.min(64,sides),...laid}
        return even(bottom,top)?{type:'cylinder',...a}:{type:'cone',top:top<e?0:+top.toPrecision(6),...a}
      }
    }
    return null
  }
}
// The same stretched, or null when it is none any more then.
function stretched(form,scale){
  // Along the axes of the form: it may lie on its side, and be mirrored.
  const [axis,up]=form.turn?LAID.find(l=>l[2]===form.turn):LAID[0],[y,z,x]=[axis,(axis+1)%3,(axis+2)%3].map(i=>Math.abs(scale[i])),{at,turn,...rest}=form
  const placed=at?{...rest,at:at.map((v,i)=>+(v*scale[i]).toPrecision(6))}:rest,way=scale[axis]<0?-up:up
  if(axis!==1||way<0)placed.turn=LAID.find(l=>l[0]===axis&&l[1]===way)[2]
  if(form.type==='box')return {...placed,size:form.size.map((v,i)=>v*Math.abs(scale[i]))}
  if(!even(x,z)||(form.type==='ball'||form.type==='capsule')&&!even(x,y))return null
  if(form.type==='ball')return {...placed,radius:form.radius*x}
  return {...placed,radius:form.radius*x,height:form.height*y,...form.top===undefined?{}:{top:form.top*x}}
}
// A simple form around everything between two corners.
function around(kind,low,high){
  const at=low.map((v,i)=>(v+high[i])/2),s=low.map((v,i)=>Math.max(high[i]-v,.002)),wide=Math.max(s[0],s[2])/2
  const form=kind==='box'?{type:'box',size:s}:kind==='ball'?{type:'ball',radius:Math.max(...s)/2}:kind==='cylinder'?{type:'cylinder',radius:wide,height:s[1]}:{type:'capsule',radius:wide,height:Math.max(s[1],wide*2+.001)}
  return at.some(v=>Math.abs(v)>1e-6)?{...form,at}:form
}
// The trunk of a tree, looked for once in a model as long as its trees are
// about as large as each other.
function trunkOf(lists,scale,name){
  const unit=about(Math.abs(scale[1]),2)
  if(!lists.stems.has(unit))lists.stems.set(unit,stemsOf(lists,lists.low[1],lists.high[1],3/unit))
  const pieces=trunk(lists.stems.get(unit),scale)
  if(!pieces.length)throw RangeError(`"${name}" has no trunk that could be found. Take a finer level of the tree, or another form`)
  return pieces.length===1?pieces[0]:{type:'pieces',pieces}
}
// The form of one mesh around the mesh's own origin. coarse: by how much a
// mesh may be off from what is seen, in metres. cards: it is cut out, and what
// of it is leaves is still to be found. cut: how a mesh that moves is to be
// cut into pieces. hollow: it is seen from inside as well, so a pipe is no
// pole.
const COARSE=.01
function formOf(geometry,scale,kind,still,name,{coarse=COARSE,cards=false,lists=listsOf(geometry),cut={},hollow=false}={}){
  if(!lists?.triangles.length)return null
  if(kind==='trunk')return trunkOf(lists,scale,name)
  const other=kind==='mesh'||kind==='hull'||lists.of||kind==='auto'&&(lists.sides||hollow&&geometry.parameters?.openEnded),simple=other?null:simpleOf(geometry,lists),form=simple&&(kind==='auto'||kind===simple.type)&&stretched(simple,scale)
  if(form)return form
  if(!still&&(kind==='mesh'||kind==='auto'||kind==='hull'))return {type:'mesh',points:lists.points,triangles:lists.triangles,stretch:scale,...cut,...kind==='hull'&&{most:1}}
  if(!(coarse>=0))throw RangeError(`"${name}": coarse must be a number of metres from 0 up, not ${coarse}`)
  if(kind==='mesh'||kind==='auto'&&still)return {type:'mesh',points:lists.points,triangles:lists.triangles,stretch:scale,coarse,...lists.sides&&{sides:lists.sides},...cards&&{cards}}
  if(kind==='hull')return {type:'hull',points:cornersOf(lists),stretch:scale}
  const a=lists.low.map((v,i)=>v*scale[i]),b=lists.high.map((v,i)=>v*scale[i])
  return around(kind,a.map((v,i)=>Math.min(v,b[i])),a.map((v,i)=>Math.max(v,b[i])))
}

// Places --------------------------------------------------------------------

// Numbers that were worked out from a matrix are off in the last places, and
// not by the same in every browser. Rounded, a hundred equal boxes that lie
// in a hundred ways have one form, and two machines have the same level.
const tidy=v=>+v.toPrecision(6),grid=(v,by)=>Math.round(v*by)/by
const told=(p,q,s)=>({at:p.toArray().map(v=>grid(v,1e6)),turn:q.toArray().map(v=>grid(v,1e7)),scale:s.toArray().map(tidy)})

// A matrix as place, turn and stretch (below 0 when it mirrors), or null when
// it slants: then the corners themselves have to be moved.
function apart(matrix){
  matrix.decompose(place,turn,size)
  test.compose(place,turn,size)
  const a=matrix.elements,b=test.elements,most=Math.max(Math.abs(size.x),Math.abs(size.y),Math.abs(size.z))
  if(!(most>0))return null
  for(let i=0;i<12;i++)if(Math.abs(a[i]-b[i])>1e-4*most)return null
  return told(place,turn,size)
}
// Of a mesh that is to be drawn where physics has it: as turned as three.js
// has it, whichever way it is mirrored.
function frameOf(o){
  const a=apart(o.matrixWorld)
  if(!a)throw RangeError(`"${o.name||o.type}" is slanted by the objects it is in: physics cannot move that`)
  if(a.scale[0]>0)return a
  const above=o.parent?apart(o.parent.matrixWorld):null
  a.turn=(above?new Quaternion(...above.turn).multiply(o.quaternion):o.quaternion).toArray().map(v=>grid(v,1e7))
  return a
}
function baked(geometry,matrix,{points,triangles}=listsOf(geometry)){
  const out=new Float32Array(points.length),list=triangles.slice()
  for(let i=0;i<points.length;i+=3)point.set(points[i],points[i+1],points[i+2]).applyMatrix4(matrix).toArray(out,i)
  if(matrix.determinant()<0)for(let i=0;i<list.length;i+=3){const t=list[i];list[i]=list[i+1];list[i+1]=t}
  return {points:out,triangles:list}
}
// While one level is looked through: what is the same mesh again somewhere
// else. Gives {like, at, turn, size}, `like` being the first of its kind;
// without at it is that itself.
function family(){
  const find=createTwins(),known=new Map(),kin=(geometry,lists,unit)=>{
    if(!known.has(lists)){const like={geometry,lists,matters:[]};known.set(lists,!geometry.parameters&&find(lists.points,lists.triangles,{what:like,any:true,key:lists.sides,unit})||{like})}
    return known.get(lists)
  }
  // The same for whole things.
  kin.thing=createTwins()
  return kin
}
// The same place in what is stretched, or null when a turn would be another there.
function within([x,y,z],{at,turn}){
  if(!even(Math.abs(x),Math.abs(y))||!even(Math.abs(y),Math.abs(z)))return null
  const a=Math.sign(x),b=Math.sign(y),c=Math.sign(z)
  return {at:[at[0]*x,at[1]*y,at[2]*z].map(v=>grid(v,1e6)),turn:[turn[0]*b*c,turn[1]*a*c,turn[2]*a*b,turn[3]].map(v=>grid(v,1e7))}
}
// A list of materials that says the same as one before is that one.
function asBefore(lists,list){
  if(typeof list==='string')return list
  const same=lists.find(l=>l.length===list.length&&l.every((v,i)=>v===list[i]))
  if(!same)lists.push(list)
  return same??list
}
// A form somewhere else in the frame of its thing.
function moved(form,{at,turn}){
  if(!at.some(v=>v)&&Math.abs(turn[3])===1)return form
  const q=new Quaternion(...turn)
  if(form.at)at=point.fromArray(form.at).applyQuaternion(q).toArray().map((v,i)=>v+at[i])
  return {...form,at,turn:form.turn?q.multiply(new Quaternion(...form.turn)).toArray():turn}
}

// Objects -------------------------------------------------------------------

const materialsOf=o=>[o.material].flat().filter(Boolean)
// From where it is seen: 0 from outside, 1 from inside, 2 both.
const seen=o=>{const sides=new Set(materialsOf(o).map(m=>m.side));return sides.size===1?[...sides][0]:2}
// A room, a tunnel, a dome: what is only seen from inside stops whoever is in
// it, and is no block.
function fromInside(lists){
  if(!lists)return lists
  if(!lists.inside){
    const t=lists.triangles.slice();for(let i=0;i<t.length;i+=3){const a=t[i];t[i]=t[i+1];t[i+1]=a}
    lists.inside={...lists,triangles:t,sides:'front'}
  }
  return lists.inside
}
// What a mesh is made of: as told, as it says itself, as what it is in says
// (from), or as it is called ("Oak_Wood_02" is wood).
function matterOf(o,material,given,known,from=null){
  const told=typeof given==='function'?given(o,material):typeof given==='string'?given:given?.[material?.name]??given?.[o.name]
  return told??wishOf(o)?.matter??material?.userData?.matter??from??matterCalled(material?.name,known)??matterCalled(o.name,known)??'plain'
}
// Leaves and grass, water and sky: nobody runs into them. What that is is said
// by the material (userData.foliage), then by its name or that of the mesh.
// Being cut out of cards says little: plant pots, lamps and railings are too.
// So what is cut out and has no name that helps is looked at piece by piece
// (withoutLeaves() in coarse.js). Gives 0 for what is not felt, 1 for what is
// to be looked at, 2 for what is.
function felt(o,m,known){
  if(m.isSpriteMaterial)return 0
  if(m.userData?.foliage!==undefined)return m.userData.foliage?0:2
  const cut=m.alphaTest>0||!!m.alphaMap
  return feltCalled(m.name,cut,known)??feltCalled(o.name,cut,known)??(cut?1:2)
}
const feels=(o,known)=>materialsOf(o).reduce((n,m)=>Math.max(n,felt(o,m,known)),o.material?0:2)
// Of a mesh of several materials: the triangles of those that are felt, or all
// of them. of: which they were.
function feltOnly(o,known){
  const lists=listsOf(o.geometry),groups=o.geometry.groups,keep=lists&&groups?.length?materialsOf(o).map(m=>felt(o,m,known)>0):[true]
  if(keep.every(k=>k))return lists
  const key=keep.join()
  if(!lists.parts)lists.parts=new Map()
  if(!lists.parts.has(key)){
    const use=new Uint8Array(lists.triangles.length/3)
    for(const {start,count,materialIndex} of groups)if(keep[materialIndex])use.fill(1,Math.max(0,(start-lists.from)/3),Math.max(0,(start+count-lists.from)/3))
    const of=[],out=[];use.forEach((u,t)=>{if(u){of.push(t);out.push(...lists.triangles.subarray(t*3,t*3+3))}})
    lists.parts.set(key,{...listed(lists.points,Int32Array.from(out)),of:Int32Array.from(of)})
  }
  return lists.parts.get(key)
}

// Every mesh in an object that counts: use(mesh, instance or -1, matrix,
// what those it is in are made of). own(object, wish) takes what is a thing
// of its own: what says so itself, and what loose(object) says it of.
// group(object, ..) takes what has one form for all that is in it. removable(
// object) says of what else it stands still although it can move.
function eachMesh(root,{level=0,still=true,skip=null,loose=null,removable=null,own=null,group=null},use){
  root.updateWorldMatrix(true,true)
  const walk=(o,from,stays)=>{
    let wish=wishOf(o)
    const isAsked=o!==root&&o.visible&&(o.isMesh||o.children.length)
    if(loose&&wish===null&&isAsked){const free=loose(o);if(free)wish={type:'loose',asleep:true,...free}}
    // It is drawn as something that moves from the beginning.
    if(removable&&!stays&&isAsked&&wish!==false&&!(wish?.type&&wish.type!=='still')&&removable(o)){stays=true;o.userData.movingShadow=true}
    if(o!==root||still){
      if(wish===false)return
      // What the game moves is no part of what stands still, unless it says so,
      // or is what was asked for.
      if(!o.visible&&!wish||still&&o.userData?.movingShadow&&!wish&&!stays&&o!==root)return
      if(own&&wish?.type&&wish.type!=='still'){own(o,wish,from);return}
      if(group&&wish?.shape&&!o.isMesh){group(o,from);return}
    }
    from=wish&&wish.matter||from
    // Of a mesh that comes in several qualities one is enough.
    if(o.isLOD){const l=o.levels[Math.min(level,o.levels.length-1)];if(l)walk(l.object,from,stays);return}
    if(o.isMesh&&o.geometry?.attributes?.position&&!(still&&o.isSkinnedMesh)&&(wish||!skip?.(o))){
      if(!o.isInstancedMesh)use(o,-1,o.matrixWorld,from)
      else for(let i=0;i<o.count;i++){o.getMatrixAt(i,world);use(o,i,world.premultiply(o.matrixWorld),from)}
    }
    for(const c of o.children)walk(c,from,stays)
  }
  walk(root,null,false)
}
const kindOf=(shape,o)=>KINDS.includes(shape)?shape:bad(shape,o)
function bad(shape,o){throw RangeError(`"${o.name||o.type}" cannot have the form "${shape}". Known: ${KINDS.join(', ')}, or a shape of your own (shapes.js)`)}

// How an object, or one of its instances, lies in the axes of something that
// is at a place: {origin:{at, turn}, scale}, for what is to be drawn as it goes
// (shown.js). null when it is slanted.
export function placeIn(object,instance,{at,turn:q}){
  object.updateWorldMatrix(true,false)
  if(instance>=0){object.getMatrixAt(instance,whole);whole.premultiply(object.matrixWorld)}
  if(!apart(instance>=0?whole:object.matrixWorld))return null
  const f=instance>=0?apart(whole):frameOf(object),back=[-q[0],-q[1],-q[2],q[3]]
  return {origin:{at:turnVector(back,f.at.map((v,i)=>v-at[i])),turn:turnTurn(back,f.turn)},scale:f.scale}
}
// For a thing that moves, or one that stands alone: {items:[{made,scale}], ..}.
// A group becomes one thing of several forms; with a form named for all of
// it, one of that form around everything. It is where the object is, or where
// `at` and `turn` say. Of something that moves and has its origin far from
// itself (a chair saved in the axes of its room) the middle of its foot takes
// the place of that; `origin` then says where the object has its own, seen
// from there. kin: what else there is in the level, see family().
export function describeObject(object,{shape=null,matter=null,level=0,from=null,coarse,...given}={},known,kin=null){
  const wish=wishOf(object)||{},{at:put=null,turn:laid=null,most,close,...rest}={...wish,...given},still=rest.type==='still'
  coarse??=wish.coarse;delete rest.coarse
  delete rest.shape;delete rest.matter
  // Of what moves: how it is to be cut into pieces, and whether its surface is
  // only seen from outside.
  const cutOf=o=>({...most!==undefined&&{most},...close!==undefined&&{close},...seen(o)===0&&{sides:'front'}})
  shape??=wish.shape??'auto'
  object.updateWorldMatrix(true,true)
  // The engine must not merge it into what stands still.
  if(!still)object.userData.movingShadow??=true
  const ready=typeof shape==='object'?shape:null
  if(!ready)kindOf(shape,object)
  if(object.isInstancedMesh){
    if(put||laid)throw RangeError(`"${object.name}" has a place for each of its instances: set those, not at or turn`)
    const made=matterOf(object,materialsOf(object)[0],matter,known,from),items=[]
    for(let i=0;i<object.count;i++){
      object.getMatrixAt(i,whole)
      const a=apart(whole.premultiply(object.matrixWorld))
      if(!a)throw RangeError(`Instance ${i} of "${object.name}" is slanted: physics cannot move that`)
      items.push({scale:a.scale,made:{matter:made,at:a.at,turn:a.turn,shape:ready??formOf(object.geometry,a.scale,shape,still,object.name||object.type,{coarse,cut:cutOf(object),hollow:seen(object)===2})}})
    }
    // Its bounds are those of the first picture.
    if(!still){object.frustumCulled=false;object.instanceMatrix.setUsage(35048)}
    return {...rest,items}
  }
  const {at,turn:turned,scale}=frameOf(object),made=(o,of=wish.matter??from)=>matterOf(o,materialsOf(o)[0],matter,known,of)
  // One form out of all the meshes in it: [[mesh, matrix, what those it is in are made of], ..].
  const build=all=>{
    const hull=shape==='hull'&&!still
    if(all.length>1&&shape!=='auto'&&shape!=='mesh'&&!hull)return shape==='trunk'?trunkOf(together(object,all),scale,object.name||object.type):aroundAll(shape,all)
    const parts=all.map(([o,matrix,of])=>{
      const own=wishOf(o),p=apart(matrix),kind=o===object||hull?shape:kindOf(own?.shape??shape,o),cards=still&&!own&&feels(o,known)===1,all=own?listsOf(o.geometry):feltOnly(o,known),lists=still&&seen(o)===1?fromInside(all):all,lots=materialsOf(o)
      const f=p?formOf(o.geometry,p.scale,kind,still,o.name||o.type,{coarse:own?.coarse??coarse,cards,lists,cut:cutOf(o),hollow:seen(o)===2}):kind==='hull'&&still?{type:'hull',points:baked(o.geometry,matrix,lists).points}
        :{type:'mesh',...baked(o.geometry,matrix,lists),...still?{coarse:own?.coarse??coarse??COARSE,...lists.sides&&{sides:lists.sides},...cards&&{cards}}:{...cutOf(o),...kind==='hull'&&{most:1}}}
      return {...p?moved(f,p):f,matter:f.type==='mesh'&&lots.length>1&&o.geometry.groups?.length?byGroup(o,lots,matter,known,of,lists.of):made(o,of)}
    }),bent=still?[]:parts.filter(p=>p.type==='mesh')
    if(bent.length>1)parts.splice(0,Infinity,...parts.filter(p=>p.type!=='mesh'),...asOne(bent,known,hull))
    if(still&&parts.some(p=>p.type==='mesh'))return {type:'many',items:parts}
    if(parts.length===1&&!parts[0].at&&!parts[0].turn){const {matter:of,...alone}=parts[0];return typeof of==='string'?alone:parts[0]}
    return {type:'pieces',pieces:parts}
  }
  let form=ready,first=object,foot=null,twin=null
  if(!form){
    const back=new Matrix4().compose(new Vector3(...at),new Quaternion(...turned),one).invert(),all=[]
    const gather=skip=>eachMesh(object,{level,still:false,skip},(o,i,matrix,of)=>{if(listsOf(o.geometry)?.triangles.length)all.push([o,new Matrix4().multiplyMatrices(back,matrix),of??from])})
    // Its leaves are left out, unless it is nothing else.
    gather(o=>!feels(o,known))
    if(!all.length)gather(null)
    if(!all.length)throw RangeError(`"${object.name||object.type}" has no mesh that physics could take its form from. Give it a shape`)
    if(all.length===1||!object.isMesh)first=all[0][0]
    if(!still){
      const whole=wholeOf(all.map(([o,matrix])=>[wishOf(o)?listsOf(o.geometry):feltOnly(o,known),matrix]))
      foot=footOf(whole)
      if(kin){
        const like={form:null,foot},key=[shape,most,close,...all.map(([o,,of])=>[seen(o),wishOf(o)?.shape,...materialsOf(o).map(m=>matterOf(o,m,matter,known,of))])].join()
        twin=kin.thing(whole.points,whole.triangles,{what:like,key})
        if(twin)foot=twin.like.foot;else twin={like}
      }
    }
    form=twin?.at?twin.like.form:build(all)
    if(foot&&!twin?.at)form=lifted(form,foot.map(v=>-v))
    if(twin)twin.like.form=form
  }
  if(!foot&&!twin?.at)return {...rest,items:[{scale,made:{matter:made(first),at:put??at,turn:laid??turned,shape:form}}]}
  // How the axes of the form lie in those of the object, and the other way round.
  const f=new Quaternion(...twin?.turn??[0,0,0,1]),q=new Quaternion(...turned),o=new Vector3(...foot??[0,0,0]).applyQuaternion(f).add(place.fromArray(twin?.at??[0,0,0])),back=f.clone().invert(),un=v=>v.toArray().map(c=>grid(c,1e7))
  return {...rest,items:[{scale,made:{matter:made(first),at:put??o.clone().applyQuaternion(q).add(point.fromArray(at)).toArray().map(v=>grid(v,1e6)),turn:laid??un(q.multiply(f)),shape:form,
    origin:{at:o.negate().applyQuaternion(back).toArray().map(v=>grid(v,1e6)),turn:un(back)}}}]}
}
// Several meshes as one list, in metres: [[lists, matrix], ..].
function wholeOf(all){
  const sum=name=>all.reduce((n,[l])=>n+l[name].length,0),points=new Float32Array(sum('points')),triangles=new Int32Array(sum('triangles')),low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity]
  let i=0,j=0
  for(const [l,matrix] of all){
    for(let k=0;k<l.points.length;k+=3)point.fromArray(l.points,k).applyMatrix4(matrix).toArray(points,i+k)
    for(let k=0;k<l.triangles.length;k++){const c=l.triangles[k]+i/3;triangles[j+k]=c;for(let a=0;a<3;a++){const v=points[c*3+a];if(v<low[a])low[a]=v;if(v>high[a])high[a]=v}}
    i+=l.points.length;j+=l.triangles.length
  }
  return {points,triangles,low,high}
}
// The middle of its foot if the origin is far from all of it, else null.
function footOf({low,high}){
  const far=Math.max(...high.map((v,i)=>v-low[i]))/2
  return low.some((v,i)=>v>far||high[i]<-far)?[(low[0]+high[0])/2,low[1],(low[2]+high[2])/2].map(v=>grid(v,1e6)):null
}
// A whole form moved.
const lifted=(form,by)=>form.type==='pieces'?{...form,pieces:form.pieces.map(p=>lifted(p,by))}:{...form,at:(form.at??[0,0,0]).map((v,i)=>v+by[i])}
// Several meshes that move as one thing are cut into pieces as one, so what
// belongs together may become one piece: a bottle with its cap. Those that are
// only seen from outside for themselves, unless it is to be one hull. Groups
// that are equal are put together once.
const ones=new WeakMap(),numbers=new WeakMap()
let numbered=0
const numberOf=list=>{if(!numbers.has(list))numbers.set(list,++numbered);return numbers.get(list)}
function asOne(parts,known,hull=false){
  return hull?one(parts,parts.every(p=>p.sides)?'front':undefined):['front',undefined].flatMap(sides=>one(parts.filter(p=>p.sides===sides),sides))
  function one(own,sides){
    if(own.length<2)return own
    const {most,close}=own[0],key=own.map(p=>[numberOf(p.points),numberOf(p.triangles),p.stretch,p.at,p.turn,typeof p.matter==='string'?p.matter:numberOf(p.matter)].join(' ')).join()
    if(!ones.has(own[0].points))ones.set(own[0].points,new Map())
    const seen=ones.get(own[0].points)
    if(!seen.has(key)){
      const sum=name=>own.reduce((n,p)=>n+p[name].length,0),points=new Float32Array(sum('points')),triangles=new Int32Array(sum('triangles')),matter=new Uint8Array(triangles.length/3)
      let i=0,j=0
      for(const p of own){
        whole.compose(place.fromArray(p.at??[0,0,0]),turn.fromArray(p.turn??[0,0,0,1]),size.fromArray(p.stretch??[1,1,1]))
        for(let k=0;k<p.points.length;k+=3)point.fromArray(p.points,k).applyMatrix4(whole).toArray(points,i+k)
        const flip=whole.determinant()<0
        for(let k=0;k<p.triangles.length;k++)triangles[j+k]=p.triangles[flip?k-k%3+2-k%3:k]+i/3
        if(typeof p.matter==='string')matter.fill(known.get(p.matter)??0,j/3,(j+p.triangles.length)/3);else matter.set(p.matter,j/3)
        i+=p.points.length;j+=p.triangles.length
      }
      const same=own.every(p=>p.matter===own[0].matter)&&typeof own[0].matter==='string'
      seen.set(key,{points,triangles,matter:same?own[0].matter:matter})
    }
    return [{type:'mesh',...seen.get(key),...sides&&{sides},...most!==undefined&&{most},...close!==undefined&&{close}}]
  }
}
// One simple form around several meshes: [[mesh, matrix], ..].
function aroundAll(shape,all){
  const out=[],low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity]
  for(const [o,matrix] of all){
    const p=cornersOf(listsOf(o.geometry))
    for(let i=0;i<p.length;i+=3){
      const q=point.set(p[i],p[i+1],p[i+2]).applyMatrix4(matrix).toArray()
      out.push(...q)
      for(let j=0;j<3;j++){low[j]=Math.min(low[j],q[j]);high[j]=Math.max(high[j],q[j])}
    }
  }
  return shape==='hull'?{type:'hull',points:Float32Array.from(out)}:around(shape,low,high)
}
// Several meshes as one, in the measure of the object they belong to. The
// same trees over and over are put together once.
const joined=new WeakMap()
function together(object,all){
  const back=object.matrixWorld.clone().invert(),from=all.map(([o])=>[o,new Matrix4().multiplyMatrices(back,o.matrixWorld)])
  const key=from.map(([o,m])=>`${o.geometry.id} ${listsOf(o.geometry).version} ${m.elements.map(v=>Math.round(v*1e4))}`).join(),first=from[0][0].geometry
  if(!joined.has(first))joined.set(first,new Map())
  const seen=joined.get(first)
  if(!seen.has(key)){
    const parts=from.map(([o,m])=>baked(o.geometry,m)),sum=name=>parts.reduce((n,p)=>n+p[name].length,0),points=new Float32Array(sum('points')),triangles=new Int32Array(sum('triangles'))
    let i=0,j=0
    for(const p of parts){points.set(p.points,i);triangles.set(p.triangles.map(v=>v+i/3),j);i+=p.points.length;j+=p.triangles.length}
    seen.set(key,listed(points,triangles))
  }
  return seen.get(key)
}

// A whole level: {still, things}. still is all that stands still in it, as one
// thing, or null; things are those of their own: [{object, items:[{made,
// scale}], ..}], described as for describeObject. loose: an expression for the
// names of what is loose, or a function that is asked about every object and
// group and says true or what else there is to say: {matter, mass, shape, ..}.
// Loose things sleep as they are until something touches them.
export function describeLevel(root,options,known){
  const kin=family(),{things,...still}=describeScenery(root,options,known,kin)
  return {still:still.items.length?still:null,things:gathered(things).map(([object,wish,from])=>({object,...describeObject(object,{...wish!==wishOf(object)&&wish,from},known,kin)}))}
}
const nameOf=o=>o.userData?.name??o.name
const free=loose=>loose instanceof RegExp?o=>loose.test(nameOf(o)):loose
// Meshes with one name and one place in the same object, of different
// materials, that touch: that is one thing, saved with a mesh for each of its
// materials. It gets a group.
function gathered(things){
  const by=new Map(),out=[]
  for(const [o,wish,from] of things){
    const name=nameOf(o)
    if(wish===wishOf(o)||!o.isMesh||o.isInstancedMesh||!name){out.push([[o],wish,from]);continue}
    const {low,high}=listsOf(o.geometry),box=new Box3(new Vector3(...low),new Vector3(...high)).applyMatrix4(o.matrixWorld),key=`${o.parent.id} ${name} ${o.matrix.elements}`,materials=materialsOf(o).map(m=>m.name||m.uuid)
    box.expandByScalar(box.getSize(size).length()*.01)
    if(!by.has(key))by.set(key,[])
    const before=by.get(key).find(e=>e.box.intersectsBox(box)&&!materials.some(m=>e.materials.has(m)))
    if(before){before.box.union(box);before.all.push(o);for(const m of materials)before.materials.add(m);continue}
    const e={all:[o],box,materials:new Set(materials)};by.get(key).push(e);out.push([e.all,wish,from])
  }
  return out.map(([all,wish,from])=>{
    if(all.length<2)return [all[0],wish,from]
    const group=new Group();group.name=nameOf(all[0]);all[0].parent.add(group);group.add(...all)
    return [group,wish,from]
  })
}

// All that stands still in an object, as one thing: {type, shape, items, ..}.
// skip(object): true for what is to be left out, false for what is not; where
// it says neither, leaves, water and sky are, as well as what moves, what is
// not seen and what says so itself. things: what is to be a thing of its own.
// removable: an expression for the names, or a function that is asked about every
// object and group, of what somebody may take out of it later (physics.add):
// from now on that is drawn as something that can move.
// coarse: by how many metres at most what is felt may be off from what is
// seen (.01; nearly everywhere it is less than half of that); 0 for every
// triangle as it is.
export function describeScenery(root,{matter=null,shape='auto',skip=null,loose=null,removable=null,level=0,coarse,...rest}={},known,kin=family()){
  const items=[],what=[],things=[]
  let last=null,made=null,lots=null,lists=null,cards=false
  const group=(o,from)=>{
    const {made:{at,turn,shape,matter:own}}=describeObject(o,{type:'still',level,matter,from,coarse},known).items[0]
    items.push({...moved(shape,{at,turn}),matter:own});what.push({object:o,instance:-1})
  }
  eachMesh(root,{level,skip:o=>skip?.(o)??!feels(o,known),loose:free(loose),removable:free(removable),own:(...thing)=>things.push(thing),group},(o,instance,matrix,from)=>{
    const wish=wishOf(o),kind=wish?.shape??shape,ready=typeof kind==='object'?kind:null,own=wish?.coarse??coarse
    if(o!==last){
      last=o;lots=materialsOf(o);made=matterOf(o,lots[0],matter,known,from)
      const asked=wish||skip?.(o)===false
      lists=asked?listsOf(o.geometry):feltOnly(o,known);if(seen(o)===1)lists=fromInside(lists)
      cards=!asked&&feels(o,known)===1
      if(!ready)kindOf(kind,o)
    }
    const p=apart(matrix)
    if(ready&&!p)throw RangeError(`"${o.name||o.type}" is slanted: it cannot have a shape of its own`)
    const {like,...twin}=p&&!ready&&lists?.triangles.length?kin(o.geometry,lists,Math.max(...p.scale.map(Math.abs))):{},put=twin.at&&within(p.scale,twin),of=put?like:{geometry:o.geometry,lists}
    let form=ready?{...ready}:p?formOf(of.geometry,put?p.scale.map(v=>v*twin.size):p.scale,kind,true,o.name||o.type,{coarse:own,cards,lists:of.lists,hollow:seen(o)===2}):lists?.triangles.length?{type:'mesh',...baked(o.geometry,matrix,lists),coarse:own??COARSE,...lists.sides&&{sides:lists.sides},...cards&&{cards}}:null
    if(!form)return
    if(put)form=moved(form,put)
    if(p)form=moved(form,p)
    items.push({...form,matter:form.type==='mesh'&&lots.length>1&&o.geometry.groups?.length?asBefore(like?.matters??[],byGroup(o,lots,matter,known,from,lists.of)):form.matter??made})
    what.push({object:o,instance})
  })
  return {type:'still',shape:{type:'many',items},items:what,things,...rest}
}
// One material for each triangle, or for some of them.
const grouped=new WeakMap()
function byGroup(o,materials,given,known,within,some=null){
  const list=materials.map(m=>known.get(matterOf(o,m,given,known,within))??0),{from,triangles}=listsOf(o.geometry),key=list.join()+' '+(some?.length??'')
  if(!grouped.has(o.geometry))grouped.set(o.geometry,new Map())
  const seen=grouped.get(o.geometry)
  if(!seen.has(key)){
    const of=new Uint8Array(triangles.length/3).fill(list[0])
    for(const {start,count,materialIndex} of o.geometry.groups)of.fill(list[materialIndex]??list[0],Math.max(0,(start-from)/3),Math.max(0,(start+count-from)/3))
    seen.set(key,some?Uint8Array.from(some,t=>of[t]):of)
  }
  return seen.get(key)
}
