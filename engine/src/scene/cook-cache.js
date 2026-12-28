const subtle=globalThis.crypto?.subtle
const hex=buffer=>Array.from(new Uint8Array(buffer),b=>b.toString(16).padStart(2,'0')).join('')

// Bump when the JavaScript side of the cook changes what it makes. The
// Wasm cores are fingerprinted from their bytes (cookFingerprint).
export const COOK_VERSION=1

let fingerprint
const CORES=()=>[new URL('./scene.wasm',import.meta.url),new URL('./scene-simd.wasm',import.meta.url),new URL('./meshopt.wasm',import.meta.url)]
export function cookFingerprint(files=CORES()){
  return fingerprint??=(async()=>{
    const parts=[String(COOK_VERSION)]
    for(const file of files){
      try{
        const response=await fetch(file)
        if(!response.ok)throw Error(response.status)
        parts.push(hex(await subtle.digest('SHA-1',await response.arrayBuffer())))
      }catch{parts.push('?'+file)}
    }
    return parts.join(':')
  })()
}

// An array's digest. Asking for one copies the bytes to the crypto thread
// before the call returns, so an array over HASH_CHUNK is hashed a chunk at
// a time and the chunks' digests hashed together: `gate(bytes)`, when given,
// is awaited before every copy (pacer, below).
export const HASH_CHUNK=4*2**20
async function arrayDigest(view,gate){
  if(view.byteLength<=HASH_CHUNK){
    if(gate)await gate(view.byteLength)
    return subtle.digest('SHA-1',view)
  }
  const bytes=new Uint8Array(view.buffer,view.byteOffset,view.byteLength),parts=[]
  for(let at=0;at<bytes.length;at+=HASH_CHUNK){
    const chunk=bytes.subarray(at,Math.min(bytes.length,at+HASH_CHUNK))
    if(gate)await gate(chunk.length)
    parts.push(subtle.digest('SHA-1',chunk))
  }
  const all=new Uint8Array(parts.length*20)
  ;(await Promise.all(parts)).forEach((d,i)=>all.set(new Uint8Array(d),i*20))
  return subtle.digest('SHA-1',all)
}

// The key of one mesh: every typed array it carries (by name, with its
// type), its other values, the options that change the result, the version.
export async function meshKey(mesh,options={},version=COOK_VERSION,gate){
  const names=Object.keys(mesh).sort(),plain={},parts=[]
  for(const name of names){
    const value=mesh[name]
    if(ArrayBuffer.isView(value))parts.push(arrayDigest(value,gate).then(d=>name+'/'+value.constructor.name+'/'+value.length+'/'+hex(d)))
    else if(value!==undefined&&value!==null)plain[name]=value
  }
  const text=JSON.stringify([version,plain,options,await Promise.all(parts)])
  return hex(await subtle.digest('SHA-1',new TextEncoder().encode(text)))
}

export function memoryStore(){
  const kept=new Map()
  return {get:key=>kept.get(key),set:(key,value)=>{kept.set(key,structuredClone(value))},get size(){return kept.size}}
}

const bytesOf=value=>{
  let n=0
  const walk=v=>{
    if(ArrayBuffer.isView(v))n+=v.byteLength
    else if(Array.isArray(v))v.forEach(walk)
    else if(v&&typeof v==='object')Object.values(v).forEach(walk)
  }
  walk(value)
  return n
}

