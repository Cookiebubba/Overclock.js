// Liquids off the main thread. The simulation (liquid-sim.js), the grids
// for the GPU (liquid-stack.js compose) and the cook (liquid-cook.js) are
// plain arithmetic on typed arrays, so they run as well in a worker; the
// page then only pays for copying the cells that changed and for the
// texture upload.
//
//   const thread=liquidThread()
//   const stack=thread.stack({table})          // as liquidStack
//   stack.add(region)
//   const sim=thread.sim(region,{table,rate})  // as liquidSim
//   sim.source({...}); sim.step(time)          // each frame
//   stackTextures(stack).update(eye)           // each frame, as before
//   await thread.cook(region,{springs,...})    // as cookLiquid, in a worker of its own
//
// What differs from the plain ones: nothing is done inside the call. A
// frame's wishes (run to this tick, grids around this eye, what the page
// wrote into a region) go out as one message, and what the worker made of
// them is put into the page's regions and grids at the start of a later
// frame, usually the next. The page's regions are a copy kept up to date,
// so queries stay plain calls; they answer for the newest tick that has
// come back (`sim.tick`). One message is in flight at a time: a worker
// that falls behind is asked for the newest tick, not for every frame.
//
// The cells are the same cells: the worker runs the same integer step from
// the same events, so `await sim.hash()` matches a plain simulation given
// the same events at the same ticks, on any machine. An event without a
// tick or time is stamped with the newest tick asked for.
//
// `liquidThreadHost(port)` is the worker's side; liquid-thread-worker.js
// is the module a Worker is started with. Any pair of ports works (a
// MessageChannel in a test or a server).
import {liquidRegion,liquidStack,stackDatum,levelHalf} from './liquid-stack.js'
import {liquidSim,liquidCore} from './liquid-sim.js'
import {cookLiquid} from './liquid-cook.js'
import {liquidTable} from './liquids.js'

const FIELDS=['bed','depth','flowX','flowZ','kind','foam']

// The cells of a rectangle [i0,j0,i1,j1) of a region, as arrays of their own.
function cut(region,box){
  const [i0,j0,i1,j1]=box,bw=i1-i0,bh=j1-j0,w=region.width,out={}
  for(const f of FIELDS){
    const from=region[f],to=new from.constructor(bw*bh)
    for(let j=0;j<bh;j++)to.set(from.subarray((j0+j)*w+i0,(j0+j)*w+i1),j*bw)
    out[f]=to
  }
  return out
}
function paste(region,box,cells){
  const [i0,j0,,j1]=box,bw=box[2]-i0,w=region.width
  for(const f of FIELDS){
    const to=region[f],from=cells[f]
    for(let j=0;j<j1-j0;j++)to.set(from.subarray(j*bw,(j+1)*bw),(j0+j)*w+i0)
  }
}
const buffers=cells=>FIELDS.map(f=>cells[f].buffer)
const grid=r=>({origin:[r.origin[0],r.origin[1]],cell:r.cell,width:r.width,height:r.height})
// A table as plain data, and back.
function plain(table){
  if(!table)return null
  const reactions=[]
  for(let a=0;a<table.rows.length;a++)for(let b=a+1;b<table.rows.length;b++){
    const what=table.meets(a,b)
    if(what)reactions.push([table.names[a],table.names[b],{gives:what.gives,event:what.event}])
  }
  return {rows:table.rows.map(r=>({...r})),reactions}
}
const tableOf=p=>p?liquidTable(Object.fromEntries(p.rows.map(r=>[r.name,r])),p.reactions):null

