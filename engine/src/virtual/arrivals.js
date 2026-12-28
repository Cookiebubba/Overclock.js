// What there is in a world and what has come so far, told apart by what a view
// can leave out: what casts no shadow, what stands still or moves, and its set.
// From it a view knows the most it can be asked for, whether anything is new
// to it, and where the records of that are. A sun map that holds only what moves
// has nothing to do with a wood that comes in, and that of the far hills nothing
// with the herbs.
import {NO_SHADOW,STILL,MOVING,SETS,CASTERS,ONLY_STILL,ONLY_MOVING} from './shaders.js'

const NAMES=['visible','items','indices']
export const none=()=>({visible:0,items:0,indices:0})
// As many ranges of records are remembered. What was there before goes first.
const LONG=4096

// Three bits as they are in the flags of an object, and its set.
const kindOf=flags=>(flags>>>SETS)<<3|flags>>1&7
const shows=(kind,{flags,without})=>{
  const f=kind<<1&14
  return !(flags&CASTERS&&f&NO_SHADOW||flags&ONLY_STILL&&!(f&STILL)||flags&ONLY_MOVING&&!(f&MOVING)||without>>>(kind>>>3)&1)
}

// Ranges, [from, to] each, in their order and none of them twice.
export function union(ranges){
  const all=ranges.map(r=>[r[0],r[1]]).sort((a,b)=>a[0]-b[0]),out=[]
  for(const r of all){
    const last=out.at(-1)
    if(last&&r[0]<=last[1])last[1]=Math.max(last[1],r[1])
    else out.push(r)
  }
  return out
}

// A handle is {at, count, step, flags, mesh}: `count` records from `at` on, `step`
// of them for each object. A view is {flags, without, largest}, as in `prepare`
// (scene.js); in `largest` it hears of the largest single one that has come.
export function createArrivals(){
  const kinds=new Map(),journal=[],views=new Set()
  let forgotten=0,heard=0
  const kindFor=flags=>{
    const key=kindOf(flags)
    let kind=kinds.get(key)
    if(!kind)kinds.set(key,kind={key,total:none(),come:none()})
    return kind
  }
  const askedBy=({fine,groups,triangles})=>({visible:fine,items:groups,indices:triangles*3})
  function change({mesh,flags,count,step},sign){
    const one=askedBy(mesh),{total}=kindFor(flags)
    for(const k of NAMES)total[k]+=sign*count/step*one[k]
  }
  // n of its objects are new, shown again, or suddenly somewhere else or far
  // larger: some of those in `count` records from `at` on.
  function came(handle,n,at=handle.at,count=handle.count){
    if(!n)return
    const one=askedBy(handle.mesh),{key,come}=kindFor(handle.flags)
    for(const k of NAMES)come[k]+=n*one[k]
    for(const view of views)if(shows(key,view))for(const k of NAMES)view.largest[k]=Math.max(view.largest[k],one[k])
    note(at,count,key)
  }
  function note(at,count,key){
    const last=journal.at(-1)
    if(last&&last[1]===at&&last[2]===key&&forgotten+journal.length>heard)last[1]=at+count
    else journal.push([at,at+count,key])
    if(journal.length>=LONG)forgotten+=journal.splice(0,LONG/2).length
  }
  return {came,
    add(handle){change(handle,1);came(handle,handle.count/handle.step)},
    // The same for what nobody is to see yet. It comes when it is shown.
    hold(handle){change(handle,1)},
    remove(handle){change(handle,-1)},
    // Its records lie elsewhere now. Nothing has come, but whoever has not seen
    // it yet finds it there.
    shifted({at,count,flags}){note(at,count,kindOf(flags))},
    watch(view){views.add(view)},
    leave(view){views.delete(view)},
    // The most that can be asked for in a view, every object at its finest, and the
    // same of all that has come so far.
    sums(view){
      const total=none(),come=none()
      for(const kind of kinds.values())if(shows(kind.key,view))for(const k of NAMES){total[k]+=kind.total[k];come[k]+=kind.come[k]}
      return {total,come}
    },
    // How far this has got, for `since`.
    now(){return heard=forgotten+journal.length},
    // The records of what is new to a view since then, or null if that is too long ago.
    since(then,view){return then<forgotten?null:union(journal.slice(then-forgotten).filter(r=>shows(r[2],view)))}}
}
