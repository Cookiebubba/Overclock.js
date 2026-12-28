// Shapes whose forms are made beforehand.
//
// What stands still is felt triangle by triangle, and to put thousands of them
// in order takes the world longer than a tick has: 4 ms for a rock of 5000
// triangles, 2 for a square of ground with 129 by 129 heights, seconds for a
// town. This does it before, in a helper thread (squares.js) or on a server, and
// the world then only takes what was made:
//
//   const maker=await createMaker()
//   const rock=maker.ready({type:'mesh',points,triangles,coarse:.01})
//   sim.add({type:'still',shape:rock,matter:'stone',at:[0,0,0]})
//
// The new shape has one list, `ready`, in place of all others. It is the same
// form to the last bit, so it makes no difference who has made it. It can be
// sent to other threads, but not be kept for longer than the module of the
// physics stays the same: a world does not take what another version has made.
//
// A mesh is made for the size it says (stretch), and felt right from a quarter
// of that to four times as large. For rows (`of`) that are of very different
// sizes give one shape for each four times.
import {physicsCore} from './core.js'
import {coarseReady} from './coarse.js'
import {MADE,shapeKit} from './shapes.js'

// The memory of a module never gets smaller: after so many bytes a new one is
// taken.
const MOST=64*2**20
const LISTS=['points','triangles','heights','nx','nz','cell','coarse','twigs','cards','grid','wide']

// module, bytes: as for createSim, for those who have the module already.
export async function createMaker({module=null,bytes=null}={}){
  if(!module&&bytes)module=await WebAssembly.compile(bytes)
  await coarseReady()
  let kit=null,core=null,names=[]
  // What something is made of is a number of the list that goes with it.
  const matter=name=>{const k=names.indexOf(name);return k<0?names.push(name)-1:k}
  const anew=async()=>{core=await physicsCore({module,rescued:false});kit=shapeKit(core,matter)}
  await anew()

  function made(s){
    const {matter:own,matters,...rest}=s
    names=[]
    const index=kit.made(s)
    for(const key of LISTS)delete rest[key]
    // Of a mesh it says into how many pieces it may be cut when it moves.
    if(s.type==='hull')delete rest.most
    if(!index)return {...rest,type:'pieces',pieces:[]}
    const p=core.x.px_made(index)>>2,{u32,u8}=core,count=u32[p+7],size=u32[p+8],first=MADE+(count+7&~7),out=new Uint8Array(first+size)
    out.set(u8.subarray(p*4,p*4+MADE));new Uint32Array(out.buffer,36,2).fill(0)
    out.set(u8.subarray(u32[p+9],u32[p+9]+count),MADE);out.set(u8.subarray(u32[p+10],u32[p+10]+size),first)
    core.x.px_drop(index)
    return {...rest,ready:out,...count?{matters:names}:own!==undefined&&{matter:own}}
  }
  function ready(s){
    for(const list of ['pieces','items','of'])if(s[list])return {...s,[list]:s[list].map(ready)}
    return !s.ready&&(s.points||s.heights)?made(s):s
  }
  return {
    // The same shape with its forms made. What of it cannot be felt is a shape
    // without pieces.
    ready,
    // Is called now and then by those who make a lot.
    async tidy(){if(core.bytes>MOST)await anew()}
  }
}
