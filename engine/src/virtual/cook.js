// Meshes to virtual geometry on background threads.
import {buffersOf} from './table.js'

export const cookThreads=(cores=globalThis.navigator?.hardwareConcurrency??2,most=12)=>Math.max(1,Math.min(most,cores-1))

// What has been taken: {meshes, kept (from an earlier visit), asked (that
// needed to know what their pictures show), triangles, ms (of all workers
// together, also those that shared a mesh), slowest}.
export const cooked={meshes:0,kept:0,asked:0,triangles:0,ms:0,slowest:[]}

// What is still on its way: waiting for a worker, and with one.
export const cooking=()=>({queued:queue.map(j=>j.name),working:crew.flatMap(w=>[...w.jobs.values()].map(({job})=>job.name)),workers:crew.length})

// Workers are made as they are needed and end when nothing is left to do.
// Each holds a few small meshes, so that it need not wait for a page that
// is busy with a frame.
const AHEAD=32768
// A mesh that is larger than those takes a worker of its own, and some 300 to
// 800 bytes a triangle while it is made: with eleven of a million triangles
// under way at once a page would hold several gigabytes. So all large ones
// together may take an eighth of the machine's memory (as far as a browser
// tells: eight gigabytes at most), or one alone what it needs. And a worker
// never gives memory back, so one that holds more than KEEPS ends.
const NEEDS=500,KEEPS=2**26,room=()=>(globalThis.navigator?.deviceMemory??8)*2**27
const spawnCook=()=>new Worker(new URL('./cook-worker.js',import.meta.url),{type:'module'})
let queue=[],crew=[],numbers=0,resting=null,how={spawn:spawnCook,threads:1}
// Names of the packs (store.js) that some of it came from.
const used=new Set()
// Has an earlier visit left anything? null: not known yet, 'asked'.
let stored=null
// Has anything been made or found since the store was last tidied?
let untidy=false
// Whoever draws says here how far it is:
//   'loading'  until its first picture. The page has much else to do then
//              and no processor to spare. What something else is drawn in
//              place of is made after it, and only looked for among what an
//              earlier visit left, by a quarter of the workers.
//   'drawing'  while frames follow one another: half of the workers go on.
//   null       at any other time: all of them.
export const drawing=new Set()

