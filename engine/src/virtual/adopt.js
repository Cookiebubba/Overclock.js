// Everything in a scene as virtual geometry, without being told how
// (index.js, virtualGeometry).
//
// Meshes, instanced meshes and characters stay in the scene as they are: a
// game goes on moving, hiding, recolouring and removing them, and adding
// others, and this follows. Three goes on drawing an object until its
// clusters are ready, and draws for good whatever is not taken. What it is
// not to draw is known by `world.hidden` alone. On the object there is no
// sign of it, and a game that looks through its scene finds what it put there.
import * as T from "../../node_modules/three/build/three.webgpu.js"
import {compiling} from '../render/three-adapter.js'
import {readerOf,valuesOf} from '../mesh-numbers.js'
import {asksOf,casts,listOf,listsIn,numberOf,ofEach,onCard,markOf,told,LOCAL,ITSELF,EACH,NUMBERS,SO_FAR,MIRROR,SHUT,WHICH,CARD,WHERE} from './asks.js'
import {mirrors,texturesOf} from './nodes.js'
import {OWN_WORDS} from './shaders.js'
import {onAdded,wasAt} from './hooks.js'
import {worldOf} from '../scene/limbs.js'
import {dueEntries} from './due.js'
import {skins} from './skins.js'
import {handMade,levelsKey,lodOf,picksLevels,thingsIn,unseen} from './units.js'
import {changed,cutOf,inherit,restless} from './changes.js'
import {exchanges,inPlaceOf,sameThing,MANY} from './exchange.js'
import {rangeOf} from './objects.js'

// How many morph targets change its shape, and whether they do or bones.
const targetsOf=o=>o.morphTargetInfluences?(o.geometry.morphAttributes.position??o.geometry.morphAttributes.normal)?.length??0:0
const poses=o=>!!o.isSkinnedMesh||targetsOf(o)>0

// What a pose hangs on together with others, a shirt with the body in it, and
// where on that it was hung (layers.js). A helmet that is fixed to a bone
// belongs to it too (carried), and so does the hair beside a face that only
// changes its shape, but not a whole world beside a face. hung: where a bone
// was then, the other way round.
const FAMILY=128,hung=new WeakMap(),faces=new WeakMap()
function rigOf(o){
  if(o.isInstancedMesh)return null
  let bone=o.skeleton?.bones[0]??o.parent
  if(o.skeleton)o.skeleton.bones.forEach((b,i)=>{if(b&&!hung.has(b))hung.set(b,o.skeleton.boneInverses[i])})
  while(bone&&!bone.isBone)bone=bone.parent
  if(bone){
    let rig=bone
    while(rig.parent?.isBone)rig=rig.parent
    return {rig,carried:!o.skeleton,bind:o.skeleton?o.bindMatrix.elements:()=>{
      let on=bone
      while(on&&!hung.has(on))on=on.parent
      return on&&new T.Matrix4().copy(hung.get(on)).invert().multiply(new T.Matrix4().copy(on.matrixWorld).invert()).multiply(o.matrixWorld).elements
    }}
  }
  const {parent}=o
  if(o.skeleton||!parent)return poses(o)?{rig:o.skeleton??o,bind:(o.bindMatrix??o.matrix).elements}:null
  let known=faces.get(parent)
  if(known?.n!==parent.children.length)faces.set(parent,known={n:parent.children.length,any:parent.children.length<=FAMILY&&parent.children.some(c=>!c.isSkinnedMesh&&targetsOf(c)>0)})
  return known.any?{rig:parent,bind:o.matrix.elements}:null
}

// A mirror image, by a negative scale. Three then draws its other faces, by the
// object alone and not by each of its instances.
const mirrored=o=>o.matrixWorld.determinant()<0

// What Three has to draw as a whole, and with it all that is in it.
const whole=p=>p.userData.noVirtual?ASKED:p.isClippingGroup?'in a group that clips':p.isBundleGroup?'in a bundle that is recorded once':p.isGroup&&p.renderOrder?'in a group with an order of its own':null
const heldBy=o=>{let reason=null;for(let p=o;p;p=p.parent)reason=whole(p)??reason;return reason}
const ASKED='asked to be left alone'

// Why Three keeps drawing a mesh, or null when it can be taken.
function meshReason(o){
  const g=o.geometry
  if(o.userData.viewInstance||o.userData.clusterDag||o.userData.pulled||g?.indirect)return 'made by a renderer'
  // `noDag` is for what a renderer of its own draws. It was also the only
  // way to keep a character out of clusters that could not take a pose.
  if(o.userData.noDag&&!o.isSkinnedMesh)return ASKED
  const held=heldBy(o)
  if(held)return held
  if(!g?.attributes?.position||!partsOf(o).some(p=>rangeOf(g,p.range).count))return 'no triangles'
  if(o.isInstancedMesh&&(o.isSkinnedMesh||o.morphTexture||targetsOf(o)))return 'instances that have bones or morph targets'
  if(g.morphAttributes.color?.length&&[o.material].flat().some(m=>m?.vertexColors))return 'morph targets that change its colours'
  if(numbered(o)||g.isInstancedBufferGeometry||!o.isInstancedMesh&&Object.values(g.attributes).some(ofEach))return 'instances of a custom kind'
  if(o.isInstancedMesh&&(onCard(o.instanceMatrix)||onCard(o.instanceColor)))return ON_CARD
  if(restless(g)||restless(o)||Object.values(g.attributes).some(a=>!ofEach(a)&&(onCard(a)||a.usage!==undefined&&a.usage!==T.StaticDrawUsage)))return CHANGES
  if(o.customDepthMaterial||o.customDistanceMaterial)return 'a depth material of its own'
  if(o.occlusionTest)return 'asked whether something hides it'
  if(o.isBatchedMesh&&told(o))return 'a batch that is told before it is drawn'
}
// A mesh that says itself how many there are of it.
const numbered=o=>o.count>1&&!o.isInstancedMesh&&!o.isBatchedMesh
// asks(): what it asks of the object (asks.js), if nothing else settles it.
function materialReason(m,o,asks){
  if(!m)return 'no material'
  if(m.transparent||m.transmission>0||m.transmissionNode||m.backdropNode||m.alphaHash)return 'see-through'
  if(m.wireframe)return 'wireframe'
  // What does not leave its depth behind is covered by what is drawn after it,
  // what does not ask for it covers what was drawn before, and what is added to
  // the picture adds to that.
  if(!m.depthWrite||!m.depthTest||m.depthFunc!==T.LessEqualDepth&&m.depthFunc!==T.LessDepth||m.blending!==T.NormalBlending&&m.blending!==T.NoBlending)return 'looks another way with each order of draws'
  if(mirrors.has(m))return 'a mirror'
  if(m.isShaderMaterial||m.vertexNode||m.geometryNode||m.onBeforeCompile!==T.Material.prototype.onBeforeCompile)return 'a shader written by hand'
  if(m.displacementMap)return 'displacement'
  const what=asks()
  if(what&SHUT)return 'a shader that nobody can look into'
  if(what&MIRROR)return 'a mirror'
  if(what&SO_FAR)return 'shows what has been drawn before it'
  if(what&NUMBERS)return 'reads by the number of a vertex'
  if(what&CARD)return ON_CARD
  if(m.positionNode&&!(o.userData.slack>=0||m.userData.slack>=0))return 'moves its vertices without saying how far (userData.slack, in metres)'
}
// Its ranges of triangles, each with a material. (Nobody draws one whose
// material is missing.)
function partsOf(o){
  const g=o.geometry
  if(!Array.isArray(o.material))return [{geometry:g,material:o.material}]
  return g.groups.filter(p=>o.material[p.materialIndex]).map(({start,count,materialIndex})=>({geometry:g,material:o.material[materialIndex],range:{start,count}}))
}
// Its numbers as a shader reads them. Colours can be bytes that stand for parts.
const realsOf=a=>a.normalized||a.isFloat16BufferAttribute?valuesOf(a):a.array
// How long a model is kept that nothing uses, and how long a new object
// waits for its clusters before Three gets ready to draw it, in milliseconds.
const REST=2e4,PATIENCE=150
// What comes and goes twice in so many milliseconds goes on doing it.
const OFTEN=1000
// Where each of many was in the last picture is known from the first change on.
// Of more than these, for whom that takes as much room again, from the second.
const PAIRS=4096
// Of a scene that is drawn several times a frame, say once with all in black
// but what glows. It would have to become other clusters each time.
const SWAPPED='a material that is swapped between two pictures of a frame'
const ASKS='a batch whose material asks which of its things it is on, or something of the batch'
const ON_CARD='instances of which only the card knows where they are or what they have'
const TOO_MANY='more than fifteen numbers for each instance'
const CHANGES='vertices that change'
const UNSEEN='a material that is not visible'
// Instances from which on one of them is taken for one of a crowd.
const CROWD=64
// How many of the things that went wrong are remembered.
const TOLD=200
// How many comparisons there may be of what comes with what has gone, and how much
// of that is remembered until the next picture.
const MOST=2**16
// About where something is, as its least x, y and z and its greatest, from some of
// its corners and some of its places. Null where nothing is.
const corner=/*@__PURE__*/new T.Vector3(),spot=/*@__PURE__*/new T.Matrix4()
const empty=()=>[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity]
const add=(to,x,y,z)=>{to[0]=Math.min(to[0],x);to[1]=Math.min(to[1],y);to[2]=Math.min(to[2],z);to[3]=Math.max(to[3],x);to[4]=Math.max(to[4],y);to[5]=Math.max(to[5],z)}
const around=(to,own,m)=>{for(let k=0;k<8;k++){corner.set(own[k&1?3:0],own[k&2?4:1],own[k&4?5:2]).applyMatrix4(m);add(to,corner.x,corner.y,corner.z)}}
// The same of a shape, in its own space.
function extentOf(geometry){
  const p=geometry?.attributes.position,n=p?.array||p?.data?.array?p.count:0,own=empty()
  for(let i=0,step=Math.max(1,n>>8);i<n;i+=step)add(own,p.getX(i),p.getY(i),p.getZ(i))
  return n?own:null
}
function boxOf(objects){
  const box=empty()
  for(const o of objects){
    const own=extentOf(o.geometry),many=o.isInstancedMesh?o.count:1
    if(own)for(let i=0,step=Math.max(1,many>>6);i<many;i+=step){
      if(o.isInstancedMesh)spot.fromArray(o.instanceMatrix.array,i*16).premultiply(o.matrixWorld)
      else spot.copy(o.matrixWorld)
      around(box,own,spot)
    }
    for(const b of o.skeleton?.bones??[])if(b){const {rows,at}=worldOf(b);add(box,rows[at+12],rows[at+13],rows[at+14])}
  }
  return box[0]<=box[3]?box:null
}