// The worker's side. `port`: the worker's own scope, or a MessagePort.
export function liquidThreadHost(port){
  const regions=new Map(),sims=new Map(),told=new Map(),tables=new Map()
  let stack=null,core,datum=NaN
  const rust=async()=>core===undefined?(core=await liquidCore()):core
  const table=p=>{
    if(!p)return null
    const key=JSON.stringify(p)
    if(!tables.has(key))tables.set(key,tableOf(p))
    return tables.get(key)
  }
  // The cells of every region that changed since the page was last told.
  function changed(move){
    const out=[]
    for(const [id,r] of regions){
      const b=r.since(told.get(id))
      told.set(id,r.version)
      if(!b)continue
      const box=b===true?[0,0,r.width,r.height]:b
      if(box[2]<=box[0])continue
      const cells=cut(r,box)
      out.push({region:id,box,cells});move.push(...buffers(cells))
    }
    return out
  }
  async function handle(m){
    if(m.type==='core'){core=m.js?null:await liquidCore(m.bytes??null);return}
    if(m.type==='region'){
      const r=liquidRegion(m.grid)
      for(const f of FIELDS)r[f].set(m.cells[f])
      regions.set(m.region,r);told.set(m.region,r.version)
      return
    }
    if(m.type==='write'){
      const r=regions.get(m.region),level=told.get(m.region)===r.version
      paste(r,m.box,m.cells);r.touch(m.box)
      // The page has these cells; it is told of them again only when
      // something else it has not seen yet lies with them.
      if(level)told.set(m.region,r.version)
      return
    }
    if(m.type==='sim'){sims.set(m.sim,liquidSim(regions.get(m.region),{...m.options,table:table(m.table),core:await rust()}));return}
    if(m.type==='event'){sims.get(m.sim).apply(m.event);return}
    if(m.type==='end'){sims.delete(m.sim);return}
    if(m.type==='ask'){
      const s=sims.get(m.sim)
      if(m.what==='set'){s.setState(m.state);return void port.postMessage({type:'answer',ask:m.ask,value:s.tick})}
      const value=m.what==='state'?s.getState():m.what==='hash'?s.hash():s.total()
      return void port.postMessage({type:'answer',ask:m.ask,value},m.what==='state'?[value]:[])
    }
    if(m.type==='stack'){stack=liquidStack({...m.options,table:table(m.table)});return}
    if(m.type==='add'){stack.add(regions.get(m.region));return}
    if(m.type==='remove'){stack.remove(regions.get(m.region));return}
    if(m.type==='frame'){
      const began=performance.now(),move=[],ran=[]
      for(const step of m.steps){
        const s=sims.get(step.sim)
        s.stepTo(Math.min(step.tick,s.tick+(step.most??Infinity)))
        ran.push({sim:step.sim,tick:s.tick,meetings:s.meetings()})
      }
      const stepMs=performance.now()-began
      const cells=changed(move),levels=[]
      if(stack&&m.eye){
        stack.compose(m.eye)
        // The cells also as the texture holds them (half floats, heights
        // from the datum), so the page only copies rows. A new datum: all
        // the grids again.
        const base=stackDatum(m.eye),rebased=base!==datum
        datum=base
        stack.levels.forEach((level,l)=>{
          if(!level.changed&&!rebased)return
          const data=level.data.slice(),meta=level.meta.slice(),half=levelHalf(level,base)
          levels.push({l,origin:[level.origin[0],level.origin[1]],whole:level.whole||!level.changed,shift:level.shift,dirty:level.dirty,data,meta,half,datum:base})
          move.push(data.buffer,meta.buffer,half.buffer)
        })
      }
      return void port.postMessage({type:'frame',sims:ran,cells,levels,stepMs,ms:performance.now()-began},move)
    }
    if(m.type==='cook'){
      const r=regions.get(m.region),began=performance.now()
      const out=cookLiquid(r,{...m.options,table:table(m.table),core:await rust(),
        trace:m.trace?(tick,volume,moved)=>port.postMessage({type:'trace',ask:m.ask,tick,volume,moved}):null})
      const {sim,...report}=out
      report.ms=performance.now()-began;report.backend=sim.backend
      const box=[0,0,r.width,r.height],cells=cut(r,box)
      told.set(m.region,r.version)
      return void port.postMessage({type:'answer',ask:m.ask,value:{report,box,cells}},buffers(cells))
    }
    throw TypeError('liquid thread: unknown message '+m.type)
  }
  // One at a time, in the order they came (loading the core takes a while).
  let line=Promise.resolve()
  port.onmessage=({data})=>{
    line=line.then(()=>handle(data)).catch(error=>port.postMessage({type:'error',ask:data?.ask??null,message:String(error?.message??error)}))
  }
}

