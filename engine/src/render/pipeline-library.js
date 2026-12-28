import {digestHex} from '../chunk.js'

// Only plain WebGPU descriptor dictionaries enter the library. Labels and
// runtime handle identities must never influence a match.
function plain({label,...rest}){return rest}
const key=state=>JSON.stringify(state,(_,v)=>{
  if(typeof v==='number'&&!Number.isFinite(v))throw Error('Non-finite pipeline state')
  return v
})

export function pipelineLibrary(device,source){
  const groups=new WeakMap(),layouts=new WeakMap(),modules=new WeakMap()
  const shaderIds=new Map(),shaders=[],records=new Map(),compiled=new Map()
  let hits=0,misses=0,failed=0,untracked=0
  function intern(code){
    if(!shaderIds.has(code)){shaderIds.set(code,shaders.length);shaders.push(code)}
    return shaderIds.get(code)
  }
  function watch(){
    const restore=[]
    function hook(method,map,describe){
      const original=device[method],own=Object.hasOwn(device,method)
      device[method]=function(descriptor){
        const handle=original.call(device,descriptor)
        const data=describe(descriptor)
        if(data!==undefined)map.set(handle,data)
        return handle
      }
      restore.push(()=>{if(own)device[method]=original;else delete device[method]})
    }
    const release=()=>{for(const f of restore.splice(0).reverse())f()}
    try{
      // An earlier probe or upload can seed the renderer's layout cache.
      // Keep shader sources weakly until a covered draw actually needs one.
      hook('createShaderModule',modules,d=>typeof d.code==='string'?d.code:undefined)
      hook('createBindGroupLayout',groups,d=>structuredClone(plain(d)))
      hook('createPipelineLayout',layouts,d=>{
        const bindGroupLayouts=d.bindGroupLayouts.map(g=>g===null?null:groups.get(g))
        if(!bindGroupLayouts.includes(undefined))return {...plain(d),bindGroupLayouts}
      })
    }catch(error){release();throw error}
    return release
  }
  function compile(record,cache){
    function stage(s){
      if(!Number.isInteger(s.module)||typeof shaders[s.module]!=='string')throw Error('Unknown shader')
      if(!cache.has(s.module))cache.set(s.module,device.createShaderModule({code:shaders[s.module]}))
      return {...s,module:cache.get(s.module)}
    }
    const bindGroupLayouts=record.layout.bindGroupLayouts.map(d=>d===null?null:device.createBindGroupLayout(d))
    const layout=device.createPipelineLayout({...record.layout,bindGroupLayouts})
    return device.createRenderPipelineAsync({...record,layout,vertex:stage(record.vertex),fragment:stage(record.fragment)})
  }
  if(source){
    if(source.version!==1||!Array.isArray(source.shaders)||!Array.isArray(source.records)||
      source.shaders.length>1024||source.records.length>512)throw Error('Unsupported pipeline library')
    const cache=new Map()
    for(const code of source.shaders){
      if(typeof code!=='string'||shaderIds.has(code))throw Error('Invalid shader')
      intern(code)
    }
    for(const record of source.records){
      const id=key(record)
      if(compiled.has(id))continue
      // Limit scope to the speculative descriptor. A failure must never
      // swallow validation errors from the normal rendering path.
      device.pushErrorScope('validation')
      let task
      try{task=compile(record,cache)}catch{task=null}
      finally{
        const validation=device.popErrorScope()
        compiled.set(id,Promise.all([task,validation]).then(([p,error])=>error?null:p,()=>null))
      }
    }
  }
  function request(d){
    const vertex=modules.get(d.vertex.module),fragment=modules.get(d.fragment.module),layout=layouts.get(d.layout)
    const fallback=()=>device.createRenderPipelineAsync(d)
    if(!layout||vertex===undefined||fragment===undefined){untracked++;return fallback()}
    const state={...plain(d),layout,vertex:{...d.vertex,module:intern(vertex)},fragment:{...d.fragment,module:intern(fragment)}}
    const id=key(state)
    if(!source)records.set(id,state)
    const job=compiled.get(id)
    if(!job){misses++;return fallback()}
    return job.then(handle=>{
      if(handle){hits++;return handle}
      failed++
      return fallback()
    })
  }
  function snapshot(){return {version:1,shaders,records:[...records.values()]}}
  const stats=()=>({predicted:compiled.size,hits,misses,failed,untracked})
  return {watch,request,stats,snapshot}
}

export async function warmLibrary(device,header,request=fetch){
  if(!header||!/^[a-f0-9]{64}$/.test(header.hash)||!Number.isSafeInteger(header.bytes)||
    header.bytes<=0||header.bytes>16*1024**2)return null
  try{
    const r=await request('/'+header.hash+'.pak')
    if(!r.ok)return null
    const reader=r.body.pipeThrough(new DecompressionStream('gzip')).getReader()
    const bytes=new Uint8Array(header.bytes)
    let n=0
    for(;;){
      const {value,done}=await reader.read()
      if(done)break
      if(n+value.length>bytes.length){await reader.cancel();return null}
      bytes.set(value,n);n+=value.length
    }
    if(n!==bytes.length||await digestHex(bytes)!==header.hash)return null
    return pipelineLibrary(device,JSON.parse(new TextDecoder().decode(bytes)))
  }catch{return null}
}