// skip(object): leave it to Three. watch: look for objects that are added
// later, a part of the scene a frame. ready: how many of the first meshes
// to wait for before the promise settles; the rest follow as they are cooked.
export function virtualSceneGeometry(world,{renderer,scene,skip=null,watch=true,moving=null}={}){
  const known=new WeakMap(),live=new Set(),models=new Map(),problems=[],swapped=new WeakSet(),{hidden,guests}=world
  // past: the frame of the last picture before this one's. Three counts turns of
  // the screen, and a game need not draw in each. nth: how many frames there have
  // been here. What takes turns goes by this one: the other may go up by two each time.
  let frame=-1,past=-1,nth=0,cooking=0,coming=0,taken=0,closed=false,warned=false
  // What is left to Three is looked at again when it is something else, or has
  // come to rest. Three follows some of what a material is without being told by
  // its version.
  const stampOf=m=>Array.isArray(m)?m.reduce((s,x)=>Math.imul(s,31)+stampOf(x)+(x?.id??0)|0,7):m?m.version*2**17+m.depthFunc*2**14+(m.polygonOffset?2**13:0)+(m.stencilWrite?2**12:0)+(m.shadowSide===null?0:m.shadowSide+1)*2**10+m.blending*128+m.side*32+(m.visible?16:0)+(m.transparent?8:0)+(m.depthWrite?4:0)+(m.depthTest?2:0)+(m.wireframe?1:0):0
  const lookOf=o=>({geometry:o.geometry,material:o.material,stamp:stampOf(o.material),glass:mirrors.known,apart:apart(o),cut:cutOf(o.geometry),restless:restless(o.geometry)||restless(o)})
  const leave=(o,reason)=>known.set(o,{left:reason,held:heldBy(o),...lookOf(o)})
  function another(o,then){
    const {geometry:g}=o,now=performance.now(),cut=then.cut===null?null:cutNow(g)
    if(then.geometry!==g)changed(o,g?.id,now)
    else if(then.cut!==cut)changed(g,cut,now)
    return then.geometry!==g||then.cut!==cut||then.restless!==(restless(g,now)||restless(o,now))||then.material!==o.material||then.glass!==mirrors.known||then.stamp!==stampOf(o.material)||then.apart!==apart(o)
  }
  // What is new and not to be seen has no clusters made of it until it is: many
  // a game has walls that only its physics knows.
  const reasonNow=o=>reasonFor(o)??(unseen(o.material)?UNSEEN:null)
  const reasonFor=o=>skip?.(o)?ASKED:swapped.has(named(o))?SWAPPED:meshReason(o)??partsOf(o).map(p=>p.material?.visible===false?null:materialReason(p.material,o,()=>asksOf(renderer,scene,p.material,named(o)))).find(Boolean)??(o.isBatchedMesh&&asksWhich(o)?ASKS:listsReason(listsOf(o,spaceOf(o))))

  // The one that is in the scene: a batch, for the things in it. And its
  // place among those that Three draws at one depth.
  const named=o=>o.batch??o
  const rankOf=o=>named(o).renderOrder*2**32+named(o).id

  // What a material asks about where its object is has an answer in a draw that
  // many share, too (objects.js). An object is where its placement says. A mesh or
  // a batch that has many in it has a record of its own for that, unless it stands
  // at the origin: a place in it is one in the world then.
  const asked=o=>{const whole=named(o);return [o.material].flat().reduce((what,m)=>what|(m&&m.visible?asksOf(renderer,scene,m,whole):0),0)}
  const spaceOf=(o,alone=standing(o))=>alone||!(asked(o)&(LOCAL|WHERE))?null:!o.isInstancedMesh?'own':same(named(o).matrixWorld.elements,IDENTITY)?'world':'twin'
  const twins=new Map()
  function stand(entry,is){
    const whole=named(entry.object),twin=twins.get(whole)??{users:0,at:null}
    if(is===!!entry.stands)return
    entry.stands=is
    twin.users+=is?1:-1
    if(twin.users===1&&is){twin.at=world.scene.addTwin(null,whole.matrixWorld.elements);twins.set(whole,twin)}
    else if(!twin.users){twins.delete(whole);world.scene.removeTwin(twin.at)}
  }
  // What each of many has for itself: what their geometry has for them, what
  // comes with their materials, which of them it is, and where that is which they
  // are in.
  const NONE=[]
  function listsOf(o,space=null){
    if(!o.isInstancedMesh)return NONE
    const all=new Map(),{attributes}=o.geometry
    for(const [name,a] of Object.entries(attributes))if(ofEach(a)){
      const list=listOf(name,a,{now:()=>attributes[name]})
      all.set(name,list&&{...list,as:a})
    }
    let what=0
    for(const m of [o.material].flat())if(m?.visible){
      what|=asksOf(renderer,scene,m,o)
      for(const [name,of] of listsIn(renderer,scene,m,o))if(!all.has(name))all.set(name,of(o))
    }
    if(what&WHICH)all.set('#',{name:'#',size:1,whole:'uint',at:i=>i,version:()=>0})
    if(space==='twin')all.set('@',{name:'@',size:1,whole:'uint',at:()=>twins.get(named(o)).at.at,version:()=>0})
    return [...all.values()]
  }
  const listsReason=all=>all.includes(null)?ON_CARD:all.some(l=>l.size>4)||all.reduce((n,l)=>n+l.size,0)>OWN_WORDS.length?TOO_MANY:null
  const numbersOf=(all,n)=>all.flatMap(({size,whole,at})=>Array.from({length:size},(_,k)=>(whole?Uint32Array:Float32Array).from({length:n},(_,i)=>at(i,k))))
  // Does where it is, or where it has holes, hang on what its material says?
  const shaped=o=>[o.material].flat().some(m=>m&&(m.positionNode||m.castShadowPositionNode||m.maskNode||m.maskShadowNode||m.castShadowNode||m.alphaTest>0))

  // One cooked mesh for each geometry and set of materials.
  function modelFor(o,moves,alone,space){
    // (All of them for one that is switched off just now.)
    const cast=casts(renderer,o),receive=o.receiveShadow,parts=partsOf(o).filter(p=>p.material?.visible!==false||unseen(o.material))
    const crowd=o.isInstancedMesh&&o.instanceMatrix.count>=CROWD,over=alone&&o.isInstancedMesh&&mirrored(o)
    const slack=Math.max(0,o.userData.slack??0,...parts.map(p=>p.material.userData.slack??0))
    const key=[o.geometry.uuid,cutOf(o.geometry),cast,receive,moves,crowd,!!o.isSkinnedMesh,poses(o),!!o.instanceColor,alone?o.uuid+apart(o)+over:'',space,...parts.map(p=>p.material.uuid+':'+stampOf(p.material)+(p.range?.start??''))].join('/')
    let m=models.get(key)
    if(!m){
      m={key,users:0,rests:Infinity,slack,box:o.isInstancedMesh?extentOf(o.geometry):null,value:null,promise:null}
      models.set(key,m)
      cooking++
      m.promise=world.model(parts.map(p=>({...p,cast,receive,asks:asksOf(renderer,scene,p.material,named(o)),wind:slack>0,skin:o.isSkinnedMesh?o:null,morph:targetsOf(o)>0})),{moves,posed:poses(o),sway:slack>0?{slack}:null,tinted:!!o.instanceColor,own:listsOf(o,space).map(({name,size,whole,as})=>({name,size,whole,as})),crowd,alone:alone?o:null,space,mirrored:over,later:true,rank:named(o).id,like:named(o)})
        .then(v=>{m.value=v;return v}).finally(()=>{cooking--})
      m.promise.catch(()=>{})
    }
    return m
  }
  // A model that nothing uses any more is kept a while: a game that shows
  // a thing again, or turns it red for a moment, does so more than once.
  function release(m,at=performance.now()){if(--m.users<=0)m.rests=at}
  function forget(before){
    for(const m of models.values()){
      if(m.users>0||m.rests>before)continue
      models.delete(m.key)
      m.gone=true
      m.promise.then(v=>world.removeModel(v),()=>{})
    }
  }
  const inside=o=>{for(let p=o;p;p=p.parent)if(p===scene)return true;return false}
  // The same for objects that were taken out of the scene. One that comes
  // back later is found again like any other.
  function tidy(before){
    for(const unit of [...units.values()])if(inside(unit.of))unit.gone=undefined;else if((unit.gone??=performance.now())<=before)part(unit)
    for(const entry of [...live])if(entry.gone<=before&&!isPending(entry)&&!inside(entry.object))drop(entry)
    forget(before)
  }
  const matrix=new T.Matrix4(),turned=new T.Matrix4()
  // Of instances that move there is room for as many as the mesh can hold.
  const roomOf=(o,moves)=>moves?o.instanceMatrix.count:o.count
  function matricesOf(o,moves){
    const n=roomOf(o,moves),out=new Float32Array(n*16),{array}=o.instanceMatrix,w=o.matrixWorld.elements
    // (Written out, for there can be a hundred thousand of them in one frame.)
    for(let i=0;i<n*16;i+=4){
      const x=array[i],y=array[i+1],z=array[i+2],t=array[i+3]
      out[i]=w[0]*x+w[4]*y+w[8]*z+w[12]*t;out[i+1]=w[1]*x+w[5]*y+w[9]*z+w[13]*t;out[i+2]=w[2]*x+w[6]*y+w[10]*z+w[14]*t;out[i+3]=t
    }
    return out
  }
  function tintsOf(o,moves){
    if(!o.isInstancedMesh||!o.instanceColor)return null
    const n=roomOf(o,moves),out=new Float32Array(n*3).fill(1)
    out.set(realsOf(o.instanceColor).subarray(0,Math.min(n,o.instanceColor.count)*3))
    return out
  }
  const looks=o=>[o.geometry.uuid,cutOf(o.geometry),o.skeleton?.uuid,casts(renderer,o),o.receiveShadow,o.instanceColor?.uuid??!!o.instanceColor,...(Array.isArray(o.material)?o.material:[o.material]).map(m=>m?.uuid+','+stampOf(m)+(mirrors.has(m)?',mirror':''))].join('/')
  // Does its material ask for what a draw that it shares cannot say? Where a thing
  // is that bones or morph targets move, for one: only they know. What each of an
  // InstancedMesh has goes with it, but not what each of a batch has.
  const asksWhich=o=>!!(asked(o)&(ITSELF|(poses(o)?LOCAL|WHERE:0)|(named(o).isBatchedMesh?EACH:0)))
  const apart=o=>(o.renderOrder!==0?4:0)+(o.layers.mask!==1?2:0)+(told(o)?1:0)+(numbered(o)?8:0)+(o.occlusionTest?16:0)
  // A draw of its own for what comes in an order of its own, is not for every
  // camera or is told when it is drawn, and for a material that asks which
  // object it is on. The instances of a mesh have one together.
  const standing=o=>!!apart(o)||asksWhich(o)
  async function take(o,unit=null){
    const alone=standing(o),seen=known.get(o)?.left
    const entry={object:o,unit,alone,space:spaceOf(o,alone),stands:false,there:!world.drawing(),moves:alone&&!o.isInstancedMesh||poses(o)||o.isInstancedMesh&&o.instanceMatrix.usage!==T.StaticDrawUsage||!!moving?.(named(o)),looks:looks(o),shape:o.geometry,cut:cutOf(o.geometry),cast:casts(renderer,o),receive:o.receiveShadow,mirrored:mirrored(o),apart:apart(o),model:null,want:null,coming:null,handle:null,standing:false,shown:false,been:false,now:null,settling:false,count:o.count,version:o.instanceMatrix?.version}
    known.set(o,entry)
    unit?.entries.add(entry)
    const placed=place(entry)
    // What Three draws already goes on until then. It draws none of a batch
    // that has become clusters, unless it is told to.
    if(placed&&!live.has(entry)&&!seen&&(!unit||unit.open)){
      if(world.running())cover(entry)
      else if(unit)back(entry)
    }
    await placed
  }
  // Three goes on with it after all, and with what belongs to it.
  function refuse(o,unit,reason){
    if(unit)return part(unit,reason)
    if(live.has(known.get(o)))drop(known.get(o))
    leave(o,reason)
  }
  // Is something else on its way for it than what stands there now?
  const isPending=entry=>entry.want!==entry.model
  // At once if its model is there already, or a promise. Whatever it was
  // that it waited for before is of no use then.
  function place(entry,m=modelFor(entry.object,entry.moves,entry.alone,entry.space)){
    const {unit}=entry
    if(entry.want===m&&isPending(entry))return entry.coming
    m.users++
    entry.want=m
    if(m.value)return settle(entry,m)
    // A hundred thousand objects may be ready at the same moment. Three goes on
    // with each until its turn comes. What is not to be seen at all does not wait.
    const n=entry.object.isInstancedMesh?roomOf(entry.object,entry.moves):1
    world.expect(n);coming++
    return entry.coming=m.promise.then(()=>closed||covered.has(unit??entry)?null:world.inTurn(n)).then(()=>settle(entry,m),e=>{
      const {object:o}=entry
      release(m)
      if(closed)return forget(Infinity)
      problems.push((o.name||o.type)+': '+(e.message??e))
      if(problems.length>TOLD)problems.shift()
      uncover(entry)
      if(known.get(o)===entry&&entry.want===m)refuse(o,entry.unit,'could not be cooked: '+(e.message??e))
    }).finally(()=>{world.expect(-n);coming--})
  }
  const visible=o=>{for(let p=o;p;p=p.parent){if(!p.visible)return false;if(p===scene)return !unseen(o.material)&&!none(o)}return false}
  function settle(entry,m){
    const {object:o,unit}=entry
    // (What was still being made when all of this ended is given back as soon
    // as it is there: nobody else will ask for it.)
    if(closed||known.get(o)!==entry||entry.want!==m){release(m);if(closed)forget(Infinity);return}
    if(unit&&!unit.open){
      unit.here.set(entry,m)
      open(unit)
      return
    }
    const before=entry.model,{handle}=entry,seen=!!handle&&entry.gone===undefined
    if(seen&&before.moving===m&&roomFor(entry))return goOver(entry,m)
    o.updateWorldMatrix(true,false)
    entry.model=m
    entry.made=entry.looks
    // What has been seen comes from where it was in its last picture, and
    // `follow` takes it on from there. At full precision, or everything would
    // seem to have moved a little.
    if(!handle||!entry.been||o.isInstancedMesh)entry.now=Float64Array.from(o.matrixWorld.elements)
    // It may have been turned over on the way. One with many in it that has a draw
    // of its own needs another one then: it is looked at again as if it had moved.
    if(entry.alone&&o.isInstancedMesh&&mirrored(o)!==entry.mirrored)entry.now[0]=NaN
    else entry.mirrored=mirrored(o)
    entry.room=o.instanceMatrix?.count
    if(entry.space==='twin')stand(entry,true)
    const lists=listsOf(o,entry.space)
    entry.lists=lists.map(list=>({list,seen:list.version()}))
    entry.handle=world.place(m.value,{matrices:o.isInstancedMesh?matricesOf(o,entry.moves):Float32Array.from(entry.now),tints:tintsOf(o,entry.moves),own:lists.length?numbersOf(lists,roomOf(o,entry.moves)):null,reach:unit?.reach??0,slack:m.slack,turned:!entry.alone&&entry.mirrored,rank:rankOf(o),roaming:o.isInstancedMesh&&entry.moves,...rigOf(o)})
    if(o.isInstancedMesh){
      Object.assign(entry,{version:markOf(o.instanceMatrix),count:o.count,colours:markOf(o.instanceColor)})
      if(entry.moves)world.show(entry.handle,o.count)
      // (All of them are written again before the next picture then.)
      if(entry.moves&&seen&&entry.handle){world.scene.carryOn(handle,entry.handle);entry.version=NaN}
    }
    if(poses(o)){
      // The new one first: if it is the same it goes on.
      const {pose}=entry
      takePose(entry)
      leavePose({pose})
      strike(entry)
    }
    if(!(entry.shown=trades.shows(entry)??visible(o)))world.show(entry.handle,false)
    if(entry.handle&&picked.has(named(o)))world.scene.putInto(entry.handle,world.picked)
    if(handle)world.remove(handle)
    if(entry.space!=='twin')stand(entry,false)
    if(before)release(before)
    if(!live.has(entry)){away(entry);live.add(entry);taken++;entry.since=pictures;trades.comes(entry);if(!unit)world.spend(o.geometry)}
    due.put(entry);due.soon(entry)
    // Shadow maps have shown it as Three draws it, from the first picture on.
    // Those that are kept still show one that has only now begun to move.
    if(covered.delete(entry)||!entry.moves||entry.standing)world.changed(entry.there)
    entry.standing=!entry.moves
    entry.there=false
  }
  // One that has stood still belongs on the lists of what moves from now on. In
  // that model everything else about it is the same, so it goes over where it
  // is, and until that is ready it moves in the one that it has. (So this is not
  // for one that has another look by now, of which `follow` does not know yet.)
  // False if it is Three's now.
  function begins(entry){
    const {object:o,model}=entry
    entry.moves=true
    entry.stirs=false
    if(entry.alone||isPending(entry)||!entry.handle||!roomFor(entry))return again(entry)
    if(!model.moving||model.moving.gone)model.moving=modelFor(o,true,false,entry.space)
    place(entry,model.moving)
    return true
  }
  // Of those that move there is room for as many as there may ever be.
  const roomFor=({object:o,handle})=>!o.isInstancedMesh||handle.count/handle.step>=o.instanceMatrix.count
  function goOver(entry,m){
    const {object:o,model,handle}=entry
    entry.model=m
    entry.room=o.instanceMatrix?.count
    world.pair(handle)
    world.become(handle,m.value,o.isInstancedMesh)
    release(model)
    if(entry.standing)world.changed()
    entry.standing=entry.there=false
  }
  // New while the game runs. Its plain version would hold up a frame with
  // shaders that are not needed again, so for a moment it is not there. If
  // its clusters take longer, the plain one is made ready beside the frames.
  // (Not in a page that draws only now and then: this may have been its last
  // picture for long.) If it comes in the place of something else, that stays
  // until then.
  const covered=new Set()
  world.lacks=()=>{
    if(covered.size||trades.size)return true
    for(const entry of live)if(isPending(entry))return true
    // (Of a unit the ones from before are drawn until all of the new are there.)
    for(const {open,before} of units.values())if(!open&&before.length)return true
    return false
  }
  function cover(entry){
    entry.plain=false
    away(entry)
    covered.add(entry)
    targets=null
    trades.asks(entry)
    setTimeout(()=>{
      if(covered.has(entry))world.compile(entry.object).then(()=>{
        entry.plain=true
        if(!trades.has(entry))uncover(entry)
      })
    },PATIENCE)
  }
  function uncover(entry){if(covered.delete(entry)){back(entry);world.changed()}}
  const partsIn=x=>x.all?[...x.entries]:[x]
  const trades=exchanges({
    place:x=>x.single?x.box:boxOf(partsIn(x).map(e=>e.object)),
    awaited:x=>covered.has(x)&&!x.plain&&partsIn(x).some(e=>visible(e.object)),
    parts:x=>partsIn(x).filter(e=>live.has(e)),
    about({object:o,model,pose,single}){
      if(single||pose||o.isInstancedMesh||!model?.value)return null
      const [x,y,z,r]=model.value.mesh.sphere
      corner.set(x,y,z).applyMatrix4(o.matrixWorld)
      return [corner.x,corner.y,corner.z,r*o.matrixWorld.getMaxScaleOnAxis()]
    },
    // (What it has of its own is on the card still, but for what the game has thrown
    // away with it.)
    can:({object:o})=>[o.material].flat().every(m=>!m||!texturesOf(m).some(world.thrown)),
    seen:x=>!x.single&&visible(x.object),
    // (Drawn now, it holds the frame up as any new thing does with Three alone.)
    ready(x,bare){if(x.plain||bare)uncover(x)},
    // (Null: it is gone, as anything that a game takes away.)
    set(x,on){
      if(x.single){if(!on)vanish(x);return}
      if(!live.has(x)||x.shown===!!on)return
      if(on===null)return appear(x,false)
      x.shown=on
      x.gone=on||visible(x.object)?undefined:performance.now()
      world.show(x.handle,on&&x.object.isInstancedMesh?x.object.count:on)
      if(x.standing)world.changed()
    },
    // What stays although it was taken out goes on with what it hung on: a car
    // that loses its bonnet drives on. (Of a thing that is only hidden the scene
    // says where it is.)
    tie({object:o,single}){
      if(single)return null
      const path=new T.Matrix4()
      let p=o,own=!o.matrixWorldAutoUpdate
      for(path.copy(o.matrix);p.parent;p=p.parent){path.premultiply(p.parent.matrix);own||=!p.parent.matrixWorldAutoUpdate}
      return p===scene?null:{from:own?null:parted.get(p),path}
    },
    stay(x,tie){
      if(x.single){
        const {matrixWorld:m}=x.object
        if(!x.handle.shown)world.show(x.handle,true)
        if(!x.path)return
        if(x.settling||!same(m.elements,x.from))goTo(x,matrix.multiplyMatrices(m,x.path).elements,true)
        x.from.set(m.elements)
        return
      }
      if(!live.has(x))return
      // (It is seen, wherever it is by now.)
      x.gone=undefined
      if(x.pose)return strike(x)
      if(!x.object.isInstancedMesh)goTo(x,(!tie?x.object.matrixWorld:tie.from?matrix.multiplyMatrices(tie.from.matrixWorld,tie.path):turned.fromArray(x.now)).elements,true)
    }})
  // Of many that are drawn together some may go while something else is on its way to
  // where they were: a crate breaks, a house becomes a ruin. Each of those is one
  // for itself from then on, which is out of sight unless it stays. The same for a
  // thing that is somewhere else all of a sudden (leaps): what stays is where it was.
  // targets: where something is on its way to, worked out when somebody asks. left:
  // how many there are of them from now on.
  const singles=new Set()
  let targets=null
  function places(){
    if(targets)return targets
    const all=[...covered].flatMap(x=>partsIn(x).map(e=>e.object))
    for(const top of arrived)if(all.length<=TOLD&&inside(top))top.traverse(o=>{if(o.isMesh&&!known.has(o))all.push(o)})
    return targets=all.length<=TOLD?all.map(o=>boxOf([o])).filter(Boolean):[]
  }
  function strays({object:o,handle,model,now},left){
    if(!handle?.shown||!(arrived.size||covered.size)||!world.running())return
    const to=places(),box=empty(),many=o.isInstancedMesh
    if(!to.length)return
    for(const b of to){add(box,b[0],b[1],b[2]);add(box,b[3],b[4],b[5])}
    for(const i of world.scene.leaving(handle,+handle.shown,left,many?o.instanceMatrix.array:IDENTITY,o.matrixWorld.elements,box)){
      const r=world.scene.recordOf(handle.at+i*handle.step),at=empty(),path=new T.Matrix4().set(r[0],r[1],r[2],r[3],r[4],r[5],r[6],r[7],r[8],r[9],r[10],r[11],0,0,0,1)
      around(at,model.box??=extentOf(o.geometry),path)
      if(!to.some(b=>inPlaceOf(at,b)))continue
      const one={object:o,single:true,model,handle:world.oneOf(handle,i),box:at,path:null,moves:true,alone:false,settling:false}
      // (path: where it is in what it is in, which may drive on. A thing for itself has
      // left that, whatever it is in by now.)
      if(many)Object.assign(one,{path:path.premultiply(turned.fromArray(now).invert()),from:Float64Array.from(now),now:Float64Array.from(matrix.fromArray(now).multiply(path).elements)})
      model.users++
      singles.add(one)
      trades.goes(one)
    }
  }
  function vanish(one){
    if(!singles.delete(one))return
    if(one.handle.shown)world.changed()
    world.remove(one.handle)
    release(one.model)
  }
  // It has another shape now, and its clusters go on showing the old one until
  // those of the new one are there. If that takes longer than a moment, Three
  // draws it meanwhile.
  function reshape(entry){
    const {want}=entry,late=()=>!closed&&live.has(entry)&&isPending(entry)&&entry.want===want
    setTimeout(()=>{
      if(late())world.compile(entry.object).then(()=>{
        if(!late())return
        strip(entry)
        entry.there=true
        back(entry)
        goesOn(entry)
        world.changed()
      })
    },PATIENCE)
  }
  // What it was goes, and what it is to be is not there yet.
  function strip(entry){
    live.delete(entry);taken--
    due.leave(entry)
    world.remove(entry.handle)
    stand(entry,false)
    leavePose(entry)
    release(entry.model)
    Object.assign(entry,{handle:null,pose:null,model:null})
  }
  // It has become something else while nobody saw it, and is seen again before that
  // is there: as something new, for what it was has never been where it is now.
  function renew(entry){
    strip(entry)
    entry.gone=undefined
    if(world.running())return cover(entry)
    entry.there=true
    back(entry)
    world.changed()
  }
  // Out of Three's sight and into it: an object, or all of a unit. What
  // stands for a part of a batch is in no scene: it is drawn with the
  // engine's own.
  const out=o=>{const at=guests.indexOf(o);if(at>=0)guests.splice(at,1)}
  function away({object:o,all}){
    if(all)for(const o of all)hidden.add(o)
    else if(o.batch)out(o)
    else hidden.add(o)
  }
  function back({object:o,all}){
    if(all)for(const o of all)hidden.delete(o)
    else if(!o.batch)hidden.delete(o)
    else if(!guests.includes(o))guests.push(o)
  }
  // One set of bones for a skeleton, however many meshes hang on it. All
  // passes of a frame read the same. A mesh with morph targets has a set of
  // its own, and before the bones how much there is of each target. One that
  // has no skeleton has one bone: the place it stands at.
  const held=new Map(),even=new Float32Array(6)
  const figures=skins(scene,{list:()=>world.scene.boneList,coming:bones=>world.scene.comingBones(bones),begun:()=>renderer.info.frame===frame})
  // As a skeleton was when things were hung on it. Another state of it has
  // matrices of its own (Skeleton.calculateInverses).
  const stiffOf=skeleton=>skeleton.boneInverses[0]?numberOf(skeleton.boneInverses[0]):0
  // Is it on other bones by now, or hung on them another way?
  const byItself=o=>o.bindMode===T.DetachedBindMode
  const rehung=({object:o,pose:{skeleton:was,stiff,bind,own}})=>!!was&&(o.skeleton!==was||byItself(o)!==!!own||stiffOf(was)!==stiff||!same(o.bindMatrix.elements,bind))
  function takePose(entry){
    const {object:o}=entry,{skeleton=null,bindMatrix}=o,own=byItself(o),targets=targetsOf(o),lead=Math.ceil(targets/12)
    const key=skeleton?[skeleton.uuid,stiffOf(skeleton),...bindMatrix.elements,own,own||targets?o.uuid:''].join():o.uuid
    let pose=held.get(key)
    if(!pose){
      const count=skeleton?.bones.length??1,bones=world.scene.addBones(lead+count),bind=skeleton&&Float64Array.from(bindMatrix.elements)
      held.set(key,pose={key,users:0,skeleton,own:own?o:null,object:o,targets,lead:lead*12,stiff:skeleton&&stiffOf(skeleton),bind,lost:false,last:skeleton?null:new Float64Array(16+targets).fill(NaN),still:false,bones,at:-2,now:null,
        skin:skeleton&&figures.take({skeleton,bind,own:own?o:null,bones,lead:lead*12})})
    }
    pose.users++
    entry.pose=pose
    entry.sphere=null
    entry.hang=skeleton&&hangOf(o.geometry,skeleton.bones.length)
    entry.turn=live.size
  }
  function leavePose({pose}){
    if(!pose||--pose.users)return
    held.delete(pose.key)
    if(pose.skin)figures.leave(pose.skin)
    world.scene.removeBones(pose.bones)
  }
  // Has nothing about it changed since the last frame? A face often rests.
  function rests({last,object:o,targets}){
    const m=o.matrixWorld.elements,much=o.morphTargetInfluences
    let same=true
    for(let i=0;i<16;i++)if(last[i]!==m[i]){last[i]=m[i];same=false}
    for(let t=0;t<targets;t++)if(last[16+t]!==(much[t]??0)){last[16+t]=much[t]??0;same=false}
    return same
  }
  function strike(entry){
    const {pose,hang,handle}=entry
    // (With another model it is asked for twice in one frame. The second time says
    // nothing about the frame before.)
    if(pose.last&&pose.at!==frame){
      const same=rests(pose)
      // Once more, so that it has not moved since the frame before.
      if(same&&pose.still&&handle===entry.posed){pose.at=frame;return}
      pose.still=same
    }
    entry.posed=handle
    if(pose.at!==frame){
      // After a pause there is no frame before, and none after one in which its
      // bones were nowhere.
      const made=pose.skin!==null&&figures.struck(pose.skin)&&brought,once=pose.at===past&&!pose.lost
      for(let k=once?1:2;k>0;k--)into(pose,pose.now=world.scene.nextBones(pose.bones),made&&once)
      pose.at=frame
    }
    // How far its targets can have taken any of it.
    const stretch=pose.targets?reachOf(entry.model.value.morph,pose.object.morphTargetInfluences):0
    if(!hang){
      const {elements:e}=entry.object.matrixWorld,[x,y,z,r]=entry.model.value.mesh.sphere,s=entry.object.matrixWorld.getMaxScaleOnAxis()
      pose.lost=!world.scene.poseObject(handle,pose.bones,[e[0]*x+e[4]*y+e[8]*z+e[12],e[1]*x+e[5]*y+e[9]*z+e[13],e[2]*x+e[6]*y+e[10]*z+e[14],(r+stretch)*s],s)
      return
    }
    // Around all bones with what hangs on them; from one time to the next
    // it follows the first, for a pose changes less than its place does.
    const m=pose.now.subarray(pose.lead),f=hang.first*12,was=entry.sphere
    if(was&&(nth+entry.turn)%6){for(let a=0;a<3;a++){was[a]+=m[f+a*4+3]-entry.root[a];entry.root[a]=m[f+a*4+3]}}
    else{
      const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity]
      let most=0
      for(const {bone,x,y,z,r} of hang.balls){
        const b=bone*12,s=Math.sqrt(Math.max(m[b]**2+m[b+4]**2+m[b+8]**2,m[b+1]**2+m[b+5]**2+m[b+9]**2,m[b+2]**2+m[b+6]**2+m[b+10]**2))
        most=Math.max(most,s)
        for(let a=0;a<3;a++){
          const c=m[b+a*4]*x+m[b+a*4+1]*y+m[b+a*4+2]*z+m[b+a*4+3]
          lo[a]=Math.min(lo[a],c-r*s);hi[a]=Math.max(hi[a],c+r*s)
        }
      }
      entry.sphere=[(lo[0]+hi[0])/2,(lo[1]+hi[1])/2,(lo[2]+hi[2])/2,.55*Math.hypot(hi[0]-lo[0],hi[1]-lo[1],hi[2]-lo[2])]
      entry.scale=most
      entry.root=[m[f+3],m[f+7],m[f+11]]
    }
    const [x,y,z,r]=entry.sphere
    pose.lost=!world.scene.poseObject(handle,pose.bones,[x,y,z,r+stretch*entry.scale],entry.scale,evenOf(entry.object.matrixWorld.elements))
    if(pose.lost)entry.sphere=null
  }
  // Three turns a normal by the bones as they are, and only then by the inverse
  // transpose of the place of the body. Here the bones have that place in them,
  // so what is left to do is the inverse of that place times its transpose: six
  // numbers, for it is the same on both sides of its diagonal. Nothing where all
  // sides of the body are scaled alike.
  function evenOf(e){
    const all=(i,j)=>e[i]*e[j]+e[4+i]*e[4+j]+e[8+i]*e[8+j],xx=all(0,0),xy=all(0,1),xz=all(0,2),yy=all(1,1),yz=all(1,2),zz=all(2,2)
    even[0]=yy*zz-yz*yz;even[1]=xz*yz-xy*zz;even[2]=xy*yz-xz*yy;even[3]=xx*zz-xz*xz;even[4]=xy*xz-xx*yz;even[5]=xx*yy-xy*xy
    const most=even[0]+even[3]+even[5]
    if(most>0)for(let i=0;i<6;i++)even[i]/=most
    else{even[0]=even[3]=even[5]=1;even[1]=even[2]=even[4]=0}
    return even
  }
  function reachOf({swell,most},much){
    let sum=0,top=0
    for(let t=0;t<swell.length;t++){const w=Math.abs(much[t]??0);sum+=w*swell[t];top=Math.max(top,w)}
    return Math.min(sum,top*most)
  }
  // Into the world: how much there is of each target, and the bones where they are after
  // the mesh as it was bound. made: the bones are there already.
  // brought: the matrices are those that the last roll call has left for this picture.
  let brought=false
  function into({skin,object,targets,lead},out,made=false){
    for(let t=0;t<targets;t++)out[t]=object.morphTargetInfluences[t]??0
    if(skin){if(!made)figures.into(skin,out,brought);return}
    const w=object.matrixWorld.elements
    for(let r=0;r<3;r++)for(let c=0;c<4;c++)out[lead+r*4+c]=w[c*4+r]
  }
  // What belongs together (units.js). All of it is there, or none.
  // before: what is drawn of it until then, if it was clusters already.
  const units=new Map()
  function join(unit,size,before=[]){
    Object.assign(unit,{entries:new Set(),here:new Map(),size,before,open:false,object:unit.of})
    units.set(unit.of,unit)
    return unit
  }
  function open(unit){
    if(unit.here.size<unit.size)return
    unit.open=true
    for(const [entry,m] of unit.here)settle(entry,m)
    unit.here.clear()
    for(const entry of unit.before)lose(entry)
    unit.before=[]
    for(const o of unit.all)world.spend(o.geometry)
    if(covered.delete(unit))for(const o of unit.all)if(!live.has(known.get(o)))hidden.delete(o)
    unit.begin()
  }
  // All of it back to Three.
  function part(unit,reason=null){
    if(!units.delete(unit.of))return
    for(const entry of [...unit.entries,...unit.before]){
      if(live.has(entry))lose(entry)
      else{
        covered.delete(entry)
        if(entry.object.batch)out(entry.object)
        known.delete(entry.object)
      }
    }
    for(const m of unit.here.values())release(m)
    covered.delete(unit)
    for(const o of unit.all){
      hidden.delete(o)
      if(reason)leave(o,reason);else known.delete(o)
    }
    unit.end()
  }
  // The levels a game has made by hand.
  function levels(lod){
    const was=units.get(lod),unit=handMade(lod,reasonNow),seen=unit.all.some(o=>known.get(o)?.left)
    if(unit.reason){
      if(was)part(was)
      const own=new Map(unit.left)
      for(const o of unit.all)leave(o,own.get(o)??unit.reason)
      return
    }
    // What is there now stays until the new ones are.
    const before=[]
    if(was){
      for(const m of was.here.values())release(m)
      for(const entry of [...was.entries,...was.before]){
        entry.unit=null
        // (Its object is known by the new one from now on.)
        if(live.has(entry)){before.push(entry);entry.old=true;due.put(entry)}
        else if(known.get(entry.object)===entry)known.delete(entry.object)
      }
    }
    for(const o of unit.spare)known.set(o,{spare:true})
    for(const [o,reason] of unit.left)leave(o,reason)
    join(unit,unit.members.length,before)
    const placed=unit.members.map(o=>units.get(lod)===unit?take(o,unit):null)
    if(!unit.open&&!before.length&&!seen&&world.running()&&units.get(lod)===unit)cover(unit)
    return Promise.all(placed)
  }
  // A batch: each of its geometries as instances.
  function batch(of){
    const seen=known.get(of)?.left,things=thingsIn(of,()=>changed(of.geometry,cutOf(of.geometry))),{came}=things.sync(false)
    // (It is given further shapes as it goes. What becomes of those it has, it
    // says itself.)
    const now=()=>({...lookOf(of),cut:null}),ready=o=>live.has(known.get(o))||guests.includes(o)
    let was=now()
    const unit=join({...things,all:[of],
      begin(){hidden.add(of)},
      follow(first){
        if(!there(of))return
        const off=[]
        const {came,gone}=things.sync(unit.open,unit.open?ready:undefined),other=another(of,was)
        const reason=came.length||other?reasonFor(of):null
        if(other)was=now()
        if(reason)return part(unit,reason)
        for(const o of gone){
          const entry=known.get(o)
          if(unit.here.has(entry))release(unit.here.get(entry))
          unit.here.delete(entry);unit.entries.delete(entry)
          if(live.has(entry))off.push(entry)
          else{covered.delete(entry);out(o);known.delete(o)}
        }
        if(!unit.open){unit.size+=came.length-gone.length;open(unit)}
        for(const o of came)if(units.get(of)===unit)take(o,unit)
        // (Once it is known what is on its way to where they are.)
        for(const entry of off){
          if(first)strays(entry,0)
          lose(entry)
        }
      }},came.length)
    known.set(of,{unit})
    if(!came.length)open(unit)
    const placed=came.map(o=>units.get(of)===unit?take(o,unit):null)
    if(!unit.open&&!seen&&world.running()&&units.get(of)===unit)cover(unit)
    return Promise.all(placed)
  }
  function drop(entry){
    if(entry.unit)part(entry.unit)
    else lose(entry)
  }
  function lose(entry){
    if(!live.delete(entry))return
    due.leave(entry)
    const {object:o}=entry
    if(entry.handle)world.remove(entry.handle)
    stand(entry,false)
    leavePose(entry)
    if(entry.model)release(entry.model)
    if(entry.standing)world.changed()
    if(isPending(entry))entry.want=null
    if(o.batch)out(o)
    if(known.get(o)!==entry)return
    known.delete(o)
    if(o.batch)return
    hidden.delete(o)
    goesOn(entry)
  }
  // Three draws it now, and from where it was in the last picture. (With bones,
  // from where they are.)
  function goesOn({object:o,now}){
    o.skeleton?.update()
    wasAt(o,o.skeleton?o.matrixWorld.elements:now)
  }

  // After the scene's matrices are up to date: what has moved, been hidden,
  // taken out or given another look since the last time. Once a frame all
  // there is to know about each, and before every other picture of the same
  // frame what games change between two of them.
  const parents=new Map(),cuts=new Map()
  function cutNow(geometry){
    let cut=cuts.get(geometry)
    if(cut===undefined)cuts.set(geometry,cut=cutOf(geometry))
    return cut
  }
  const none=o=>o.count===0&&!o.isInstancedMesh
  // Is it in the scene and to be seen? If so, true, or why Three has to draw all
  // that is in it.
  function there(o){
    if(!o)return false
    let v=parents.get(o)
    if(v===undefined)parents.set(o,v=o.visible&&(o===scene?heldBy(o)??true:(v=there(o.parent))===true?whole(o)??true:v))
    return v
  }
  const same=(a,b)=>{for(let i=0;i<16;i++)if(a[i]!==b[i])return false;return true}
  const due=dueEntries(scene,{entryOf:o=>{const entry=known.get(o);return live.has(entry)?entry:null},stampOf,cutOf})
  // How many pictures have been followed, and the frame of the last one.
  let pictures=0,at=-1,glassy=-1,soft=null
  function follow(first,hides,top){
    parents.clear();cuts.clear()
    const glass=mirrors.known,later=at===frame,before=pictures++,main=first&&!hides
    at=frame
    for(const unit of units.values())unit.follow?.(main)
    if(glass!==glassy||renderer.shadowMap.type!==soft||hides)due.all()
    glassy=glass;soft=renderer.shadowMap.type
    const list=due.next(first,top)
    brought=due.told
    for(const entry of list??live){
      if(!live.has(entry))continue
      // Who was there for the picture before, and had nothing new to it then, has
      // been looked at in this frame all the same.
      if(later&&entry.shown&&entry.since<before)entry.at=frame
      const {object:o}=entry,{material}=o,on=o.visible&&!none(o)&&there(o.parent),shown=!!on&&!unseen(material)&&!hides?.(named(o)),early=entry.at!==frame,came=shown&&!entry.shown
      if(entry.paint&&(entry.paint.material!==material||entry.form.geometry!==o.geometry))due.put(entry)
      if(shown!==entry.shown){
        // (It may be something else by now than what was seen last.)
        if(shown&&main&&early&&on===true&&!entry.unit&&!trades.has(entry)){
          if(!relook(entry,false))continue
          if(isPending(entry)&&entry.made!==entry.looks){renew(entry);continue}
        }
        // (For as long as it stays what the scene does not say, it is looked at again.)
        if(trades.turns(entry,shown,main))due.soon(entry)
        else appear(entry,shown)
      }
      if(!shown){
        // (What stays through an exchange is not gone yet, whatever the game says.)
        if(!trades.shows(entry))entry.gone??=performance.now()
        // What it becomes while nobody sees it is made ready as well, for it may be
        // seen again at any moment. Each is asked in one of eight frames, and until
        // then it stays on the list of those that have something new to them. What
        // has been taken out of the scene stays there for as long as it is known.
        if(o.geometry&&material){
          const now=main&&early&&!trades.has(entry)&&!((nth+entry.n)&7)
          if(now)relook(entry,false)
          if(brought&&entry.paint&&(due.unheard(entry)||!now&&!alike(entry)))due.soon(entry)
        }
        continue
      }
      entry.gone=undefined
      // (It has been put there since, or what it is in has become that.)
      if(on!==true){refuse(o,entry.unit,on);continue}
      const fresh=!entry.been
      if(fresh)entry.been=true
      // There is more to look at than is done now.
      if(!early)due.soon(entry)
      if(early){
        entry.at=frame
        if(!relook(entry,true))continue
      }else if(entry.looksAt!==material||entry.stamp!==stampOf(material)){
        // Once may be a change like any other. Twice is a habit.
        const now=performance.now(),often=now-(entry.swapped??-Infinity)<OFTEN
        entry.swapped=now
        if(often){swap(entry);continue}
        Object.assign(entry,{looks:looks(o),looksAt:material,stamp:stampOf(material)})
        if(!again(entry))continue
      }
      const m=o.matrixWorld.elements,still=same(m,entry.now)
      if(!still&&mirrored(o)!==entry.mirrored){
        entry.mirrored=!entry.mirrored
        if(!entry.alone)world.scene.turnOver(entry.handle,entry.mirrored)
        else if(!again(entry))continue
      }
      if(entry.pose){entry.now.set(m);if(early)strike(entry);continue}
      if(o.isInstancedMesh){flock(entry,still,early,came,fresh);continue}
      // (Where something was while it was hidden it leaves nothing behind.)
      if(early&&!still&&!came&&leaps(entry))strays(entry,1)
      goTo(entry,m,early,fresh)
      if(entry.settling||entry.stirs&&!entry.moves)due.soon(entry)
    }
    brought=false
    if(hides)due.all()
  }
  // Is it to look at what it was when it was asked last? (One more mirror is known:
  // any of them may be painted with it.)
  const alike=({object:o,glass,looksAt,stamp,cast,receive,shape,cut,apart:own})=>glass===mirrors.known&&looksAt===o.material&&stamp===stampOf(o.material)&&cast===casts(renderer,o)&&receive===o.receiveShadow
    &&shape===o.geometry&&cut===cutNow(o.geometry)&&own===apart(o)
  // Has it got another look since it was asked last? False if it is Three's by now.
  // shown: what it was stays in the picture until the new one is there (reshape).
  function relook(entry,shown){
    const elsewhere=!!entry.pose&&rehung(entry)
    if(!elsewhere&&alike(entry))return true
    const {object:o}=entry,{geometry,material,receiveShadow}=o,cast=casts(renderer,o),alone=apart(o),cut=cutNow(geometry),stamp=stampOf(material),glass=mirrors.known
    const other=entry.shape!==geometry,recut=!other&&entry.cut!==cut
    if(recut)changed(geometry,cut)
    if(entry.form&&entry.form.cut!==cut)due.other(entry)
    const look=looks(o),same=!elsewhere&&look===entry.looks&&alone===entry.apart
    Object.assign(entry,{looks:look,glass,looksAt:material,stamp,cut,cast,receive:receiveShadow,shape:geometry,apart:alone})
    if(!same&&!again(entry))return false
    if((other||recut||elsewhere)&&isPending(entry)){
      // (Of those that it has had before the clusters are there.)
      if(other&&!o.batch)changed(o,geometry.id)
      if(restless(o)){refuse(o,entry.unit,CHANGES);return false}
      if(shown)reshape(entry)
    }
    return true
  }
  // Is it farther away than it is large, while something new is on its way? (One that
  // is drawn by itself is where Three says, and leaves nothing behind.)
  function leaps({object:{matrixWorld:w},handle,now,alone}){
    if(alone||!arrived.size&&!covered.size)return false
    const m=w.elements
    return (m[12]-now[12])**2+(m[13]-now[13])**2+(m[14]-now[14])**2>(2*handle.mesh.sphere[3]*w.getMaxScaleOnAxis())**2
  }
  // One thing by itself is there now, as its matrix says.
  // fresh: nobody has seen it so far. Wherever it was put before, it comes from nowhere.
  function goTo(entry,m,early,fresh=false){
    const still=same(m,entry.now)
    if(fresh&&!still){
      world.move(entry.handle,0,m,m)
      entry.now.set(m)
      return
    }
    // It is one that moves after all: from now on it is on a list of its own,
    // and until that is ready it moves in the one it is on.
    if(!entry.moves&&(!still||entry.stirs)&&!begins(entry))return
    if(!still){
      if(!entry.alone)world.pair(entry.handle)
      world.move(entry.handle,0,m,entry.now)
      entry.now.set(m)
      entry.settling=true
    }else if(entry.settling&&early){world.move(entry.handle,0,m,m);entry.settling=false;world.layers?.moved(entry.handle)}
  }
  // It is there again, or not any more. A thing that hides itself while it
  // draws what it mirrors does so in every frame. It then counts as one that
  // moves (stirs), for which no shadow map that is kept has to be drawn again.
  function appear(entry,shown){
    const {object:o,handle}=entry
    entry.shown=shown
    world.show(handle,shown&&o.isInstancedMesh?o.count:shown)
    stir(entry)
  }
  // The shadow maps that are kept show it as it was.
  function stir(entry){
    if(!entry.standing)return
    const now=performance.now(),often=now-(entry.turned??-Infinity)<OFTEN
    entry.turned=now
    world.changed()
    entry.stirs||=often&&!entry.moves
  }
  function swap({object:o,unit}){
    swapped.add(named(o))
    refuse(o,unit,SWAPPED)
    if(warned)return
    warned=true
    console.warn('Virtual geometry: '+(named(o).name||'an object')+' is given another material between two pictures of one frame. Three draws it from now on, and whatever else is treated so. A material for all of the scene (overrideMaterial), layers and several outputs (mrt) do the same with clusters.')
  }
  // Instances. A change can be a change of place; a second one soon after
  // is movement, and from then on all of them are written as they go.
  function flock(entry,still,early,came,fresh){
    const {object:o}=entry,version=markOf(o.instanceMatrix),colours=markOf(o.instanceColor)
    const moved=!still||version!==entry.version
    if(early&&!came&&(moved||o.count!==entry.count))strays(entry,o.count)
    // Do they stand still, but elsewhere by now, or others of them?
    let elsewhere=false
    // Where the mesh itself stands, if their material asks for that. It may have
    // counted on the origin until now.
    if(!still&&entry.stands)world.scene.moveTwin(twins.get(named(o)).at,o.matrixWorld.elements)
    if(!still&&entry.space==='world'&&spaceOf(o)!=='world'&&!again(entry))return
    if(entry.lists.length&&!relist(entry))return
    // More of them than there was room for, or colours for the first time.
    if(entry.moves&&(entry.room!==o.instanceMatrix.count||!!o.instanceColor!==(entry.colours!==undefined))){
      entry.room=o.instanceMatrix.count
      if(!again(entry))return
    }
    if(!entry.moves){
      if(moved||entry.stirs||o.count!==entry.count||colours!==entry.colours){
        const now=performance.now(),often=entry.stirs||moved&&now-(entry.changedAt??-1e9)<OFTEN,{handle}=entry
        entry.changedAt=now
        if(often){if(!begins(entry))return}
        else if(isPending(entry)||!(o.count<=handle?.count/handle?.step)||!!o.instanceColor!==(entry.colours!==undefined)){if(!again(entry))return}
        else elsewhere=true
      // (In the picture after it has moved it is one that rests.)
      }else if(!entry.settling)return
    }
    const {handle}=entry,m=o.matrixWorld.elements
    if(!handle)return
    // As many as there is room for, while those with more of it are on their way.
    const room=Math.min(handle.count/handle.step,o.instanceMatrix.count)
    if(moved){
      if(entry.moves||o.instanceMatrix.count<=PAIRS)world.pair(handle)
      world.scene.moveAll(handle,o.instanceMatrix.array,same(m,IDENTITY)?null:m,room)
      if(fresh)world.scene.settle(handle)
    }else if(entry.settling&&early){world.scene.settle(handle);world.layers?.moved(handle)}
    if(colours!==entry.colours&&o.instanceColor)world.scene.tintAll(handle,realsOf(o.instanceColor),room)
    if(o.count!==entry.count)world.show(handle,o.count)
    if(elsewhere&&(moved||o.count!==entry.count)){world.spread(handle);world.changed()}
    entry.now.set(m)
    Object.assign(entry,{settling:moved||entry.settling&&!early,version,colours,count:o.count})
  }
  // Other numbers for each of them. False if there is another list.
  function relist(entry){
    const {object:o,handle,lists}=entry
    let from=0,fresh=false
    for(const one of lists){
      const {list,seen}=one,version=list.version()
      if(version<0){again(entry);return false}
      if(version!==seen&&handle){
        one.seen=version;fresh=true
        world.scene.ownAll(handle,from,list,Math.min(handle.count/handle.step,o.instanceMatrix.count))
      }
      from+=list.size
    }
    if(fresh&&shaped(o))stir(entry)
    return live.has(entry)
  }
  // Another model for it. Until that is there it stays as it is. Is it still
  // one of the clusters, or left to Three?
  function again(entry){
    const {object:o}=entry,reason=reasonFor(o)
    if(reason){
      refuse(o,entry.unit,reason)
      return false
    }
    entry.alone=standing(o)
    const space=spaceOf(o,entry.alone)
    // (One that comes to the origin may have been there before.)
    if(!(space==='world'&&entry.space==='twin'))entry.space=space
    entry.moves||=entry.alone&&!o.isInstancedMesh
    place(entry)
    return live.has(entry)
  }

  // What has just been added, before anything of it is drawn. parted: what has been
  // taken out, with what it was in. (No longer than that may be kept here.)
  const arrived=new Set(),parted=new Map()
  const unwatch=watch?onAdded(o=>arrived.add(o),(o,from)=>{if(parted.size<MOST)parted.set(o,from)}):()=>{}
  function meet(){
    if(!arrived.size)return
    const boxes=new Map(),box=o=>{if(!boxes.has(o))boxes.set(o,boxOf([o]));return boxes.get(o)}
    let looks=0
    const few=list=>(looks+=list.length)<=MOST
    // Is it one of these with another shape, although it is another mesh?
    const heir=(o,list)=>few(list)?list.find(was=>painted(o,was)&&sameThing(box(o),box(was))):undefined
    // What Three drew until now and has gone, for whatever reason it was Three's: it
    // may have been on its way to clusters.
    const left=[]
    for(const top of parted.keys())if(!inside(top))top.traverse(o=>{if(o.isMesh&&o.visible&&known.has(o)&&!hidden.has(o))left.push(o)})
    const wild=left.filter(o=>restless(o)||restless(o.geometry))
    for(const top of arrived)if(inside(top))top.traverse(o=>{
      if(!o.isMesh||known.has(o))return
      // One that goes on changing has another shape once more.
      const was=heir(o,wild)
      if(was)alter(o,was)
      consider(o)
    })
    arrived.clear()
    const gone=[...trades.gone.filter(x=>!x.single).map(x=>x.object),...left]
    for(const x of [...trades.news])if(covered.has(x)){
      const was=x.all?undefined:heir(x.object,gone)
      if(was)alter(x.object,was)
      // Three goes on with what comes in the place of something that it drew.
      if(was&&restless(x.object)){covered.delete(x);back(x);leave(x.object,CHANGES)}
      else if(few(left)&&left.some(o=>partsIn(x).some(e=>inPlaceOf(box(e.object),box(o)))))uncover(x)
    }
  }
  function painted({material:a},{material:b}){
    return a===b||Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((m,i)=>m===b[i])
  }
  function alter(o,was){inherit(o,was);changed(o,o.geometry.id)}
  function consider(o){
    const lod=lodOf(o)
    if(lod&&picksLevels(lod))return levels(lod)
    const reason=reasonNow(o)??(lod?'levels made by hand':null)
    if(reason)leave(o,reason)
    else return o.isBatchedMesh?batch(o):take(o)
  }
  // And a walk through the scene for what is there in another way or has become
  // something else, some of it a frame: all of it about twice a second, however
  // much there is, but never more than a few hundred things in one frame.
  // set: why Three draws all that is in it from now on, if it does.
  let stack=[],set=[],walked=0,all=Infinity
  function look(){
    if(!stack.length){all=walked||all;walked=0;stack.push(scene);set.push(heldBy(scene))}
    for(let n=Math.min(400,Math.max(8,all/30));n>0&&stack.length;n--){
      const o=stack.pop(),aside=set.pop(),unit=o.isLOD?units.get(o):null
      walked++
      if(unit&&unit.key!==levelsKey(o)){if(picksLevels(o))levels(o);else part(unit)}
      if(o.isMesh){
        const as=known.get(o)
        // (It may be somewhere else by now than where the walk came to it.)
        if((!as||as.left&&(as.held!==aside||another(o,as)))&&inside(o))consider(o)
        else if(as&&aside&&!as.left&&!as.spare&&heldBy(o))refuse(o,as.unit,heldBy(o))
      }
      for(const c of o.children){stack.push(c);set.push(aside??whole(c))}
    }
  }
  // Where the eye was in the last frame, and how far it had come and turned until
  // then. If it is somewhere else all of a sudden, or looks elsewhere, it has never
  // seen from there what goes in this moment.
  const eye=new Float64Array(6)
  let went=Infinity,turnt=Infinity
  function follows({matrixWorld:{elements:e}}){
    const far=Math.hypot(e[12]-eye[0],e[13]-eye[1],e[14]-eye[2]),turn=1-(e[8]*eye[3]+e[9]*eye[4]+e[10]*eye[5])/Math.hypot(e[8],e[9],e[10])/(Math.hypot(eye[3],eye[4],eye[5])||1)
    const jumped=far>went*4,spun=turn>.2&&turn>turnt*4
    eye.set([e[12],e[13],e[14],e[8],e[9],e[10]]);went=far;turnt=turn
    return b=>!spun&&!(jumped&&far>.2*Math.max(...[0,1,2].flatMap(k=>[b[k]-eye[k],eye[k]-b[k+3],b[k+3]-b[k]])))
  }
  // A shadow is that of the picture it is for.
  world.beforeView=(shadow,hides=null,camera=null,top=scene)=>{
    const id=renderer.info.frame,first=id!==frame
    if(closed||compiling(renderer)||shadow&&!first&&!hides)return
    if(first){past=frame;frame=id;nth++;figures.next()}
    follow(first,hides,top)
    if(watch){meet();if(first)look()}
    if(first){trades.decide(live.size,covered,camera?{saw:follows(camera)}:{});parted.clear();targets=null}
    if(first&&nth%64===0)tidy(performance.now()-REST)
  }
  // A pass that says itself how an object is drawn, as one does that draws a
  // line around what a player points at, is asked about each object and about
  // the clusters that stand for it. So is the game where the pass wants a value
  // with each object, such as whether marks may lie on it: of those that share a
  // draw the first speaks for all. Where it makes a difference Three draws the
  // object in this pass. For a while, once it has made one: the clusters that
  // are left out are the same from pass to pass then.
  const picked=new Map(),partsAs=o=>o.isBatchedMesh?[...units.get(o)?.entries??[]]:[known.get(o)].filter(e=>live.has(e))
  function setApart(o,set){for(const {handle} of partsAs(o))if(handle)world.scene.putInto(handle,set)}
  world.isPicked=o=>picked.has(o)
  world.pick=(as,standIn,answers,speak)=>{
    const now=performance.now(),said=new Map(),first=new Map()
    let any=false
    const differs=(o,i,{material})=>{
      const its=answers(o,material)
      if(first.has(i))return first.get(i)!==its
      first.set(i,its);speak(i,o)
      return false
    }
    for(const {object:o,shown,model} of live){
      if(!shown||!model)continue
      const whole=named(o),parts=partsOf(o).filter(p=>p.material?.visible!==false)
      if(!model.value.bins.some((i,k)=>{
        if(!parts[k])return false
        if(as&&!said.has(i))said.set(i,standIn(i))
        return as&&said.get(i)!==as(whole,o.geometry,parts[k].material,parts[k].range??null)||answers&&differs(whole,i,parts[k])
      }))continue
      any=true
      if(!picked.has(whole))setApart(whole,world.picked)
      picked.set(whole,now)
    }
    for(const [o,at] of picked)if(now-at>5000){picked.delete(o);setApart(o,0)}
    return any
  }
  // All there is at the start, whether or not a frame is ever drawn.
  scene.updateMatrixWorld(true)
  const first=[]
  scene.traverse(o=>{if(o.isMesh&&!known.has(o))first.push(consider(o))})
  const ready=Promise.all(first).then(async all=>{await world.opened;return all})
  function leftOver(){
    const by={}
    scene.traverse(o=>{
      const reason=o.isMesh&&known.get(o)?.left
      if(!reason)return
      const row=by[reason]??={count:0,names:[]}
      row.count++
      if(row.names.length<4)row.names.push(o.name||o.geometry?.name||o.type)
    })
    return by
  }
  // Three draws all of it until then, so it is made after the first picture
  // unless someone asks for this.
  return {get ready(){world.hurry();return ready},get cooking(){return cooking||coming},
    // What is drawn as clusters now, and what is not and why.
    // levels: how many levels made by hand are not drawn any more. passes: the
    // names of what asks for each object by itself, so that Three draws the
    // whole of such a picture. followed: what it is told by, and how many had to
    // be looked at for the last picture (due.js).
    report:()=>({followed:due.stats(),taken,live:live.size,levels:[...units.values()].reduce((n,u)=>n+(u.open&&u.of.isLOD?u.of.levels.length-1:0),0),alone:[...live].filter(e=>e.alone).length,moving:[...live].filter(e=>e.moves).length,models:models.size,cooking,skins:figures.stats(),
      left:leftOver(),passes:[...world.askers],problems}),
    // Give up what nothing has used since `before`, or for the usual while.
    tidy:(before=performance.now()-REST)=>tidy(before),
    remove(o){o.traverse(x=>{const e=known.get(x);if(live.has(e))drop(e);else if(e?.unit)part(e.unit)})},
    dispose(){closed=true;world.beforeView=world.pick=null;world.lacks=()=>false;unwatch();due.dispose();for(const u of [...units.values()])part(u);for(const e of [...live])drop(e);for(const e of [...covered])uncover(e);for(const x of [...singles])vanish(x);forget(Infinity)}}
}
const IDENTITY=new T.Matrix4().elements

