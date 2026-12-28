// Cook at load: meshes that arrive as plain arrays (an imported GLB, a
// generated shape, an editor change) become cluster DAGs in workers and go
// straight into a GPU scene, with no package on disk. The same Rust core as
// tools/dag-cook.js, so the levels and error bounds are the same.
import {readDag,readField,pageLayout,PAGE_WORDS,BLOCK_WORDS} from './dag.js'
import {gpuScene} from './gpu-scene.js'
import {gpuFields} from './gpu-fields.js'

const spawnCook=()=>new Worker(new URL('./cook-worker.js',import.meta.url),{type:'module'})
const spawnMeshopt=()=>new Worker(new URL('./cook-worker-meshopt.js',import.meta.url),{type:'module'})

export const cookThreads=(cores=globalThis.navigator?.hardwareConcurrency??2,most=16)=>Math.max(1,Math.min(most,cores-1))

export const COOK_AHEAD=32768

// Largest first over a few workers; each holds one instance of the core
// and answers in the order it was asked. `spawn` and `threads` are
// replaceable for tests and for hosts with their own worker policy.
// field: {voxel, maxDim} also cooks each mesh's distance field (for
// cookedFields below). core: 'rust' | 'meshopt' | 'auto' picks the DAG
// builder for each mesh (dag.js dagBuilder). `ahead`: see COOK_AHEAD (0 =
// one mesh at a time). `progress({done, total, triangles, of})` is called
// as each mesh comes back: meshes and source triangles cooked so far, of
// how many.
export function cookMeshes(meshes,{threads=cookThreads(),field,core,spawn=core&&core!=='rust'?spawnMeshopt:spawnCook,progress,ahead=COOK_AHEAD}={}){
  const size=i=>meshes[i].indices.length/3
  const order=meshes.map((m,i)=>i).sort((a,b)=>meshes[b].indices.length-meshes[a].indices.length||a-b)
  const out=new Array(meshes.length),of=meshes.reduce((s,m,i)=>s+size(i),0)
  let next=0,done=0,triangles=0,over=false
  const lanes=[]
  return new Promise((resolve,reject)=>{
    // Whatever goes wrong, in one worker, on the way to it or with whoever is
    // told how far it is, ends all of them: nobody would wait for the rest.
    const stop=error=>{over=true;for(const {worker} of lanes)worker.terminate();reject(error)}
    const guarded=work=>(...given)=>{if(!over)try{work(...given)}catch(e){stop(e)}}
    const lane=()=>{
      const worker=spawn(),asked=[]
      let held=0
      const one={worker,open:true,ask:guarded((most=Infinity)=>{
        while(next<order.length&&asked.length<most&&(!asked.length||held+size(order[next])<=ahead)){
          const i=order[next++]
          asked.push(i);held+=size(i)
          worker.postMessage(field||core?{...meshes[i],field,core}:meshes[i])
        }
        if(asked.length)return
        worker.terminate();one.open=false
        if(!lanes.some(l=>l.open))resolve(out)
      })}
      worker.onmessage=guarded(({data})=>{
        if(data.error)throw Error(data.error)
        const i=asked.shift()
        held-=size(i);out[i]=data;triangles+=size(i)
        progress?.({done:++done,total:meshes.length,triangles,of})
        one.ask()
      })
      worker.onerror=guarded(e=>{throw Error(e.message||'Cook worker failed')})
      worker.onmessageerror=guarded(()=>{throw Error('A cooked mesh could not be read')})
      lanes.push(one)
    }
    if(!meshes.length)return resolve(out)
    guarded(()=>{for(let k=Math.min(threads,meshes.length);k>0;k--)lane()})()
    // Every worker gets its first mesh before any gets a second.
    for(const {ask} of lanes)ask(1)
    for(const {ask} of lanes)ask()
  })
}

// What a GPU scene must hold for these cooked meshes, all pages resident.
export function cookedCapacity(cooked,instances){
  let clusters=0,groups=0,pages=0,blocks=0,placed=0
  const counts=cooked.map(({hierarchy})=>{
    const dag=readDag(hierarchy)
    clusters+=dag.count;groups+=dag.groupErr.length;pages+=dag.pages.length/PAGE_WORDS
    blocks+=pageLayout(dag).blocks.reduce((s,b)=>s+b,0)
    return dag.count
  })
  for(const n of instances)placed+=counts[n.mesh]
  return {clusters,groups,pages,meshes:Math.max(1,cooked.length),blocks:Math.max(1,blocks),instances:Math.max(1,instances.length),
    visible:Math.max(64,placed),bytes:blocks*BLOCK_WORDS*4}
}

// One turn of the event loop, without the 4 ms floor of nested timers.
export const turn=()=>new Promise(resolve=>{
  const c=new MessageChannel()
  c.port1.onmessage=()=>{c.port1.close();resolve()}
  c.port2.postMessage(0)
})
// `await breathe()` between pieces of long work: gives the page a turn
// whenever `slice` ms have passed since the last one (0 = never). The work
// then runs for as long as that turn took when that is more than `slice`:
// where the page needs 30 ms for a frame, 4 ms of work between frames
// would make the work eight times as long; this way it is at most twice
// as long, and no frame comes later than its own length.
export function breather(slice=0,now=()=>performance.now(),wait=turn){
  let since=now(),budget=slice
  return async()=>{
    if(!(slice>0)||now()-since<budget)return
    const left=now()
    await wait()
    since=now();budget=Math.max(slice,since-left)
  }
}

// A GPU scene holding the cooked meshes whole. `instances`: {mesh, matrix}.
// `slice` (ms, 0 = off): give the page a turn whenever installing has
// held it that long, for a host that is drawing meanwhile (hand-over.js).
// The scene is not to be drawn before this resolves.
export async function cookedScene(device,cooked,instances,{width=2,height=2,raster=false,bins=0,reach=[],slice=0,now=()=>performance.now()}={}){
  const scene=await gpuScene(device,{...cookedCapacity(cooked,instances),width,height,raster,bins})
  const ids=[]
  const breathe=breather(slice,now)
  for(let i=0;i<cooked.length;i++){
    const {hierarchy,pages}=cooked[i]
    const added=scene.addMesh(hierarchy,{reach:reach[i]??0})
    // The mesh's group errors settle once, after its last page: settling
    // with every page is a pass over all its clusters each time.
    for(let p=0;p<added.pages.length;p++){
      if(!scene.installPage(added.pages[p].id,pages[p],{settle:false}))throw Error('The page pool is too small')
      await breathe()
    }
    if(added.pages.length)scene.settlePages(added.pages[0].id)
    ids.push(added.id)
    await breathe()
  }
  scene.setInstances(instances.map(n=>({mesh:ids[n.mesh],matrix:n.matrix,flags:n.flags??0,bin:n.bin??0})))
  return scene
}
// The distance fields of meshes cooked with `field`, in the atlas of a
// gpuFields whose clipmap is {size, levels, voxel}: what a package's
// fields/ files become in openScene, for lighting what was cooked at load.
// Instances for it are the same {mesh, matrix} the GPU scene takes.
export async function cookedFields(device,cooked,options){
  const read=cooked.map(c=>{
    if(!c.field)throw Error('Cooked without a distance field')
    return readField(c.field)
  })
  const shapes=read.map(({dims,voxel,origin,range,unsigned})=>({dims,voxel,origin,range,unsigned}))
  const fields=await gpuFields(device,{fields:shapes,...options})
  cooked.forEach((c,i)=>fields.setField(i,c.field))
  return fields
}