// One worker and the page's side of what it holds.
function channel(worker,onerror){
  const regions=new Map(),byId=new Map(),sims=new Map(),asks=new Map()
  let next=1,flying=false,pending=null,mirror=null,read=true,eyeKey='',force=false,waiting=[],frames=0,workerMs=0,stepMs=0,dead=false
  const post=(m,move=[])=>worker.postMessage(m,move)
  const ask=(m,move)=>new Promise((resolve,reject)=>{
    const id=next++
    asks.set(id,{resolve,reject,trace:m.onTrace});delete m.onTrace
    post({...m,ask:id},move)
  })
  worker.onmessage=({data:m})=>{
    if(m.type==='frame'){flying=false;pending=m;frames++;workerMs+=m.ms;stepMs+=m.stepMs}
    else if(m.type==='answer'){asks.get(m.ask)?.resolve(m.value);asks.delete(m.ask)}
    else if(m.type==='trace')asks.get(m.ask)?.trace?.(m.tick,m.volume,m.moved)
    else if(m.type==='error'){
      const error=Error('liquid thread: '+m.message)
      if(asks.has(m.ask)){asks.get(m.ask).reject(error);asks.delete(m.ask)}else{flying=false;onerror(error)}
    }
    for(const w of waiting.splice(0))w()
  }
  function register(region){
    let r=regions.get(region)
    if(r)return r
    const cells=cut(region,[0,0,region.width,region.height])
    r={id:next++,known:region.version}
    regions.set(region,r);byId.set(r.id,region)
    post({type:'region',region:r.id,grid:grid(region),cells},buffers(cells))
    return r
  }
  // What the page itself wrote into a region since the worker last had it.
  function sync(region,r){
    if(region.version===r.known)return false
    const b=region.since(r.known)
    r.known=region.version
    const box=b===true?[0,0,region.width,region.height]:b
    if(!box||box[2]<=box[0])return false
    const cells=cut(region,box)
    post({type:'write',region:r.id,box,cells},buffers(cells))
    return true
  }
  function take(m){
    for(const c of m.cells){
      const region=byId.get(c.region),r=regions.get(region)
      sync(region,r)
      paste(region,c.box,c.cells);region.touch(c.box)
      r.known=region.version
    }
    for(const s of m.sims)sims.get(s.sim)?.came(s.tick,s.meetings)
    if(mirror)for(const got of m.levels){
      const level=mirror.levels[got.l]
      level.origin[0]=got.origin[0];level.origin[1]=got.origin[1]
      level.data=got.data;level.meta=got.meta;level.half=got.half;level.datum=got.datum
      // On top of a change nobody has looked at yet: the whole grid.
      const again=level.changed
      level.changed=true;level.whole=got.whole||again;level.shift=again?null:got.shift;level.dirty=again?[]:got.dirty
      read=false
    }
  }
  // Put what came back into the page's regions and grids, and send this
  // frame's wishes. Returns whether a message went out.
  function flush(eye=null){
    if(dead)return false
    if(pending){take(pending);pending=null}
    if(flying)return false
    let wrote=false
    for(const [region,r] of regions)wrote=sync(region,r)||wrote
    const steps=[]
    for(const [id,s] of sims)if(s.want>s.tick)steps.push({sim:id,tick:s.want,most:s.most})
    let key=eyeKey
    if(mirror&&eye){
      const snap=mirror.levels[0].cell*2
      key=Math.round(eye[0]/snap)+','+Math.round((eye.length>2?eye[2]:eye[1])/snap)+','+stackDatum(eye)
    }
    if(!steps.length&&!wrote&&!force&&key===eyeKey)return false
    eyeKey=key;force=false;flying=true
    post({type:'frame',steps,eye:mirror&&eye?Array.from(eye):null})
    return true
  }
  const api={
    register,flush,ask,post,
    stir(){force=true},
    // Resolves when everything asked for has come back and is in place.
    async idle(eye=null){
      for(;;){
        flush(eye)
        if(!flying&&!pending&&!force&&[...sims.values()].every(s=>s.tick>=s.want))return
        await new Promise(r=>waiting.push(r))
      }
    },
    get cost(){return {frames,workerMs:frames?workerMs/frames:0,stepMs:frames?stepMs/frames:0}},
    sim(region,{table=null,...options}={}){
      const r=register(region),id=next++,rate=options.rate??20
      post({type:'sim',sim:id,region:r.id,table:plain(table),options})
      let tick=0,met=[],order=0
      const remote={
        region,rate,want:0,most:Infinity,
        get tick(){return tick},
        came(t,meetings){tick=t;if(meetings.length)met.push(...meetings)},
        // Ask for the tick this many seconds in; `most`: ticks a message.
        // Nothing runs here: the cells arrive with a later flush.
        step(time,most=Infinity){remote.want=Math.max(remote.want,Math.floor(time*rate+1e-9));remote.most=most;return 0},
        stepTo(target){remote.want=Math.max(remote.want,target);return 0},
        apply(event){
          const e={...event,tick:Number.isInteger(event.tick)?event.tick:Math.floor((event.time??remote.want/rate)*rate+1e-9),id:event.id??order}
          delete e.time;order++
          if(typeof e.kind==='string'&&table)e.kind=table.index(e.kind)
          post({type:'event',sim:id,event:e});force=true
          return true
        },
        source(e){return remote.apply({...e,type:'source'})},
        sink(e){return remote.apply({...e,type:'sink'})},
        raise(e){return remote.apply({...e,type:'bed'})},
        stop(of,e={}){return remote.apply({...e,of,type:'stop'})},
        meetings(){const out=met;met=[];return out},
        total(){return ask({type:'ask',sim:id,what:'total'})},
        hash(){return ask({type:'ask',sim:id,what:'hash'})},
        getState(){return ask({type:'ask',sim:id,what:'state'})},
        async setState(state){
          tick=remote.want=await ask({type:'ask',sim:id,what:'set',state})
          force=true
          return remote
        },
        end(){sims.delete(id);post({type:'end',sim:id})}
      }
      sims.set(id,remote)
      return remote
    },
    stack({table=null,cascades=3,size=128,cell=.125}={}){
      if(mirror)throw Error('liquid thread: one stack a thread')
      const local=liquidStack({table,cascades,size,cell})
      post({type:'stack',table:plain(table),options:{cascades,size,cell}})
      mirror={...local,
        add(region){local.add(region);post({type:'add',region:register(region).id});force=true;return region},
        remove(region){
          const had=local.remove(region)
          if(had){post({type:'remove',region:regions.get(region).id});force=true}
          return had
        },
        // The grids as they last came back; the worker makes the next ones.
        // What changed is said once, to the first compose after it came.
        compose(eye){
          if(read)for(const level of local.levels){level.changed=false;level.whole=false;level.shift=null;level.dirty=[]}
          flush(eye);read=true
          return local.levels
        }}
      return mirror
    },
    close(){dead=true;worker.terminate?.();worker.close?.()}
  }
  return api
}

