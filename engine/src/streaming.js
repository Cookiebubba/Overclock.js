import {movingObject} from './scene/motion.js'
import {reserveTexture} from './render/three-adapter.js'
import {tierBatches,drawBatches} from './tier-batches.js'
import * as T from "../node_modules/three/build/three.webgpu.js"
import {coverageMask} from './render/coverage-mask.js'
import {clone} from "../node_modules/three/examples/jsm/utils/SkeletonUtils.js"

export const streamDefaults={ms:2.3,bytes:8388608,concurrency:5,swaps:5,compiles:1,fadeSeconds:.23}

export function validateBudgets(s){
  if(!Number.isFinite(s.moduleBudgetMs)||s.moduleBudgetMs<=0)throw RangeError('Invalid runtime module budget')
  for(const key of ['bytes','concurrency','compiles','swaps']){
    if(!Number.isSafeInteger(s.streaming[key])||s.streaming[key]<1)throw RangeError('Invalid streaming budget '+key)
  }
  const {ms,fadeSeconds}=s.streaming
  if(!Number.isFinite(ms)||ms<=0||!Number.isFinite(fadeSeconds)||fadeSeconds<0)throw RangeError('Invalid streaming duration')
  if(!Number.isFinite(s.scale)||s.scale<=0||s.scale>2)throw RangeError('Invalid render scale')
  for(const [key,max] of [['atlas',2048],['shadowSize',8192]]){
    if(!Number.isInteger(s[key])||s[key]<64||s[key]>max)throw RangeError('Invalid '+key)
  }
  return s
}

// Share the image promise only. Texture transforms, sampler state and colour
// space are assigned by each glTF parser after the image promise resolves.
export function sharedImages(loader,stats){
  const requests=new Map()
  loader.register(parser=>{
    const original=parser.loadImageSource.bind(parser)
    parser.loadImageSource=(index,source)=>{
      const uri=parser.json.images[index].uri
      if(!uri||/^(blob|data):/i.test(uri))return original(index,source)
      const url=new URL(uri,new URL(parser.options.path,globalThis.document?.baseURI))
      url.hash=''
      const key=url.href
      if(requests.has(key)){
        stats.reusedImages++
        return requests.get(key).then(texture=>texture.clone())
      }
      const job=original(index,source)
      requests.set(key,job)
      return job
    }
    return {name:'engine-shared-images'}
  })
}

export function texturePool(stats){
  const textures=new Map()
  return source=>{
    for(const [name,t] of Object.entries(source)){
      if(!t?.isTexture||t.isRenderTargetTexture||t.isVideoTexture)continue
      if(t.matrixAutoUpdate)t.updateMatrix()
      const key=[t.source.uuid,t.colorSpace,t.channel,t.format,t.type,t.wrapS,t.wrapT,t.minFilter,t.magFilter,
        t.generateMipmaps,t.flipY,t.premultiplyAlpha,t.anisotropy,...t.matrix.elements].join('/')
      const shared=textures.get(key)
      if(shared){source[name]=shared;stats.reusedTextures++}
      else textures.set(key,t)
    }
  }
}

export function chooseLOD(lods,distance,current=-1){
  let i=current<0?0:Math.min(current,lods.length-1)
  const edge=j=>lods[j].maxDistance??Infinity
  const band=j=>current<0?0:Math.min(7,.06*edge(j))
  while(i>0&&distance<edge(i-1)-band(i-1))i--
  while(i<lods.length-1&&distance>=edge(i)+band(i))i++
  return i
}

// Opposite signs choose complementary sides of one screen-space mask.
// Different levels remain independent of Three's transparent object sort.
function dissolve(){
  const keep=coverageMask()
  const done=new WeakSet()
  return m=>{
    if(!m.isNodeMaterial||done.has(m))return
    m.maskNode=m.maskNode?m.maskNode.and(keep):keep
    done.add(m)
  }
}
export function streamingStats(){
  return {total:0,ready:0,queued:0,inFlight:0,failed:0,reusedImages:0,reusedTextures:0,done:true,
    uploadBytes:0,uploadedBytes:0,swaps:0,compiled:0,cpuMs:0,worstCpuMs:0,worstFrameMs:0,
    frames:0,oversize:0,fullMs:null,pipelineWaits:0,pipelineFallbacks:0,pipelineRepairs:0,skippedDraws:0}
}
// Compile a representative of each pipeline layout. Numeric material
// parameters and texture identities live in bind groups, outside the key.
function variant(o){
  const layout=Object.entries(o.geometry.attributes).map(([k,a])=>[k,a.itemSize,a.normalized,a.array.constructor.name])
  return JSON.stringify([layout,!!o.isSkinnedMesh,o.isInstancedMesh?(o.userData.sharedTierLayout?o.instanceMatrix.count:o.count):0,!!o.morphTargetInfluences,
    [o.material].flat().map(m=>[m.type,m.userData.aperture,m.userData.backlight,!!m.userData.leafCoverage,!!m.userData.triplanar,!!m.userData.alpine,!!m.userData.roadRain,!!m.userData.riverSurface,m.side,m.alphaTest>0,m.transparent,m.vertexColors,m.flatShading,m.userData.engine,
      Object.keys(m).filter(k=>m[k]?.isTexture).map(k=>[k,m[k].channel])])])
}