// What hangs on each bone of a skin: a ball around it, in the space of the
// geometry. {first: the first bone with anything, balls}.
const hangs=new WeakMap()
function hangOf(geometry,count){
  const cut=cutOf(geometry)
  if(hangs.get(geometry)?.cut===cut)return hangs.get(geometry)
  const {attributes}=geometry,box=new Float64Array(count*6)
  const p=readerOf(attributes.position),bones=readerOf(attributes.skinIndex),weights=readerOf(attributes.skinWeight)
  for(let b=0;b<count;b++)box.set([Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity],b*6)
  for(let v=0;v<attributes.position.count;v++)for(let k=0;k<4;k++){
    const b=bones(v,k)
    if(!(weights(v,k)>0)||b>=count)continue
    for(let a=0;a<3;a++){const x=p(v,a);box[b*6+a]=Math.min(box[b*6+a],x);box[b*6+3+a]=Math.max(box[b*6+3+a],x)}
  }
  const balls=[]
  for(let b=0;b<count;b++){
    const [x,y,z,X,Y,Z]=box.subarray(b*6,b*6+6)
    if(x<=X)balls.push({bone:b,x:(x+X)/2,y:(y+Y)/2,z:(z+Z)/2,r:Math.hypot(X-x,Y-y,Z-z)/2})
  }
  const hang={cut,first:balls[0]?.bone??0,balls}
  hangs.set(geometry,hang)
  return hang
}