// spawn: () => a Worker (or a port whose other end has liquidThreadHost).
// core: 'js' for the JS step, the bytes of liquid-sim.wasm, or nothing
// (the worker fetches the module). onerror(error): a failure in the worker
// that belongs to no question asked of it.
export function liquidThread({spawn=()=>new Worker(new URL('./liquid-thread-worker.js',import.meta.url),{type:'module'}),core=null,onerror=e=>{throw e}}={}){
  let main=null
  const start=()=>{
    const c=channel(spawn(),onerror)
    if(core)c.post({type:'core',...(core==='js'?{js:true}:{bytes:core})})
    return c
  }
  const own=()=>main??=start()
  const api={
    // As liquidStack: add, remove, query, submerged, in, lamps, hash and
    // levels; compose(eye) gives the grids the worker last made.
    stack:options=>own().stack(options),
    // As liquidSim, without `core`; total, hash, getState and setState
    // give promises, apply always answers true.
    sim:(region,options)=>own().sim(region,options),
    // Send what the page wrote and asked for; take what came back. The
    // stack's compose does this; call it yourself where there is no stack.
    flush:(eye=null)=>main?main.flush(eye):false,
    idle:(eye=null)=>main?main.idle(eye):Promise.resolve(),
    // Frames answered, and the worker's mean milliseconds for one.
    get cost(){return main?main.cost:{frames:0,workerMs:0,stepMs:0}},
    // As cookLiquid, in a worker of its own, so a live simulation keeps
    // its pace meanwhile: the region keeps what it holds until the cooked
    // cells are put into it. Resolves to cookLiquid's report without
    // `sim`, with `ms` and `backend`. `trace` is called as the cook goes.
    async cook(region,{table=null,trace=null,...options}={}){
      const c=start()
      try{
        const r=c.register(region)
        const {report,box,cells}=await c.ask({type:'cook',region:r.id,table:plain(table),options,trace:!!trace,onTrace:trace})
        paste(region,box,cells);region.touch()
        return report
      }finally{c.close()}
    },
    // A simulation going on from cooked cells with the cook's springs and
    // drains (`cooked`: the report of cook, or of cookLiquid).
    live(region,cooked,{table=null,open=true,...options}={}){
      const sim=api.sim(region,{table,rate:cooked.rate,gain:cooked.gain,drag:cooked.drag,open,...options})
      for(const e of cooked.springs)sim.source(e)
      for(const e of cooked.drains)sim.sink(e)
      return sim
    },
    close(){main?.close();main=null}
  }
  return api
}
