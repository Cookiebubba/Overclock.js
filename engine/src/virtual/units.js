// What a game has put together so that it is cheap to draw, and what stands
// for it as clusters (adopt.js):
//
// handMade: the levels of a THREE.LOD. The finest is drawn at every
// distance, and the others are not needed any more.
// thingsIn: the things in a BatchedMesh, as one InstancedMesh for each of
// its geometries. These are in no scene. What the game does to the batch is
// carried over to them once a frame.
//
// All that belongs together changes over in one frame, and goes back to
// Three together.
import * as T from "../../node_modules/three/build/three.webgpu.js"
import {batchState} from '../render/three-adapter.js'

// Does Three pick the levels of this one by their distances? The engine
// itself, and some games, have an `update` of their own that does more.
export const picksLevels=lod=>lod.levels.length>0&&lod.autoUpdate&&(lod.update===T.LOD.prototype.update||!!lod.update.finest)
// The LOD that an object is a level of, or null.
export function lodOf(o){
  for(let p=o;p.parent;p=p.parent)if(p.parent.isLOD)return p.parent.levels.some(l=>l.object===p)||!p.parent.levels.length?p.parent:null
  return null
}
export const levelsKey=lod=>lod.levels.map(l=>l.object.id+'@'+l.distance).join()+picksLevels(lod)

// A material that a game has switched off: nobody draws what it is on.
export const unseen=m=>Array.isArray(m)?m.every(unseen):!m?.visible
const drawn=o=>o.isMesh||o.isSprite||o.isPoints||o.isLine
const inside=o=>{const list=[];o.traverse(x=>{if(drawn(x))list.push(x)});return list}
function weigh(o){
  if(unseen(o.material))return 0
  const {index,attributes,drawRange}=o.geometry
  return Math.min((index??attributes.position)?.count??0,drawRange.count)/3*(o.isInstancedMesh?o.count:1)
}
// reasonFor(mesh): why Three has to go on drawing it, if it has.
// members: what becomes clusters. left: [mesh, reason] in the finest level
// that stay with Three, such as glass. It is then drawn at every distance
// as well, so there may be no more of it than there was of the next level.
// spare: the meshes of the other levels. reason: why all of it stays as it is.
export function handMade(lod,reasonFor){
  const [finest,...others]=lod.levels.map(l=>inside(l.object)),members=[],left=[]
  const all=[...new Set([finest,...others].flat())].filter(o=>o.isMesh),spare=others.flat().filter(o=>o.isMesh)
  // An empty level at the end is the distance at which it is gone.
  const gone=others.length&&!others.at(-1).length
  for(const o of finest)if(o.isMesh){const reason=reasonFor(o)??(o.isBatchedMesh?'a batch in levels made by hand':null);if(reason)left.push([o,reason]);else members.push(o)}
  const heavy=left.reduce((n,[o])=>n+weigh(o),0),next=others[0]?.reduce((n,o)=>n+(o.isMesh?weigh(o):2),0)??Infinity
  let nested=false
  for(let p=lod.parent;p;p=p.parent)nested||=p.isLOD
  const reason=nested||all.some(o=>lodOf(o)!==lod)?'levels inside of levels':!members.length||heavy>Math.max(100,next)||gone&&members.length<finest.filter(o=>!o.isMesh||!unseen(o.material)).length?'levels made by hand':null
  // As it was made: levels that come later wait until they are clusters.
  const top=lod.levels[0].object,only=()=>{for(const {object} of lod.levels)object.visible=object===top}
  return {of:lod,all,members,left,spare,reason,reach:gone?lod.levels.at(-1).distance:0,key:levelsKey(lod),
    begin(){
      // `getCurrentLevel` goes on telling the game what it always did.
      lod.update=Object.assign(function(camera){T.LOD.prototype.update.call(this,camera);only()},{finest:true})
      only()
    },
    end(){if(lod.update.finest)delete lod.update}}
}

