import {BufferAttribute} from "../../node_modules/three/build/three.webgpu.js"

// One instance per shoot. In a full draw or where instance offsets
// aren't available, the free X coordinate of this one-root geometry
// selects a list. Keep the original Y row codes and triangle winding.
export function joinCoverShapes(full,basic){
  const a=full.attributes.position,b=basic.attributes.position
  const first=full.index.count
  const position=new Float32Array(a.array.length+b.array.length)
  position.set(a.array)
  position.set(b.array,a.array.length)
  for(let i=a.array.length;i<position.length;i+=3)position[i]=1
  const index=new Uint16Array(first+basic.index.count)
  index.set(full.index.array)
  for(let i=0;i<basic.index.count;i++)index[first+i]=a.count+basic.index.array[i]
  full.setAttribute('position',new BufferAttribute(position,3))
  full.setIndex(new BufferAttribute(index,1))
  basic.dispose()
  return first
}

// Every instance starts a batch of vertices of its own on the card. A shoot
// has a few dozen and fills a batch badly, so a view draws them in bundles:
// one instance is so many shoots. The shape is there once for each of them
// and has the number of the copy in the free Z coordinate. Returns the shape's
// first index of the second list, as joinCoverShapes does.
export function bundleShape(shape,first,copies){
  const {position}=shape.attributes,{array:corners}=shape.index
  const spans=(first?[[0,first],[first,corners.length]]:[[0,corners.length]]).map(([from,to])=>{
    let low=Infinity,high=0
    for(let i=from;i<to;i++){low=Math.min(low,corners[i]);high=Math.max(high,corners[i]+1)}
    return {from,to,low,high}
  })
  const vertices=copies*spans.reduce((n,s)=>n+s.high-s.low,0)
  const codes=new Float32Array(3*vertices),index=new (vertices>65535?Uint32Array:Uint16Array)(copies*corners.length)
  let v=0,k=0
  for(const {from,to,low,high} of spans)for(let copy=0;copy<copies;copy++){
    for(let i=from;i<to;i++)index[k++]=v+corners[i]-low
    for(let i=low;i<high;i++,v++){
      codes[3*v]=position.getX(i);codes[3*v+1]=position.getY(i);codes[3*v+2]=copy
    }
  }
  shape.setAttribute('position',new BufferAttribute(codes,3))
  shape.setIndex(new BufferAttribute(index,1))
  return first*copies
}

// A WebGPU indexed draw has five words. Keep the two instance counts
// independent while sharing the vertex and index bindings.
export function coverCommands(count,first){
  return first?new Uint32Array([first,0,0,0,0, count-first,0,first,0,0]):
    new Uint32Array([count,0,0,0,0])
}
// The commands of a view count bundles. Behind them, from this word on, is
// how many shoots each of its two lists has.
export const KEPT=10,VIEW_BYTES=48
export function resetCover(encoder,args){
  encoder.clearBuffer(args,4,4)
  if(args.size>20)encoder.clearBuffer(args,24,4)
  if(args.size>=VIEW_BYTES)encoder.clearBuffer(args,KEPT*4,8)
}

// Shared by growth and selection. "draw" is an array of one or two
// indexed indirect commands. Instance counts are at words 1 and 6.
// List 2 means no contribution. The directive has to come first.
// bundle: how many shoots an instance draws, 0 for growth, whose
// commands count the shoots themselves.
const taken=(list,count,bundle)=>bundle?`cvTake(${list}u,${count})`:`atomicAdd(&draw[${5*list+1}],${count})`
const take=bundle=>bundle?`
fn cvTake(list: u32, count: u32) -> u32 {
  let first = atomicAdd(&draw[${KEPT}u+list],count);
  atomicMax(&draw[5u*list+1u],(first+count+${bundle-1}u)/${bundle}u);
  return first;
}
`:''
const separate=bundle=>take(bundle)+`
fn cvReserve(list: u32) -> u32 {
  if (list > 1u) { return 0u; }
  return ${bundle?'cvTake(list,1u)':'atomicAdd(&draw[5u*list+1u],1u)'};
}
`

const together=bundle=>take(bundle)+`
// A workgroup has only 128 lanes. Count two lists in one word
// without a carry between halves. Keep the global counters full
// width. Even the inactive tail contributes to the subgroup sum.
fn cvReserve(list: u32) -> u32 {
  let take = select(select(1u,65536u,list == 1u),0u,list > 1u);
  let count = subgroupAdd(take);
  let offset = subgroupExclusiveAdd(take);
  var first = vec2u(0);
  if (subgroupElect()) {
    if ((count & 65535u) > 0u) { first.x = ${taken(0,'count & 65535u',bundle)}; }
    if (count >= 65536u) { first.y = ${taken(1,'count >> 16u',bundle)}; }
  }
  let base = subgroupBroadcastFirst(first);
  return select(base.x + (offset & 65535u),base.y + (offset >> 16u),list == 1u);
}
`

export function coverSlots(subgroups,bundle=0){
  return subgroups?'enable subgroups;\n'+together(bundle):separate(bundle)
}

// A view keeps both of its lists in one array, one from each end. Between
// them there is room for the unused places of their last bundles, which the
// vertex stage tells from the count above.
export const listRoom=(shoots,bundle)=>shoots+bundle
export const putCode='ids[select(at,arrayLength(&ids)-1u-at,list == 1u)] = slot;'

// Read both commands together only in the offline diagnostics.
export function coverTotals(data,k,bundle=0){
  const at=bundle?[k+KEPT,k+KEPT+1]:[k+1,k+6],[full,basic]=at.map(i=>data[i]),copies=bundle||1
  return {submitted:full+basic,basic,triangles:(full*data[k]+basic*data[k+5])/3/copies}
}
