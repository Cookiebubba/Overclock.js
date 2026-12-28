// A catalog is associated with the parsed manifest only. Ordinary loadMap
// calls and other simultaneous engines never see this package's resolver.
const sessions=new WeakMap()
export const matchFiles=manifest=>sessions.get(manifest)

const MiB=1024*1024
export const matchBudgets={
  low:{download:384*MiB,decoded:640*MiB,textures:1408*MiB},
  medium:{download:640*MiB,decoded:1024*MiB,textures:3072*MiB},
  high:{download:896*MiB,decoded:1536*MiB,textures:5120*MiB},
  ultra:{download:1280*MiB,decoded:2048*MiB,textures:7168*MiB}
}

export function checkBudget(kind,value,limit){
  if(!Number.isSafeInteger(limit)||limit<=0||!Number.isSafeInteger(value)||value<0)throw RangeError('Invalid match budget '+kind)
  if(value>limit)throw RangeError('Match '+kind+' uses '+value+' bytes, budget '+limit)
}

async function sha(bytes){
  const digest=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')
}
const mime={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',
  ktx2:'image/ktx2',glb:'model/gltf-binary',json:'application/json',mjs:'text/javascript',js:'text/javascript'}

// Verify both network and persistent-cache bytes. Decode one shard at a
// time per lane so the entire compressed and expanded pack never coexist
// as a single JS allocation. No network fallback is allowed for a missing key.
export async function openMatchPack(url,{preset='high',budget=matchBudgets[preset],
  cache=globalThis.caches,signal,lanes=3,report=()=>{}}={}){
  const start=performance.now()
  if(!budget||!Number.isInteger(lanes)||lanes<1||lanes>12)throw RangeError('Invalid match options')
  const catalog=new URL(url,globalThis.location?.href)
  if(globalThis.location&&catalog.origin!==location.origin)throw Error('Match packs must be same-origin')
  const response=await fetch(catalog,{cache:'no-cache',redirect:'error',signal})
  if(!response.ok)throw Error('Match catalog HTTP '+response.status)
  const bytes=await response.arrayBuffer()
  const index=JSON.parse(new TextDecoder().decode(bytes))
  if(index.version!==1||!Array.isArray(index.shards)||!index.files)throw Error('Invalid match catalog')
  let packed=bytes.byteLength,decoded=0
  for(const item of index.shards){
    if(!/^[a-f0-9]{64}$/.test(item.hash)||!Number.isSafeInteger(item.bytes)||item.bytes<=0||
      !Number.isSafeInteger(item.decoded)||item.decoded<=0||item.decoded>256*MiB)throw Error('Invalid match shard')
    packed+=item.bytes
    decoded+=item.decoded
  }
  checkBudget('download',packed,budget.download)
  checkBudget('decoded',decoded,budget.decoded??matchBudgets[preset]?.decoded)
  const root=new URL('./',catalog)
  const ids=index.shards.map(()=>[])
  for(const [name,span] of Object.entries(index.files)){
    if(!Array.isArray(span)||span.length!==3||!span.every(Number.isSafeInteger))throw Error('Invalid match span')
    const [id,offset,length]=span
    const key=new URL(name,root)
    if(!ids[id]||!key.href.startsWith(root.href)||offset<0||length<=0||
      offset+length>index.shards[id].decoded)throw Error('Invalid match file '+name)
    ids[id].push({name,url:key.href,offset,length})
  }
  const stats={packed,decoded,downloaded:bytes.byteLength,cached:0,ready:0,total:index.shards.length,cacheErrors:0}
  const cacheProblem=e=>{stats.cacheErrors++;stats.cacheError=e.message}
  let bucket
  try{bucket=await cache?.open('ward-match-v1')}catch(e){cacheProblem(e)}
  const files=new Map(),objects=new Set()
  let next=0,closed=false,locked=false
  const violations=[]
  function dispose(){
    closed=true
    files.clear()
    for(const path of objects)URL.revokeObjectURL(path)
    objects.clear()
  }
  async function lane(){
    while(!closed&&next<index.shards.length){
      const i=next++,part=index.shards[i],link=new URL(part.hash+'.bin',root).href
      const cacheKey=new URL('/.match-cache/'+part.hash,root).href
      signal?.throwIfAborted()
      let raw
      if(bucket){
        try{
          const hit=await bucket.match(cacheKey)
          if(hit){
            const candidate=await hit.arrayBuffer()
            if(candidate.byteLength===part.bytes&&await sha(candidate)===part.hash){
              raw=candidate;stats.cached+=part.bytes
            }else await bucket.delete(cacheKey)
          }
        }catch(e){cacheProblem(e)}
      }
      if(!raw){
        const r=await fetch(link,{cache:'no-store',redirect:'error',signal})
        if(!r.ok)throw Error('Match shard HTTP '+r.status)
        raw=await r.arrayBuffer()
        if(raw.byteLength!==part.bytes||await sha(raw)!==part.hash)throw Error('Match shard integrity failure')
        stats.downloaded+=part.bytes
        if(bucket)try{await bucket.put(cacheKey,new Response(raw))}catch(e){cacheProblem(e)}
      }
      const blob=part.gzip?await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).blob():new Blob([raw])
      if(blob.size!==part.decoded)throw Error('Invalid match shard length')
      if(closed)return
      const pool=new Map()
      for(const {name,url,offset,length} of ids[i]){
        const type=mime[name.split('.').at(-1).toLowerCase()]||'application/octet-stream'
        const key=offset+'/'+length+'/'+type
        if(!pool.has(key)){
          const local=URL.createObjectURL(blob.slice(offset,offset+length,type))
          pool.set(key,local)
          objects.add(local)
        }
        files.set(url,pool.get(key))
      }
      stats.ready++
      report({...stats})
    }
  }
  function resolve(ref){
    if(closed)throw Error('Match pack disposed')
    if(/^(blob|data):/.test(ref))return ref
    const u=new URL(ref,root)
    u.hash=''
    if(locked){violations.push(u.href);throw Error('Asset requested after match start '+u.pathname)}
    const path=files.get(u.href)
    if(!path)throw Error('Asset absent from match pack '+u.pathname)
    return path
  }
  try{
    await Promise.all(Array.from({length:lanes},lane))
    const read=async name=>(await fetch(resolve(name),{signal})).json()
    const [map,manifest]=await Promise.all([read('map.json'),read('manifest.json')])
    manifest.baseURL=map.baseURL=root.href
    for(const layer of [manifest.bake,manifest.mapBake])if(layer?.url)layer.url=resolve(layer.url)
    const session={resolve,stats,meshopt:index.stats?.meshopt>0,lock(){locked=true},violations}
    sessions.set(manifest,session)
    stats.preloadMs=performance.now()-start
    return {map,manifest,stats,session,budget,dispose}
  }catch(e){dispose();throw e}
}