// IndexedDB: the cooked data under its key, and beside it when it was
// last used and how large it is, so the oldest can go when the store
// passes `limit` bytes (trim runs once when the store opens, and on demand).
export async function browserStore(name='cooked-meshes',{limit=2*2**30}={}){
  const request=indexedDB.open(name,1)
  request.onupgradeneeded=()=>{request.result.createObjectStore('data');request.result.createObjectStore('used')}
  const db=await new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)})
  const done=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})
  const store={
    async get(key){
      const value=await done(db.transaction('data').objectStore('data').get(key))
      if(value)db.transaction('used','readwrite').objectStore('used').put({at:Date.now(),bytes:bytesOf(value)},key)
      return value
    },
    async set(key,value){
      const t=db.transaction(['data','used'],'readwrite')
      t.objectStore('data').put(value,key)
      await done(t.objectStore('used').put({at:Date.now(),bytes:bytesOf(value)},key))
    },
    async trim(most=limit){
      const used=db.transaction('used').objectStore('used')
      const [keys,values]=await Promise.all([done(used.getAllKeys()),done(used.getAll())])
      const order=keys.map((key,i)=>({key,...values[i]})).sort((a,b)=>b.at-a.at)
      let total=0,removed=0
      const t=db.transaction(['data','used'],'readwrite')
      for(const entry of order){
        total+=entry.bytes
        if(total<=most)continue
        t.objectStore('data').delete(entry.key);t.objectStore('used').delete(entry.key);removed++
      }
      await new Promise((resolve,reject)=>{t.oncomplete=resolve;t.onerror=()=>reject(t.error)})
      return {entries:order.length-removed,removed,bytes:Math.min(total,most)}
    },
    async clear(){
      const t=db.transaction(['data','used'],'readwrite')
      t.objectStore('data').clear();t.objectStore('used').clear()
      await new Promise((resolve,reject)=>{t.oncomplete=resolve;t.onerror=()=>reject(t.error)})
    }
  }
  await store.trim()
  return store
}

// One turn of the event loop (as in cook.js).
const turn=()=>new Promise(resolve=>{
  const c=new MessageChannel()
  c.port1.onmessage=()=>{c.port1.close();resolve()}
  c.port2.postMessage(0)
})

// start(item, index) for every item, a group at a time, with a turn of the
// event loop between groups: a group is closed once its items weigh
// `bytes` together or starting them has held the turn `slice` ms. Hashing
// copies a mesh to the crypto thread when it is asked for, and a read or a
// write of the store clones the cooked data on this thread, so a large scene
// asked for in one turn holds the page for a third of a second each.
// slice 0: everything at once.
export const PACE_BYTES=4*2**20
export async function paced(items,start,{slice=0,bytes=PACE_BYTES,weigh=()=>0,now=()=>performance.now(),wait=turn}={}){
  if(!(slice>0))return Promise.all(items.map((item,i)=>start(item,i)))
  const out=new Array(items.length)
  for(let i=0;i<items.length;){
    const group=[],began=now()
    let sum=0
    do{
      const k=i++
      sum+=weigh(items[k],k)
      group.push(Promise.resolve(start(items[k],k)).then(value=>{out[k]=value}))
    }while(i<items.length&&sum<bytes&&now()-began<slice)
    await Promise.all(group)
    if(i<items.length)await wait()
  }
  return out
}

// A gate for work that holds the turn when it is started: `await gate(bytes)`
// before each piece, from any number of callers at once; they pass one at a
// time, and the page gets a turn once `bytes` have gone through or `slice`
// ms have passed since the last one. Both grow with the time that turn
// took, as in cook.js breather: the work is never held to less than half.
export function pacer({slice=0,bytes=PACE_BYTES,now=()=>performance.now(),wait=turn}={}){
  if(!(slice>0))return undefined
  let chain=Promise.resolve(),sum=0,began=now(),scale=1
  const step=async n=>{
    if(sum>0&&(sum+n>bytes*scale||now()-began>=slice*scale)){
      const left=now()
      await wait()
      sum=0;began=now();scale=Math.max(1,(began-left)/slice)
    }
    sum+=n
  }
  return n=>chain=chain.then(()=>step(n))
}

// At most `bytes` of weight under way at once: `await flight.run(weight,
// work)`. For reads, whose cost on this thread comes when each result
// arrives (its own task, so a frame can come between two of them): the
// window keeps them from all arriving together without waiting for each
// group as `paced` does. A piece heavier than the window runs alone.
export function inFlight(bytes){
  let held=0
  const waiting=[]
  const next=()=>{while(waiting.length&&(held===0||held+waiting[0].n<=bytes)){const w=waiting.shift();held+=w.n;w.go()}}
  return {
    async run(n,work){
      await new Promise(go=>{waiting.push({n,go});next()})
      try{return await work()}finally{held-=n;next()}
    },
    get held(){return held}
  }
}