// One geometry of a batch, by itself. Its vertices stay where they are.
function partOf(batch,id){
  const {geometry:g}=batch,{vertexStart:from,vertexCount,start,count}=batch.getGeometryRangeAt(id),part=new T.BufferGeometry()
  for(const [name,a] of Object.entries(g.attributes)){
    const own=new T.BufferAttribute(a.array.subarray(from*a.itemSize,(from+vertexCount)*a.itemSize),a.itemSize,a.normalized)
    own.gpuType=a.gpuType
    part.setAttribute(name,own)
  }
  if(g.index)part.setIndex(new T.BufferAttribute(Uint32Array.from(g.index.array.subarray(start,start+count),i=>i-from),1))
  part.name=g.name
  // The same sum for the same shape, wherever in the batch it is.
  let a=0,b=0
  for(const {array:x} of [...Object.values(part.attributes),...part.index?[part.index]:[]]){
    const words=x.BYTES_PER_ELEMENT===4?new Uint32Array(x.buffer,x.byteOffset,x.length):x
    a=a+x.length|0
    for(let i=0;i<words.length;i++){a=Math.imul(a^words[i],16777619);b=Math.imul(b+words[i]|0,0x9e3779b1);b^=b>>>15}
  }
  part.sum=a+'/'+b
  return part
}
const versions=g=>Object.values(g.attributes).reduce((n,a)=>n+a.version,g.index?.version??0)
// Copies `from` into `to`, `size` floats each of what is in `ids`. True if
// that made a difference.
function gather(to,ids,from,size,step){
  let other=false
  for(let s=0;s<ids.length;s++)for(let k=0,a=s*size,b=ids[s]*step;k<size;k++)if(to[a+k]!==from[b+k]){to[a+k]=from[b+k];other=true}
  return other
}
// kinds: the InstancedMesh of each geometry by its number. sync(): follow
// the batch; {came, gone} name kinds that are new and that it has thrown
// away. there(kind): can it be drawn by now? A thing that is given another
// geometry stays what it was until then, or it would be missing for a moment. One
// that has been taken out goes at once, whatever gets its number.
// changed(): one of its geometries has been given other vertices.
export function thingsIn(batch,changed){
  const kinds=new Map(),stale=new Set(),dropped=new Set(),taken=new Set(),{setGeometryAt:put,deleteGeometry:cast,deleteInstance:take}=T.BatchedMesh.prototype
  // Of every thing the kind it is in, or -1, and its place there. A kind that the
  // batch has thrown away has a number below that, for as long as there are things
  // in it that wait for another one.
  const kindOf=[],placeOf=[]
  let past=-1
  let geometry=batch.geometry,shape=versions(geometry),matrices='',colours='',fresh=true
  // Everything else that touches its vertices moves them all about.
  batch.setGeometryAt=function(id,...a){
    const before=versions(this.geometry),done=put.call(this,id,...a)
    stale.add(id)
    if(geometry===this.geometry)shape+=versions(geometry)-before
    return done
  }
  // Its number may be another's by the time anyone looks.
  batch.deleteGeometry=function(id){dropped.add(id);return cast.call(this,id)}
  batch.deleteInstance=function(i){taken.add(i);return take.call(this,i)}
  const inSight=()=>{for(let p=batch;p;p=p.parent)if(!p.visible)return false;return true}
  function standIn(id){
    const o=new T.InstancedMesh(partOf(batch,id),undefined,1),same=k=>({configurable:true,get:()=>batch[k]})
    o.name=batch.name||'BatchedMesh';o.batch=o.parent=batch;o.count=0
    o.matrixAutoUpdate=o.matrixWorldAutoUpdate=o.frustumCulled=false
    o.matrixWorld=batch.matrixWorld;o.layers=batch.layers;o.userData=batch.userData
    o.raycast=()=>{}
    Object.defineProperties(o,{visible:{configurable:true,get:inSight},material:same('material'),castShadow:same('castShadow'),receiveShadow:same('receiveShadow'),renderOrder:same('renderOrder')})
    o.ids=[]
    return o
  }
  // `alone`: Three does not draw it, so nobody else looks at its marks.
  function sync(alone,there=()=>true){
    const now=batchState(batch),came=[],gone=[],g=batch.geometry
    if(!now.places)return {came,gone}
    if(g!==geometry||versions(g)!==shape){
      geometry=g;shape=versions(g)
      for(const id of kinds.keys())if(id>=0)stale.add(id)
    }
    const sorted=fresh||now.sorted||stale.size>0
    if(!sorted&&now.matrices===matrices&&now.colours===colours)return {came,gone}
    if(sorted){
      for(const id of dropped)if(kinds.has(id)){
        const kind=kinds.get(id)
        kinds.delete(id)
        kinds.set(--past,kind)
        for(const i of kind.ids)kindOf[i]=past
      }
      dropped.clear()
      let waits=false
      // Those that stay keep their places, or they would seem to have moved.
      for(let i=0;i<now.things.length||i<kindOf.length;i++){
        const t=now.things[i],id=t?.active&&t.visible?t.geometryIndex:-1,was=kindOf[i]??-1
        if(id===was)continue
        if(id>=0&&!kinds.has(id)){const o=standIn(id);kinds.set(id,o);came.push(o)}
        if(id>=0&&was!==-1&&!taken.has(i)&&!there(kinds.get(id))){waits=true;continue}
        if(was!==-1){
          const {ids}=kinds.get(was),last=ids.pop()
          if(last!==i){ids[placeOf[i]]=last;placeOf[last]=placeOf[i]}
        }
        kindOf[i]=id
        if(id>=0)placeOf[i]=kinds.get(id).ids.push(i)-1
      }
      taken.clear()
      fresh=waits
      for(const [id,o] of kinds)if(id<0&&!o.ids.length){kinds.delete(id);gone.push(o)}
      let others=0
      for(const id of stale){
        const o=kinds.get(id)
        if(!o||came.includes(o))continue
        const part=partOf(batch,id)
        if(part.sum===o.geometry.sum)part.uuid=o.geometry.uuid
        else others++
        o.geometry=part
      }
      if(others)changed()
      stale.clear()
    }
    for(const o of kinds.values()){
      const n=o.ids.length
      if(n>o.instanceMatrix.count){
        o.instanceMatrix=new T.InstancedBufferAttribute(new Float32Array(16*Math.max(n,o.instanceMatrix.count>1?Math.ceil(1.5*n):0)),16)
        o.instanceColor=null
      }
      if(gather(o.instanceMatrix.array,o.ids,now.places,16,16)||o.count!==n)o.instanceMatrix.needsUpdate=true
      if(now.tints){
        o.instanceColor??=new T.InstancedBufferAttribute(new Float32Array(o.instanceMatrix.count*3).fill(1),3)
        if(gather(o.instanceColor.array,o.ids,now.tints,3,4))o.instanceColor.needsUpdate=true
      }
      o.count=n
    }
    matrices=now.matrices;colours=now.colours
    if(alone)now.seen()
    return {came,gone}
  }
  return {of:batch,sync,end(){for(const name of ['setGeometryAt','deleteGeometry','deleteInstance'])delete batch[name];batchState(batch).stir()}}
}
