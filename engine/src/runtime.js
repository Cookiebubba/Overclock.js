import {matchFiles} from './match.js'
import * as THREE from "../node_modules/three/build/three.webgpu.js"

// Retain the response URL without modifying map JSON or changing its bake key.
const addresses=new WeakMap()
export function documentURL(data,url){addresses.set(data,url)}
export function runtimeURL(spec,data,map,location=globalThis.location){
  const here=new URL(location.href)
  const origin=new URL(addresses.get(map)??map.baseURL??here,here)
  const source=new URL(addresses.get(data)??here,here)
  const base=new URL(data.baseURL??'.',source)
  if(typeof spec!=='string'||!spec.trim())throw TypeError('Expected runtime.module')
  const url=new URL(spec,base)
  for(const u of [here,origin,source,base,url]){
    if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.origin!==here.origin)
      throw Error('Only same-origin map runtime modules are supported')
  }
  if(!/\.m?js$/i.test(url.pathname))throw Error('Expected a .js or .mjs module')
  url.hash=''
  return url.href
}

// Check redirect policy on the actual bytes we import. Modules are trusted
// application code. Pass the original URL and Three via context to keep the
// entry file self-contained even when served from a versioned directory.
export async function loadRuntime(url,signal){
  const response=await fetch(url,{mode:'same-origin',redirect:'error',signal})
  if(!response.ok)throw Error('Runtime HTTP '+response.status)
  if(!/^(text|application)\/(java|ecma)script(\s*;|$)/i.test(response.headers.get('Content-Type')||''))
    throw Error('Expected JavaScript MIME type')
  const bytes=await response.arrayBuffer()
  signal.throwIfAborted()
  const blob=URL.createObjectURL(new Blob([bytes],{type:'text/javascript'}))
  let cancel
  const cancelled=new Promise((_,reject)=>{
    cancel=()=>reject(signal.reason)
    signal.addEventListener('abort',cancel,{once:true})
  })
  try{return await Promise.race([import(/* @vite-ignore */ blob),cancelled])}
  finally{
    signal.removeEventListener('abort',cancel)
    URL.revokeObjectURL(blob)
  }
}

function sync(result){
  if(typeof result?.then==='function'){
    Promise.resolve(result).catch(()=>{})
    throw TypeError('Runtime callbacks must be synchronous')
  }
  return result
}

