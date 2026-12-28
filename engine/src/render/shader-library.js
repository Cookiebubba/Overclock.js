// The shaders of a game, made before anybody asks for them.
//
// The longest wait of a first visit is the one for the card's compiler, and it
// begins late: a shader can be asked for only once its material has been put
// together, and that comes after everything else has arrived. But what a game
// is going to ask for is known. A run of it writes it down (recordShaders), the
// file goes out with the game, and a page that opens asks for all of it in its
// first moment. So it is made while everything else loads.
//
//   const library=shaderLibrary(device)       right after the device
//   library.open(await fetchShaders(url))     whenever that is there
//   library.shown()                           the first picture stands
//
// Nobody who makes pipelines notices. What is asked for is compared with what
// was written down: the text of its shaders and its whole state, all but its
// names. If it is the same, the pipeline is handed over that has been in the
// making since the start. Everything else is made as always. So a file that has
// gone stale, or one from another kind of card, costs some work, but it never
// changes a picture.
//
// worldRenderer({shaders:fetchShaders(url)}) does the first two. For the test
// scenes tools/scene-shaders.js makes the file from a built page.
import {textSum} from '../text-sum.js'

const VERSION=1,STAGES=['vertex','fragment','compute'],KINDS=['Render','Compute']

// How much a compiler has to go through for one entry point of a text, in
// letters: every function as often as it is called, for that is how it ends up
// in the program. Of 381 shaders of a landscape this followed the time they
// took far better (.86) than the length of their texts did (.54).
export function lengthOf(code,entryPoint=null,read=new Map()){
  let all=read.get(code)
  if(!all){
    read.set(code,all=new Map())
    const head=/\bfn\s+(\w+)\s*\(/g
    for(let m;m=head.exec(code);){
      let i=code.indexOf('{',head.lastIndex),depth=0
      const from=i
      for(;i>=0&&i<code.length;i++){const c=code.charCodeAt(i);if(c===123)depth++;else if(c===125&&!--depth)break}
      if(from<0)break
      all.set(m[1],{text:code.slice(from,i+1),long:null})
      head.lastIndex=i
    }
  }
  const long=name=>{
    const f=all.get(name)
    if(f.long!=null)return f.long
    f.long=f.text.replace(/\s+/g,'').length
    let own=f.long
    for(const [,called] of f.text.matchAll(/\b(\w+)\s*\(/g))if(called!==name&&all.has(called))own+=long(called)
    return f.long=own
  }
  // (A text with one entry point needs no name for it.)
  const name=entryPoint??/@(?:vertex|fragment|compute)\b[^{]*?\bfn\s+(\w+)/.exec(code)?.[1]
  return all.has(name)?long(name):code.length
}

const nameless=({label,...rest})=>rest
const exact=(_,v)=>{
  if(typeof v==='number'&&!Number.isFinite(v))throw RangeError('Not a number that can be written down')
  return v
}

// What the browser's own functions are, below whatever else sits on the device.
const native=(device,name)=>(Object.getPrototypeOf(device)?.[name]??device[name]).bind(device)

// Follows what is made on a device: from which text a module is, from which
// entries a layout. What was made before that nobody knows, and `describe` says
// null of a pipeline that needs it.
//
// late(sum): whether a text is one of the file's. Its module is then made only
// when it turns out to be needed: the card's process reads every module as it
// comes, and those of the file it has read already.
function watched(device,late=null){
  const modules=new WeakMap(),groups=new WeakMap(),layouts=new WeakMap(),undo=[]
  function wrap(name,change){
    const was=device[name]
    if(!was)return
    const own=Object.hasOwn(device,name),put=change(was.bind(device))
    device[name]=put
    undo.push(()=>{if(device[name]===put){if(own)device[name]=was;else delete device[name]}})
  }
  wrap('createShaderModule',make=>d=>{
    if(typeof d?.code!=='string')return make(d)
    const known={code:d.code,sum:late?textSum(d.code):null,real:null}
    let m
    if(late?.(known.sum)){
      const mine={...d}
      known.real=()=>known.made??=make(mine)
      m={label:d.label??'',getCompilationInfo:()=>known.made?known.made.getCompilationInfo():Promise.resolve({messages:[]})}
    }else m=make(d)
    modules.set(m,known)
    return m
  })
  // A description with modules the browser knows.
  function real(d){
    let mine=d
    for(const s of STAGES){
      const known=d[s]&&modules.get(d[s].module)
      if(known?.real)mine={...mine,[s]:{...d[s],module:known.real()}}
    }
    return mine
  }
  wrap('createBindGroupLayout',make=>d=>{
    const g=make(d)
    groups.set(g,JSON.stringify(nameless(d)))
    return g
  })
  wrap('createPipelineLayout',make=>d=>{
    const l=make(d),{bindGroupLayouts,...rest}=nameless(d),of=Array.from(bindGroupLayouts,g=>g?groups.get(g):'null')
    if(!of.includes(undefined))layouts.set(l,`{"bindGroupLayouts":[${of}],"rest":${JSON.stringify(rest)}}`)
    return l
  })
  // {key, state}: state as plain data, its modules as sums of their texts.
  function describe(kind,d){
    const {label,layout,...rest}=d,of=layout==='auto'||layout==null?'auto':layouts.get(layout)
    if(!of)return null
    for(const s of STAGES)if(rest[s]){
      const {module,...own}=rest[s],known=modules.get(module)
      if(!known)return null
      rest[s]={...own,module:known.sum??=textSum(known.code)}
    }
    try{
      const state=JSON.stringify(rest,exact)
      return {key:textSum(kind+of+state),layout:of,state}
    }catch{return null}
  }
  return {wrap,describe,real,code:m=>modules.get(m)?.code??null,dispose(){for(const f of undo.splice(0).reverse())f()}}
}

// Writes down what is asked of a device. lean: what lean-shaders.js gave back,
// if it is at work there: the file then has the texts the card really gets.
//   shown()      the first picture stands: what comes now was not for it
//   snapshot()   all of it so far, for packShaders()
export function recordShaders(device,{lean=null,now=()=>performance.now()}={}){
  const seen=watched(device),rows=new Map()
  let begun=false,unknown=0
  for(const kind of KINDS)for(const how of ['','Async'])seen.wrap(`create${kind}Pipeline${how}`,make=>d=>{
    const of=seen.describe(kind,d)
    if(!of)unknown++
    else if(!rows.has(of.key))rows.set(of.key,{...of,kind,at:now(),first:!begun,label:d.label??'',
      // (The description itself may be filled anew for the next one.)
      modules:Object.fromEntries(STAGES.filter(s=>d[s]).map(s=>[s,d[s].module]))})
    return make(d)
  })
  function snapshot(){
    const texts=[],numbers=new Map(),layouts=[],places=new Map(),given=new Set()
    const put=(list,known,v)=>{if(!known.has(v)){known.set(v,list.length);list.push(v)}return known.get(v)}
    const read=new Map()
    const pipelines=[...rows.values()].map(({key,kind,layout,state,at,first,label,modules})=>{
      const plain=JSON.parse(state)
      let long=0
      for(const s of STAGES)if(plain[s]){
        const code=lean?.text(modules[s],layout==='auto')??seen.code(modules[s])
        long+=lengthOf(code,plain[s].entryPoint,read)
        given.add(plain[s].module)
        plain[s].module=put(texts,numbers,code)
      }
      return {key,kind,label,first,at:Math.round(at),long,layout:layout==='auto'?'auto':put(layouts,places,layout),state:plain}
    })
    // What is needed first, and of that what takes longest: some 25 letters a
    // millisecond. (All a compiler does grows with the text.)
    const start=p=>p.at-p.long/25
    pipelines.sort((a,b)=>b.first-a.first||start(a)-start(b))
    return {version:VERSION,lean:!!lean,unknown,given:[...given],texts,layouts:layouts.map(l=>JSON.parse(l)),pipelines}
  }
  return {shown(){begun=true},snapshot,stats:()=>({pipelines:rows.size,unknown}),dispose:seen.dispose}
}

// lean: whether shaders are brought to less work on this device. A file made
// the other way is left alone. abreast: how many are in the making at once.
//
// stats(): of the requests since the file is open `ready` found theirs made,
// `waited` found it under way, `late` were the first to ask for theirs or could
// not wait for it, `missed` are in no file (`names` has the first of them).
// opened, through: when the file was there and when all of the first picture
// was made, on the page's clock.
export function shaderLibrary(device,{lean=false,abreast=Infinity,now=()=>performance.now()}={}){
  const given=new Set(),seen=watched(device,sum=>given.has(sum)),known=new Map(),line=[]
  const stats={ready:0,waited:0,late:0,missed:0,failed:0,asked:0,made:0,opened:null,through:null,names:[]}
  let running=0,resting=false,shut=false,ahead=0
  const raw=name=>native(device,name)
  function begin(e){
    if(e.job)return e.job
    stats.asked++
    const {kind,state,layout,label,parts}=e
    // What is wrong here is nobody's fault but the file's, and it is made as
    // always when somebody asks for it.
    device.pushErrorScope?.('validation')
    try{
      const d={...state,label,layout:layout==='auto'?'auto':parts.layout(layout)}
      for(const s of STAGES)if(d[s])d[s]={...d[s],module:parts.module(d[s].module)}
      e.job=raw(`create${kind}PipelineAsync`)(d).then(p=>{e.pipeline=p;stats.made++;return p},()=>{stats.failed++;return null})
    }catch{stats.failed++;e.job=Promise.resolve(null)}
    device.popErrorScope?.().catch(()=>{})
    e.state=e.parts=null
    if(e.first)e.job.then(()=>{if(!--ahead)stats.through=Math.round(now())})
    return e.job
  }
  function go(){
    while(running<abreast&&line.length&&!shut){
      const e=line[0]
      if(!e.first&&!resting)return
      line.shift()
      if(e.job)continue
      running++
      begin(e).then(()=>{running--;go()})
    }
  }
  const find=(kind,d)=>{
    if(!known.size)return null
    const of=seen.describe(kind,d),e=of&&known.get(of.key)
    if(!e){stats.missed++;if(stats.names.length<64)stats.names.push(d.label||kind)}
    return e||null
  }
  for(const kind of KINDS){
    seen.wrap(`create${kind}PipelineAsync`,make=>d=>{
      const e=find(kind,d)
      if(!e)return make(seen.real(d))
      if(e.pipeline)stats.ready++
      else if(e.job)stats.waited++
      else stats.late++
      // (The description may be filled anew before that.)
      const mine=e.pipeline?null:copied(d)
      return begin(e).then(p=>p??make(seen.real(mine??d)))
    })
    seen.wrap(`create${kind}Pipeline`,make=>d=>{
      const e=find(kind,d)
      if(!e?.pipeline){if(e)stats.late++;return make(seen.real(d))}
      stats.ready++
      return e.pipeline
    })
  }
  return {
    stats:()=>({...stats,known:known.size,waiting:line.length}),
    // The file, or null for none. Says whether it can be used here.
    open(pack){
      if(!pack||pack.version!==VERSION||pack.lean!==lean||shut)return false
      for(const sum of pack.given)given.add(sum)
      const modules=new Map(),layouts=new Map(),once=(map,i,make)=>{if(!map.has(i))map.set(i,make());return map.get(i)}
      const parts={
        module:i=>once(modules,i,()=>raw('createShaderModule')({code:pack.texts[i]})),
        layout:i=>once(layouts,i,()=>{
          const {bindGroupLayouts,rest}=pack.layouts[i]
          return raw('createPipelineLayout')({...rest,bindGroupLayouts:bindGroupLayouts.map(g=>g&&raw('createBindGroupLayout')(g))})
        })
      }
      for(const p of pack.pipelines)if(!known.has(p.key)){
        const e={kind:p.kind,label:p.label,first:p.first,state:p.state,layout:p.layout,parts,job:null,pipeline:null}
        known.set(p.key,e);line.push(e)
        if(e.first)ahead++
      }
      stats.opened=Math.round(now())
      go()
      // What a page asks of the card leaves it when its task ends, and one that
      // loads has long ones. With an empty submit it is on its way.
      if(device.queue)native(device.queue,'submit')([])
      return true
    },
    // The first picture stands: now what comes later, a few at a time.
    shown(most=2){resting=true;abreast=Math.min(abreast,most);go()},
    // (Not while something made through it is still in use.)
    dispose(){shut=true;line.length=0;known.clear();given.clear();seen.dispose()}
  }
}

// Some callers use one description again and again.
function copied(d){
  const c={...d}
  for(const k of [...STAGES,'primitive','depthStencil','multisample'])if(c[k]&&typeof c[k]==='object')c[k]={...c[k]}
  return c
}

// What recordShaders() has written down as a file, and that file again: null
// where there is none.
export const packShaders=pack=>new Response(new Blob([JSON.stringify(pack)]).stream().pipeThrough(new CompressionStream('gzip'))).blob()
export async function fetchShaders(url,request=fetch){
  try{
    const r=await request(url)
    if(!r.ok||/html/.test(r.headers?.get?.('content-type')??''))return null
    return JSON.parse(await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).text())
  }catch{return null}
}