// The map may only enter simulation after all LOD queues have drained and
// each supplied play camera has passed a real GPU fence. Include every spawn
// and effect staging camera in this list. Late resource entries fail the gate.
export function matchGate(session,budget,observe=globalThis.PerformanceObserver){
  const started=performance.now()
  const record=entries=>{
    for(const r of entries){
      if(r.startTime<started||!/^https?:/i.test(r.name))continue
      if(/\.(?:glb|gltf|bin|ktx2|webp|png|jpe?g|avif|basis|wasm)(?:[?#]|$)/i.test(r.name)||r.initiatorType==='img')
        session.violations.push(r.name)
    }
  }
  const observer=observe&&new observe(list=>record(list.getEntries()))
  observer?.observe({type:'resource'})
  session.lock()
  function assertClean(stats){
    if(observer)record(observer.takeRecords())
    if(session.violations.length)throw Error('Late match asset '+session.violations[0])
    if(stats.streaming?.failed||!stats.streaming?.done||stats.runtime?.failed)throw Error('Match assets incomplete')
    checkBudget('textures',stats.textureMemory,budget.textures)
  }
  return {assertClean,dispose:()=>observer?.disconnect()}
}

export async function prepareMatch(engine,pack,cameras,{signal,timeout=15*60*1000,
  frame=()=>new Promise(requestAnimationFrame),onFirstFrame}={}){
  if(!Array.isArray(cameras)||!cameras.length||cameras.some(c=>!c.isCamera))throw Error('Expected match cameras')
  const start=performance.now()
  const check=()=>{
    signal?.throwIfAborted()
    if(performance.now()-start>timeout)throw Error('Match preload timeout')
    const stats=engine.stats()
    if(stats.streaming?.failed||stats.runtime?.failed)throw Error(stats.streaming?.lastError||stats.runtime?.lastError||'Match asset failure')
    checkBudget('textures',stats.textureMemory,pack.budget.textures)
    return stats
  }
  await engine.loadMap(pack.map,pack.manifest)
  await engine.whenReady()
  await engine.warmup([cameras[0]])
  engine.render(0,cameras[0])
  await frame();await frame()
  pack.stats.firstFrameMs=performance.now()-start+pack.stats.preloadMs
  onFirstFrame?.(check())
  while(!check().streaming.done){
    engine.render(0,cameras[0])
    await frame()
  }
  for(const camera of cameras){
    engine.resetHistory()
    await engine.warmup([camera])
    engine.render(0,camera)
    check()
  }
  await engine.warmup([cameras[0]])
  const state=check()
  const gate=matchGate(pack.session,pack.budget)
  try{gate.assertClean(state)}catch(e){gate.dispose();throw e}
  pack.stats.matchReadyMs=performance.now()-start+pack.stats.preloadMs
  return gate
}