// Three's ordinary upload is synchronous for a whole image. Reserve the
// storage first, then copy disjoint rows. No material may use this texture
// until the final mip generation has been submitted.
export function *imageUploads(r,t,limit){
  const b=r.backend
  const w=t.image?.width??1,h=t.image?.height??1
  const bytes=t.mipmaps?.[0]?.data?.byteLength??w*h*4
  if(!b.isWebGPUBackend||bytes<=limit||t.flipY||t.isCompressedTexture||
    !globalThis.ImageBitmap||!(t.image instanceof ImageBitmap)){
    yield {bytes,run:()=>r.initTexture(t)}
    return
  }
  let destination
  const height=Math.max(1,Math.floor(limit/(4*w)))
  for(let y=0;y<h;y+=height){
    const rows=Math.min(height,h-y)
    yield {bytes:w*4*rows,run(){
      if(!destination)destination=reserveTexture(r,t)
      b.device.queue.copyExternalImageToTexture({source:t.image,origin:[0,y]},
        {texture:destination,origin:[0,y,0],premultipliedAlpha:t.premultiplyAlpha},[w,rows,1])
      if(y+rows===h&&t.generateMipmaps)b.generateMipmaps(t)
    }}
  }
}

export function streamer(renderer,fetchOnce,stats,settings,own,immutable=false){
  const batches=[],placements=[],jobs=[],waiting=[],loaded=[],active=new Set()
  let preparing,notify,root
  const apply=dissolve()
  const prepared=new WeakSet(),compiled=new Map()
  const forward=new T.Vector3(),ray=new T.Vector3()
  let dead=false,last=0,epoch=0,panes
  own({dispose:()=>{dead=true}})
  function bind(p,i,source,initial=false){
    const group=clone(source)
    group.visible=false
    p.mount.add(group)
    group.updateWorldMatrix(true,true)
    const leaves=[]
    group.traverse(o=>{
      if(!o.isMesh)return
      p.onMesh?.(o)
      o.userData.streamLOD=true
      leaves.push(o)
      if(p.lods.length>1)for(const m of [o.material].flat())apply(m)
    })
    // A later tier must follow the same parent and motion policy as
    // the coarse model. Never bake its initial world transform.
    if(!leaves.some(movingObject)){
      group.traverse(o=>{o.matrixAutoUpdate=false;o.matrixWorldAutoUpdate=false})
      // Frozen imported tiers already have world matrices. Avoid visiting
      // all inactive children again for every light and camera. Leave maps
      // with runtime code alone, since a module can animate a hidden node.
      if(immutable){
        const update=group.updateMatrixWorld
        group.updateMatrixWorld=function(force){
          if(!settings.tierInstances||this.visible||this.matrixWorldAutoUpdate)update.call(this,force)
        }
      }
    }
    const copies=tierBatches(group,leaves,own,settings.sharedTierLayout)
    for(const batch of copies){
      batches.push(batch)
      leaves.push(batch.mesh)
    }
    if(!initial)panes?.add(group)
    return p.tiers[i]={group,leaves}
  }
  function register(parent,piece,levels,onMesh,matchShadow=false,mount=parent){
    const lods=piece.lods
    const p={parent,mount,lods,onMesh,matchShadow,tiers:Array(lods.length),moving:movingObject(parent),
      pos:parent.getWorldPosition(new T.Vector3()),
      radius:Math.max(1,...(piece.size??[3]))*.5,current:-1,wanted:-1,transition:null,score:0}
    placements.push(p)
    for(let i=0;i<lods.length;i++){
      if(levels[i])bind(p,i,levels[i],true)
      else jobs.push({p,i,url:lods[i].url})
    }
  }
  function finish(mapRoot){
    root=mapRoot
    stats.total=jobs.length
    stats.queued=jobs.length
    stats.done=jobs.length===0
    waiting.push(...jobs)
  }
  function fail(job,error){
    if(job.error||dead)return
    job.error=String(error)||'Unknown error'
    stats.failed++
    stats.lastError=job.url+': '+(error?.message??String(error))
    notify?.({type:'failed',root:job.p.parent,lod:job.i,error:stats.lastError})
  }
  function request(job){
    active.add(job)
    stats.inFlight++
    fetchOnce(job.url).then(source=>{
      if(dead)return
      const tier=bind(job.p,job.i,source)
      job.tier=tier
      job.actions=prepare(tier)
      loaded.push(job)
    }).catch(e=>fail(job,e)).finally(()=>{active.delete(job);stats.inFlight--})
  }
  function *prepare({leaves}){
    for(const o of leaves){
      const g=o.geometry
      for(const a of [g.index,...Object.values(g.attributes)]){
        if(!a||prepared.has(a)||renderer.backend.has(a))continue
        prepared.add(a)
        yield {bytes:a.array.byteLength,run:()=>renderer._attributes.update(a,a===g.index?2:1)}
      }
      const textures=[...(o.paneTextures??[])]
      for(const m of [o.material].flat())textures.push(...Object.values(m),...(m.kitTextures??[]))
      for(const v of textures){
        if(!v?.isTexture||prepared.has(v)||renderer.backend.get(v).texture)continue
        prepared.add(v)
        // Should a part of it fail, the next that shares it begins anew: it must not
        // take what is half there for the whole.
        const undo=()=>{prepared.delete(v);v.dispose()}
        for(const part of imageUploads(renderer,v,settings.streaming.bytes))yield {...part,undo}
      }
    }
    for(const o of leaves){
      const key=variant(o)
      if(!compiled.has(key))yield {bytes:0,mesh:o,key}
      else if(compiled.get(key))yield {bytes:0,dependency:compiled.get(key)}
    }
  }
  function priority({p,i}){
    const gap=p.wanted-i
    return p.score*(gap===0?3:gap<0?2:.18)
  }
  let shadowChanged=false
  function frame(camera,eye,dt,compile){
    shadowChanged=false
    if(dead||!placements.length)return false
    stats.cpuMs=0
    const s=settings.streaming
    const now=performance.now(),running=!stats.done
    if(running&&last&&stats.frames>=3)stats.worstFrameMs=Math.max(stats.worstFrameMs,now-last)
    last=now
    stats.uploadBytes=stats.swaps=stats.compiled=0
    camera?.getWorldDirection(forward)
    let changed=false
    for(const p of placements){
      if(p.moving)p.parent.getWorldPosition(p.pos)
      const d=ray.subVectors(p.pos,eye).length()
      const i=p.wanted=chooseLOD(p.lods,d,settings.lodDither?p.wanted:-1)
      const inRange=d<(p.lods.at(-1).maxDistance??Infinity)
      p.score=(.12+Math.max(0,ray.dot(forward)/(d||1)))*p.radius/(d+1)
      let next=i
      while(next<p.tiers.length-1&&!p.tiers[next]?.ready)next++
      if(!p.tiers[next]?.ready)continue
      if(p.current<0){
        if(p.matchShadow&&next!==p.lods.length-1)shadowChanged=true
        p.current=next
        p.tiers[next].group.visible=inRange
      }
      if(!p.transition&&p.current!==next&&stats.swaps<s.swaps){
        const prev=p.tiers[p.current]
        const to=p.tiers[next]
        notify?.({type:'change',root:p.parent,lod:next,previous:p.current,group:to.group})
        if(p.matchShadow)shadowChanged=true
        p.current=next
        stats.swaps++
        changed=true
        if(settings.lodDither&&s.fadeSeconds>0&&inRange&&prev.group.visible){
          p.transition={prev,to,t:0}
        }else prev.group.visible=false
      }
      p.tiers[p.current].group.visible=inRange
      const tr=p.transition
      if(tr){
        tr.t=dt===0?1:Math.min(1,tr.t+dt/Math.max(.001,s.fadeSeconds))
        for(const o of tr.prev.leaves)o.userData.coverage=-Math.max(.00001,tr.t)
        for(const o of tr.to.leaves)o.userData.coverage=tr.t
        if(tr.t>=1){
          for(const o of tr.prev.leaves)o.userData.coverage=1
          tr.prev.group.visible=false
          p.transition=null
          changed=true
        }
      }
    }
    if(!running||!compile||stats.frames++<2)return changed
    const started=performance.now()
    if(waiting.length&&active.size<s.concurrency&&loaded.length<s.concurrency*2){
      waiting.sort((a,b)=>priority(a)-priority(b))
      while(waiting.length&&active.size<s.concurrency)request(waiting.pop())
    }
    loaded.sort((a,b)=>priority(a)-priority(b))
    while((preparing||loaded.length)&&performance.now()-started<s.ms){
      const job=preparing??=loaded.pop()
      let action
      try{action=job.next??=job.actions.next()}
      catch(error){fail(job,error);preparing=null;continue}
      if(action.done){
        preparing=null
        Promise.all(job.compiles??[]).then(()=>{
          if(dead)return
          job.tier.ready=true;stats.ready++
          notify?.({type:'ready',root:job.p.parent,lod:job.i,group:job.tier.group})
        }).catch(e=>fail(job,e))
        continue
      }
      const {bytes,mesh,run,key,dependency}=action.value
      if(stats.uploadBytes+bytes>s.bytes&&stats.uploadBytes>0)break
      if(mesh&&stats.compiled>=s.compiles)break
      if(bytes>s.bytes)stats.oversize++
      stats.uploadBytes+=bytes
      stats.uploadedBytes+=bytes
      try{
        if(dependency){(job.compiles??=[]).push(dependency)}else if(mesh){
          stats.compiled++
          const result=compile(mesh)
          compiled.set(key,result)
          if(result){
            // The next action may be deferred by several frames. Observe a
            // rejection immediately, and still reject the whole tier below.
            result.catch(()=>{})
            ;(job.compiles??=[]).push(result)
          }
        }else run()
      }catch(error){
        action.value.undo?.()
        const name=mesh?.name||mesh?.material?.name||job.p.parent.name
        fail(job,Error(name+' / '+(error?.message??String(error))))
        preparing=null
      }
      job.next=null
    }
    stats.queued=stats.total-stats.ready-stats.inFlight-stats.failed
    stats.cpuMs=performance.now()-started
    stats.worstCpuMs=Math.max(stats.worstCpuMs,stats.cpuMs)
    if(stats.ready+stats.failed===stats.total&&!placements.some(p=>p.transition||p.current!==p.wanted&&p.tiers[p.wanted]?.ready)){
      stats.done=true
      stats.fullMs=performance.now()-epoch
    }
    return changed
  }
  // Static captures use the same silhouette as the first frame. Changing
  // the camera must never flush the full sun map or leave a dither pattern
  // in that persistent map. The local cascade still tracks the live LOD.
  function coarse(draw){
    const restore=[]
    for(const p of placements){
      if(p.lods.length<2)continue
      // The simplified silhouette of a kilometre-scale ridge can move
      // by metres in depth. Use the incoming surface at full coverage,
      // including during the dissolve. Ordinary props keep coarse shadows.
      const last=p.matchShadow&&p.current>=0?p.tiers[p.current]:p.tiers.at(-1)
      for(const tier of p.tiers){
        if(!tier)continue
        if(tier.group.visible!==(tier===last)){
          restore.push([tier.group,'visible',tier.group.visible])
          tier.group.visible=tier===last
        }
      }
      if(p.transition)for(const o of last.leaves){
        restore.push([o.userData,'coverage',o.userData.coverage])
        o.userData.coverage=1
      }
    }
    // The far sun, bed and cube all persist across frames. Hide movers
    // after selecting tiers so even a newly revealed child cannot leak in.
    function hide(o){
      if(!o.visible)return
      if(movingObject(o)){
        restore.push([o,'visible',true])
        o.visible=false
      }else for(const child of o.children)hide(child)
    }
    try{
      if(root)hide(root)
      else for(const p of placements)hide(p.parent)
      return draw()
    }finally{
      for(const [target,k,v] of restore.reverse())target[k]=v
    }
  }
  function draw(callback){
    if(settings.tierInstances&&batches.length)return drawBatches(batches,stats,callback)
    stats.instancedGroups=stats.instancedParts=0
    return callback()
  }
  return {register,finish,frame,stats,coarse,draw,get shadowChanged(){return shadowChanged},listen(fn){notify=fn},start(t,p){
    epoch=t;panes=p
    for(const item of placements)for(const tier of item.tiers)if(tier)tier.ready=true
  }}
}