// A cooked mesh over PART_BYTES is kept as a head and parts of its pages
// (`key:0`, `key:1`, ...), so that no single read or write clones more.
export const PART_BYTES=4*2**20
export function cookedParts(value,most=PART_BYTES){
  if(!Array.isArray(value?.pages)||bytesOf(value.pages)<=most)return null
  const parts=[[]]
  let sum=0
  for(const page of value.pages){
    const n=bytesOf(page)
    if(sum>0&&sum+n>most){parts.push([]);sum=0}
    parts.at(-1).push(page);sum+=n
  }
  return {head:{...value,pages:null,parts:parts.length},parts}
}

// cook(meshes, options) with the store in front. `keyed` names the options
// that change what a mesh cooks to (threads and spawn do not).
// `slice` (ms, 0 = off) paces the hashing, the reads and the writes for a
// host that is drawing meanwhile (paced, above); the times in `stats` then
// include the turns given away.
export function cachedCook(cook,store,{version=cookFingerprint(),keyed=({field,core})=>({field,core}),slice=0,bytes=PACE_BYTES,window=4*bytes,now=()=>performance.now()}={}){
  const flight=slice>0?inFlight(window):{run:(n,work)=>work()}
  const pace=weigh=>({slice,bytes,weigh,now})
  // The weight of a read is a guess before it is made: a cooked mesh is about
  // the size of its source, and a head with parts is small.
  const read=async(key,weight)=>{
    const head=await flight.run(weight,()=>store.get(key))
    if(!head?.parts)return head
    const parts=await Promise.all(Array.from({length:head.parts},(_,k)=>flight.run(PART_BYTES,()=>store.get(key+':'+k))))
    if(parts.some(p=>!p))return undefined
    const {parts:count,...rest}=head
    return {...rest,pages:parts.flat()}
  }
  const write=async(key,value)=>{
    const split=cookedParts(value)
    if(!split)return store.set(key,value)
    await paced(split.parts,(part,k)=>store.set(key+':'+k,part),pace(()=>PART_BYTES))
    return store.set(key,split.head)
  }
  const stats={hits:0,misses:0,hashMs:0,readMs:0}
  const cached=async(meshes,options={})=>{
    const v=await version,about=keyed(options)
    let t=performance.now()
    const gate=pacer({slice,bytes,now})
    const keys=await Promise.all(meshes.map(mesh=>meshKey(mesh,about,v,gate)))
    stats.hashMs+=performance.now()-t;t=performance.now()
    const out=await Promise.all(keys.map(async(key,i)=>{
      try{return await read(key,Math.min(bytesOf(meshes[i]),PART_BYTES))}catch{return undefined}
    }))
    stats.readMs+=performance.now()-t
    const missing=[]
    out.forEach((value,i)=>{
      if(value)out[i]={...value,ms:0,...(value.fieldMs===undefined?{}:{fieldMs:0}),cached:true}
      else missing.push(i)
    })
    stats.hits+=meshes.length-missing.length;stats.misses+=missing.length
    if(missing.length){
      // Progress counts the meshes the store already had as done.
      const tris=i=>meshes[i].indices.length/3,all=meshes.reduce((s,m,i)=>s+tris(i),0),had=all-missing.reduce((s,i)=>s+tris(i),0)
      const progress=options.progress&&(p=>options.progress({done:p.done+meshes.length-missing.length,total:meshes.length,triangles:p.triangles+had,of:all}))
      const fresh=await cook(missing.map(i=>meshes[i]),progress?{...options,progress}:options)
      // Written after the caller has its meshes; a failed write only costs the next visit a cook.
      missing.forEach((i,j)=>{out[i]=fresh[j]})
      if(!store.set)return out
      const before=cached.settled
      cached.settled=Promise.resolve().then(()=>paced(missing,(i,j)=>Promise.resolve().then(()=>write(keys[i],fresh[j])).catch(()=>{}),pace((i,j)=>bytesOf(fresh[j])))).then(()=>before)
    }
    else options.progress?.({done:meshes.length,total:meshes.length,triangles:meshes.reduce((s,m)=>s+m.indices.length/3,0),of:meshes.reduce((s,m)=>s+m.indices.length/3,0)})
    return out
  }
  cached.stats=stats
  cached.settled=Promise.resolve()
  return cached
}