// source(): what makeVirtual takes, in arrays of its own that go to the
// worker. Asked for when its turn comes, so that a large scene is not
// copied all at once. first: before all that are not. keep: remember the
// result for the next visit.
// later: {wait, missed()}, for what something else is drawn in place of.
// While `wait` is true it can wait for the first picture, that of its own scene
// and not of any other in the page; missed is called once if it does, because
// no earlier visit has left it. Set `wait` to false and call `wake` to have it
// made at once after all.
export function cookVirtual(source,{name='',triangles=0,first=false,later=null,spawn=spawnCook,threads=cookThreads(),keep=true}={}){
  how={spawn,threads}
  return new Promise((ok,no)=>{
    line({task:()=>({source:source(),keep}),keep,ok,no,name,triangles,all:triangles,first,later,missed:false,ms:0})
    next()
  })
}
export const wake=()=>next()
// The largest first: one that starts last keeps everyone waiting. all: how many
// triangles the mesh has of which this is a piece.
function line(job){
  let at=queue.length
  while(at&&(job.first&&!queue[at-1].first||job.first===queue[at-1].first&&queue[at-1].all<job.all))at--
  queue.splice(at,0,job)
}
// A large mesh comes back in pieces for whoever is free (make.js). When all of
// them are done one worker makes a mesh of them.
function shareOut(job,{pieces,rest,key}){
  const cooked=[]
  let left=pieces.length
  const no=e=>{queue=queue.filter(j=>j.of!==job);job.no(e)}
  pieces.forEach((piece,i)=>line({...job,of:job,task:()=>({piece}),triangles:job.all/pieces.length,later:null,no,ok(made){
    cooked[i]=made.cooked
    if(!--left)line({...job,task:()=>({whole:{cooked,rest,key},keep:job.keep}),triangles:job.all/2,later:null})
  }}))
}
function miss(job){
  if(job.missed)return
  job.missed=true
  job.later.missed?.()
}
function next(){
  clearTimeout(resting)
  const {threads}=how,paces=[...drawing].map(f=>f()),loading=paces.includes('loading')
  const waits=job=>loading&&job.later?.wait
  if(stored===null&&queue.some(j=>waits(j)&&j.keep)){
    stored='asked'
    if(!crew.length)crew.push(hire())
    crew[0].worker.postMessage({ask:true})
  }
  for(const job of [...queue])if(waits(job)&&(stored===false||!job.keep))miss(job)
  for(;;){
    // A large one that has to wait lets smaller ones pass, but no large one.
    let large=crew.reduce((sum,w)=>sum+(w.held>AHEAD?w.held*NEEDS:0),0)
    const fits=({triangles})=>{
      if(triangles<=AHEAD||!large||large+triangles*NEEDS<=room())return true
      large=Infinity
      return false
    }
    const job=queue.find(j=>waits(j)?stored===true&&!j.missed:fits(j))
    if(!job)break
    // Looking one up is a small part of the work of making it.
    const look=waits(job),size=look?job.triangles/16:job.triangles
    const most=look?Math.ceil(threads/4):paces.includes('drawing')?Math.ceil(threads/2):threads
    let to=crew.reduce((a,b)=>a&&a.held<=b.held?a:b,null)
    if(to?.jobs.size&&crew.length<most)to=null
    else if(!to?.jobs.size&&crew.filter(w=>w.jobs.size).length>=most)return
    if(to?.jobs.size&&to.held+size>AHEAD)return
    if(!to)crew.push(to=hire())
    queue.splice(queue.indexOf(job),1)
    const id=numbers++
    try{
      const task=job.task()
      to.jobs.set(id,{job,size});to.held+=size
      to.worker.postMessage({id,look,...task},[...buffersOf(task)])
    }catch(e){if(to.jobs.delete(id))to.held-=size;job.no(e)}
  }
  if((untidy||crew.length)&&!queue.length&&!crew.some(w=>w.jobs.size))resting=setTimeout(rest,4000)
}
function hire(){
  const one={worker:how.spawn(),jobs:new Map(),held:0}
  one.worker.onmessage=({data})=>{
    if(data.left){one.worker.terminate();return}
    // Tidied up. It may have been given more to do since it was asked.
    if(data.tidy){if(!one.jobs.size)dismiss(one);return}
    if('stored' in data){stored=data.stored;next();return}
    untidy=true
    const {job,size}=one.jobs.get(data.id)
    one.jobs.delete(data.id);one.held-=size
    if(data.holds>KEEPS&&!one.jobs.size){
      crew=crew.filter(w=>w!==one)
      one.worker.postMessage({leave:true})
    }
    if(data.error)job.no(Error(data.error))
    else if(data.missed){line(job);miss(job)}
    else if(data.pieces||data.cooked){
      cooked.ms+=data.ms;(job.of??job).ms+=data.ms
      if(data.pieces)shareOut(job,data)
      else job.ok(data)
    }else{
      cooked.ms+=data.ms
      if(data.pack)used.add(data.pack)
      // It may only have asked for its pictures.
      if(data.layout.loose)cooked.asked++
      else{
        cooked.meshes++;cooked.kept+=data.kept?1:0;cooked.triangles+=job.all
        cooked.slowest=[...cooked.slowest,{name:job.name,triangles:job.all,ms:Math.round(job.ms+data.ms)}].sort((a,b)=>b.ms-a.ms).slice(0,5)
      }
      job.ok(data)
    }
    next()
  }
  one.worker.onerror=e=>{
    dismiss(one)
    if(stored==='asked')stored=false
    for(const {job} of one.jobs.values())job.no(Error(e.message||'The virtual geometry worker failed'))
    next()
  }
  return one
}
function dismiss(one){one.worker.terminate();crew=crew.filter(w=>w!==one)}
// The last to leave tidies the store.
function rest(){
  for(const one of crew.slice(1))dismiss(one)
  if(untidy&&!crew.length)crew.push(hire())
  untidy=false
  crew[0]?.worker.postMessage({tidy:true,used:[...used]})
}
