// Meshes as patches (patches.js). What takes longer than a picture may wait for
// it is done in workers, beside everything else, and there a mesh gets coarser
// versions of itself, too, for when it is further away.
import {PART,levelsOf} from './patches.js'
import {partsIn} from './rounder.js'
import {valuesOf} from '../mesh-numbers.js'

const MANY=1000                           // triangles that are worth a worker, as they are or cut into rounder ones
const CREW=Math.min(4,Math.max(1,(globalThis.navigator?.hardwareConcurrency??4)>>1))
const idle=[],waiting=[];let busy=0

// options: those of levelsOf. Returns what that does, or a promise of it.
export function shapesOf(geometry,options){
  const {index,attributes:{position}}=geometry,few=()=>(index??position).count<MANY*3&&partsIn(geometry,PART*(options.unit??1))<MANY
  if(typeof Worker==='undefined'||!position||!options.drape&&!options.edges&&few())return levelsOf(geometry,options)
  return new Promise((done,fail)=>{waiting.push({given:plain(geometry),options,done,fail});next()})
    // Where there can be no workers it takes its time here.
    .catch(e=>{if(e.told)throw e;return levelsOf(geometry,options)})
}

// All of a mesh that patches are made of, as numbers that can be sent.
function plain({attributes,index,drawRange}){
  const all={},buffers=[],sent=a=>{buffers.push(a.buffer);return a}
  for(const key of ['position','normal','uv','color','tangent']){
    const a=attributes[key];if(!a)continue
    all[key]={array:sent(valuesOf(a)),itemSize:a.itemSize}
  }
  return {buffers,attributes:all,index:index&&sent(Uint32Array.from({length:index.count},(_,i)=>index.getX(i))),drawRange:drawRange&&{start:drawRange.start,count:drawRange.count}}
}
// And back: what levelsOf asks of a mesh.
export const meshLike=({attributes,index,drawRange})=>({
  attributes:Object.fromEntries(Object.entries(attributes).map(([key,{array,itemSize}])=>[key,{array,itemSize,count:array.length/itemSize}])),
  index:index&&{count:index.length,getX:i=>index[i]},drawRange})

function next(){
  // Nobody stays when there is nothing left to do.
  if(!waiting.length){for(const w of idle.splice(0)){w.terminate();busy--}return}
  if(!idle.length&&busy>=CREW)return
  const {given:{buffers,...given},options,done,fail}=waiting.shift(),leave=w=>{w.terminate();busy--}
  let w=idle.pop()
  if(!w)try{w=new Worker(new URL('./shapes-worker.js',import.meta.url),{type:'module'});busy++}catch(e){fail(e);return next()}
  w.onmessage=({data:{levels,error}})=>{idle.push(w);if(levels)done(levels);else fail(Object.assign(Error(error),{told:true}));next()}
  w.onerror=e=>{e.preventDefault?.();leave(w);fail(Error(e.message));next()}
  w.postMessage({...given,options},buffers)
}
