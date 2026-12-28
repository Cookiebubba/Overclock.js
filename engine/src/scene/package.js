// A cooked scene package (tools/dag-cook.js) on a GPU scene: the manifest
// and hierarchies up front, pages through src/page-queue.js as the view
// asks for them, least recently wanted out when the pool is full.
import {digestHex} from '../chunk.js'
import {gpuScene} from './gpu-scene.js'
import {BLOCK_WORDS} from './dag.js'
import {pageStreamer} from './stream.js'
import {pageQueue} from '../page-queue.js'
import {gpuFields} from './gpu-fields.js'
import {unpackLiquid} from '../liquid-cook.js'

export async function openScene(device,dir,{width,height,budget=Infinity,slots=4,maxAttempts=3,timeoutMs=30000,staging=32*1024*1024,place,lighting=false,raster=true,fieldSize=128,fieldLevels=4,fieldVoxel=0.25}={}){
  if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>2147483647)throw RangeError('Invalid page timeout')
  async function request(file){
    const response=await fetch(dir+'/'+file,{signal:AbortSignal.timeout(timeoutMs)})
    if(!response.ok)throw Error('Missing '+file+' '+response.status)
    return response
  }
  const meta=await (await request('scene.json')).json()
  if(meta.version!==2)throw Error('Unknown scene package')
  const hier=new Uint32Array(await (await request(meta.hierarchy.file)).arrayBuffer())
  if(hier.length!==meta.hierarchy.words||meta.hierarchy.sha256&&await digestHex(hier)!==meta.hierarchy.sha256)throw Error('Hierarchy does not match the manifest')
  const live=meta.meshes.filter(Boolean)
  const sum=f=>live.reduce((s,m)=>s+f(m),0)
  const pinned=sum(m=>m.pages[0].blocks),all=sum(m=>m.pages.reduce((s,p)=>s+p.blocks,0))
  // The pool holds the budget; the coarsest page of every mesh always fits.
  const blocks=Math.min(all,Math.max(Math.floor(budget/(BLOCK_WORDS*4)),pinned))
  // `place` may replace the package's own placements (same mesh indices).
  const placements=place?place(meta.instances):meta.instances
  const placed=placements.reduce((s,n)=>s+meta.meshes[n.mesh].clusters,0)
  const scene=await gpuScene(device,{width,height,clusters:sum(m=>m.clusters),groups:sum(m=>m.groups),pages:sum(m=>m.pages.length),
    meshes:live.length,instances:Math.max(1,placements.length),blocks,visible:Math.max(64,placed),raster})
  const queue=pageQueue({slots,workerTimeout:timeoutMs,budget:staging,spawn:()=>new Worker(new URL('./page-worker.js',import.meta.url),{type:'module'})})
  const streamer=pageStreamer({maxAttempts,budget:blocks*BLOCK_WORDS,install:scene.installPage,evict:scene.evictPage,
    fetchPage:(page,priority)=>queue.get(page.job,Math.min(priority,1e12)).then(data=>new Uint32Array(data.buffer,data.byteOffset,data.byteLength/4))})
  let ids,instances,fields=null
  try{
    ids=meta.meshes.map(m=>{
      if(!m)return -1
      const added=scene.addMesh(hier.subarray(m.hier[0],m.hier[0]+m.hier[1]))
      streamer.add(added.pages.map((p,i)=>({...p,job:{url:dir+'/'+m.pages[i].file,bytes:m.pages[i].bytes,hash:m.pages[i].hash}})))
      return added.id
    })
    instances=placements.map(n=>({mesh:ids[n.mesh],matrix:n.matrix}))
    scene.setInstances(instances)
    if(lighting){
      fields=await gpuFields(device,{fields:live.map(m=>m.field),size:fieldSize,levels:fieldLevels,voxel:fieldVoxel})
      await Promise.all(live.map(async(m,i)=>{
        const response=await request(m.field.file)
        const bytes=await new Response(response.body.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()
        if(bytes.byteLength!==m.field.bytes)throw Error('Damaged field')
        fields.setField(i,new Uint32Array(bytes))
      }))
    }
    await streamer.requirePages(true)
  }catch(error){
    await streamer.idle()
    queue.trim()
    throw error
  }
  // Call once a frame or less; it skips while a readback is in flight.
  async function update(){
    const requests=await scene.feedback()
    if(requests)streamer.want(requests)
    return requests
  }
  const everything=()=>streamer.requirePages()
  const idle=streamer.idle
  return {meta,scene,fields,streamer,queue,instances,placed,meshIds:ids,liquids:sceneLiquids(dir,meta),update,everything,idle,bytes:{all:all*BLOCK_WORDS*4,pinned:pinned*BLOCK_WORDS*4,pool:blocks*BLOCK_WORDS*4}}
}

// The liquids cooked into a package (tools/dag-cook.js with liquid regions;
// src/liquid-cook.js cookLiquids): [{name, grid, live, report, load()}].
// load() resolves to a liquidRegion holding the cooked liquid over its
// bed, ready for a liquid stack, and for liquidSim with `live` to go on from.
export function sceneLiquids(dir,meta){
  return (meta.liquids??[]).map(l=>({name:l.name,grid:l.grid,live:l.live,report:l.report,
    async load(){
      const response=await fetch(dir+'/'+l.file)
      if(!response.ok)throw Error('Missing liquid '+response.status)
      const bytes=await new Response(response.body.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()
      if(bytes.byteLength!==l.bytes)throw Error('Damaged liquid')
      return unpackLiquid(new Uint8Array(bytes))
    }}))
}
