import {leanWgsl} from './lean-wgsl.js'

// The card gets every shader of a device with less arithmetic to do and the
// same meaning (lean-wgsl.js says why, and what may differ in a last bit).
//
// Whoever makes shaders and pipelines notices nothing. A large shader takes
// some tens of milliseconds to go through, so a worker does it, and only
// pipelines that are made in the background wait for that
// (createRenderPipelineAsync, createComputePipelineAsync). One that is wanted
// at once takes a short shader through on the spot and a long one as it is:
// `hurried` counts those, `late` has their names.
//
// What decides where a corner falls stays as it is: vertex stages, and the
// steps `skip` names by their label, such as those that choose between
// coarser and finer pieces of one surface, each piece by itself.
//
// Where a shader cannot be read, or the card will not have what came out, the
// pipeline is made from what was given: `failed` counts those.
const SHORT=16000,IDLE=20000
// Steps of which each decides for its own piece where a surface lies, and all of
// them have to agree to the last bit: their names begin so. (Three puts the kind
// of the stage in front of the names of its own.) A name that a user gives goes
// after it, so it decides nothing.
export const EXACT='exact '
export const staysExact=label=>/^(compute_)?(virtual|exact) /.test(label)
const copied=d=>{
  const c={...d}
  // Some callers use one description again and again.
  for(const k of ['vertex','fragment','compute','primitive','depthStencil','multisample'])if(c[k]&&typeof c[k]==='object')c[k]={...c[k]}
  return c
}

export function leanShaders(device,{skip=()=>false,short=SHORT,spawn=()=>new Worker(new URL('./lean-worker.js',import.meta.url),{type:'module',name:'lean shaders'}),warn=text=>console.warn(text)}={}){
  const stats={modules:0,taken:0,hurried:0,failed:0,ms:0,late:[]}
  // given: what each module was made from. ready: the one to take in its
  // place. asked: texts that are with the worker.
  const given=new WeakMap(),ready=new WeakMap(),asked=new Map(),open=new Map(),undo=[]
  let worker=null,ids=0,rest=null
  function noted(r){
    stats.ms+=r.ms
    if(r.error){stats.failed++;warn('A shader stays as it is: '+r.error)}
    return r
  }
  function now(code){
    const from=performance.now()
    let r
    try{const l=leanWgsl(code);r={code:l.code===code?null:l.code,dropped:l.dropped}}
    catch(e){r={code:null,dropped:0,error:String(e?.message??e)}}
    return noted({...r,ms:performance.now()-from})
  }
  function leave(){clearTimeout(rest);worker?.terminate();worker=null}
  function start(){
    try{worker=spawn()}catch{spawn=null;return}
    worker.onmessage=({data:{id,...r}})=>{
      const {code,resolve}=open.get(id)??{}
      if(!resolve)return
      open.delete(id);asked.delete(code)
      if(!open.size){clearTimeout(rest);rest=setTimeout(leave,IDLE);rest?.unref?.()}
      resolve(noted(r))
    }
    // It never came to life: go on without one.
    worker.onerror=e=>{
      e?.preventDefault?.();spawn=null;leave()
      for(const {code,resolve} of open.values()){asked.delete(code);resolve(now(code))}
      open.clear()
    }
  }
  function later(code){
    if(asked.has(code))return asked.get(code)
    if(!worker&&spawn)start()
    if(!worker)return now(code)
    clearTimeout(rest)
    const answer=new Promise(resolve=>{const id=ids++;open.set(id,{code,resolve});worker.postMessage({id,code})})
    asked.set(code,answer)
    return answer
  }
  // What to take in place of a module, once its text has been gone through.
  function settle(of,r){
    if(!ready.has(of)){
      let module=null
      if(r.code){
        device.pushErrorScope('validation')
        module=make({...given.get(of),code:r.code})
        device.popErrorScope().then(e=>{if(e)warn('A shader with less work is not valid: '+e.message)},()=>{})
      }
      ready.set(of,{module,dropped:r.dropped})
    }
    return ready.get(of)
  }
  const part=d=>d.compute?'compute':'fragment'
  // Bind groups follow what a shader uses, where nobody says otherwise: a
  // texture that is no longer read would be missing from them.
  const fits=(t,d)=>t.module&&!(t.dropped&&d.layout==='auto')?{...d,[part(d)]:{...d[part(d)],module:t.module}}:null
  function wrap(name,change){
    const was=device[name]
    if(!was)return null
    const own=Object.hasOwn(device,name),call=was.bind(device),put=change(call)
    device[name]=put
    undo.push(()=>{if(device[name]===put){if(own)device[name]=was;else delete device[name]}})
    return call
  }
  const make=wrap('createShaderModule',call=>d=>{
    const m=call(d),code=d?.code
    if(typeof code!=='string'||!/@(fragment|compute)\b/.test(code)||skip(d.label??'',code))return m
    given.set(m,{...d});stats.modules++
    return m
  })
  for(const name of ['createRenderPipelineAsync','createComputePipelineAsync'])wrap(name,call=>d=>{
    const of=d[part(d)]?.module
    if(!given.has(of))return call(d)
    const mine=copied(d)
    return (async()=>{
      const less=fits(ready.get(of)??settle(of,await later(given.get(of).code)),mine)
      if(!less)return call(mine)
      try{const p=await call(less);stats.taken++;return p}
      catch(e){
        // What was given may be wrong itself: then that is what to hear of.
        const p=await call(mine)
        stats.failed++;warn(`The card will not have a shader with less work (${mine.label??''}): ${e?.message??e}`)
        return p
      }
    })()
  })
  for(const name of ['createRenderPipeline','createComputePipeline'])wrap(name,call=>d=>{
    const of=d[part(d)]?.module
    if(!given.has(of))return call(d)
    const {code}=given.get(of)
    if(!ready.has(of)&&code.length>short){stats.hurried++;if(stats.late.length<32)stats.late.push(d.label??'');return call(d)}
    const less=fits(ready.get(of)??settle(of,now(code)),d)
    if(!less)return call(d)
    stats.taken++
    return call(less)
  })
  // The text a pipeline ends up with for a module, or null where that is the one
  // it was given. auto: its layout follows from the shader. (For a file of
  // shaders, shader-library.js. It takes its time.)
  function text(of,auto=false){
    if(!given.has(of))return null
    const r=now(given.get(of).code)
    return r.code&&!(auto&&r.dropped)?r.code:null
  }
  return {stats,text,dispose(){for(const f of undo.splice(0).reverse())f();leave()}}
}