export function runtimes({map,manifest,root,sources,stream,settings,engine,
  load=loadRuntime,location=globalThis.location,now=()=>performance.now(),log=console.error}){
  const tasks=[],global=[],local=new Map(),imports=new Map()
  const info={total:0,pending:0,mounted:0,failed:0,updated:0,culled:0,deferred:0,
    droppedEvents:0,cpuMs:0,worstCpuMs:0,overruns:0}
  const clip=new THREE.Matrix4(),frustum=new THREE.Frustum()
  const abort=new AbortController()
  let enabled=false,dead=false,elapsed=0,cursor=0,ready=Promise.resolve()
  function fault(task,stage,error){
    if(!task.failed)info.failed++
    task.failed=true
    info.lastError=[task.label,stage,error?.message??String(error)].join(' / ')
    log('[map runtime]',info.lastError)
    release(task)
  }
  function release(t){
    const instance=t.instance
    t.instance=null
    t.awake=false
    t.events.length=0
    if(!instance)return
    info.mounted--
    try{sync(instance.dispose?.(t.ctx))}
    catch(error){fault(t,'dispose',error)}
  }
  function add(data,items,owner,placement,piece){
    if(items==null)return
    for(const item of Array.isArray(items)?items:[items]){
      const spec=typeof item==='string'?{module:item}:item
      const t={events:[],label:(placement?.id??'map')+' '+String(spec?.module)}
      tasks.push(t)
      try{
        const url=runtimeURL(spec?.module,data,map,location)
        const distance=spec.distance??Infinity,radius=spec.radius??Math.max(...(piece?.size??[1]))
        if(!(distance>0&&typeof distance==='number')||!(Number.isFinite(radius)&&radius>0))throw RangeError('Invalid runtime distance or radius')
        if(spec.center&&(!Array.isArray(spec.center)||spec.center.length!==3||!spec.center.every(Number.isFinite)))throw TypeError('Invalid runtime center')
        const sphere=new THREE.Sphere(new THREE.Vector3(),radius)
        if(spec.center)sphere.center.fromArray(spec.center)
        t.ctx={root:owner,engine,THREE,url,options:spec.options??{},placement,piece,settings,
          events:t.events,elapsed:0,dt:0,skipped:0,signal:abort.signal}
        Object.assign(t,{distance,sphere,fixed:!!spec.center,visible:!!spec.visible})
        if(!placement)global.push(t)
        else{
          if(!local.has(owner))local.set(owner,[])
          local.get(owner).push(t)
        }
      }catch(error){fault(t,'declare',error)}
    }
  }
  add(map,map.runtime,root)
  add(manifest,manifest.runtime,root)
  for(const {root:group,piece,placement} of sources){
    if(!placement)continue
    add(manifest,piece.runtime,group,placement,piece)
    add(map,placement.runtime,group,placement,piece)
  }
  if(!tasks.length)return
  info.total=tasks.length
  function record(t,e){
    if(t.failed)return
    if(t.events.length===256){t.events.shift();info.droppedEvents++;t.ctx.skipped++}
    t.events.push(e)
  }
  stream.listen(event=>{
    if(!enabled||dead)return
    Object.freeze(event)
    for(const t of global)record(t,event)
    const list=local.get(event.root)
    if(list)for(const t of list)record(t,event)
  })
  function enable(){
    if(dead||enabled===!!settings.mapModules)return
    enabled=!!settings.mapModules
    if(!enabled){
      for(const t of tasks)release(t)
      return
    }
    ready=Promise.all(tasks.map(async t=>{
      if(t.failed||t.factory)return
      if(t.importing)return t.importing
      t.importing=importTask(t)
      return t.importing
    }))
    async function importTask(t){
      const {url}=t.ctx
      info.pending++
      try{
        if(!imports.has(url)){
          const signal=AbortSignal.any([abort.signal,AbortSignal.timeout(15000)])
          const job=load(matchFiles(manifest)?.resolve(url)??url,signal)
          imports.set(url,job)
        }
        const mod=await imports.get(url)
        if(typeof mod.default!=='function')throw TypeError('Expected a default factory')
        t.factory=mod.default
      }catch(error){if(!dead&&!t.failed)fault(t,'import',error)}
      finally{info.pending--}
    }
  }
  function frame(camera,eye,dt){
    elapsed+=dt
    info.culled=info.deferred=info.updated=info.cpuMs=0
    enable()
    if(dead||!enabled)return
    const start=now()
    let clipped=false,snapshot
    for(let n=0;n<tasks.length;n++){
      if(n&&now()-start>=settings.moduleBudgetMs){info.deferred=tasks.length-n;break}
      const t=tasks[cursor]
      cursor=(cursor+1)%tasks.length
      if(t.failed||!t.factory)continue
      const c=t.ctx
      try{
        c.camera=camera;c.dt=dt;c.elapsed=elapsed
        c.quality=settings.preset;c.weather=settings.weather
        c.streaming=snapshot??=Object.freeze({...stream.stats})
        if(!t.fixed)c.root.getWorldPosition(t.sphere.center)
        let active=c.root.visible&&t.sphere.center.distanceToSquared(eye)<=t.distance*t.distance
        if(active&&t.visible){
          if(!clipped){
            camera.updateWorldMatrix(true,false)
            frustum.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse),camera.coordinateSystem)
            clipped=true
          }
          active=frustum.intersectsSphere(t.sphere)
        }
        if(!active){
          if(t.awake)sync(t.instance.suspend?.(c))
          t.awake=false
          info.culled++
          continue
        }
        if(!t.instance){
          const instance=sync(t.factory(c))
          if(typeof instance?.update!=='function')throw TypeError('Expected a runtime with update(context)')
          t.instance=instance
          info.mounted++
        }
        t.awake=true
        sync(t.instance.update(c))
        t.events.length=0;c.skipped=0
        info.updated++
      }catch(error){fault(t,t.instance?'update':'mount',error)}
    }
    info.cpuMs=now()-start
    if(info.cpuMs>settings.moduleBudgetMs)info.overruns++
    info.worstCpuMs=Math.max(info.worstCpuMs,info.cpuMs)
  }
  enable()
  return {frame,info,ready(){enable();return ready},dispose(){
    if(dead)return
    dead=true
    abort.abort()
    stream.listen(null)
    for(const t of tasks)release(t)
    imports.clear()
  }}
}
