// Liquid that moves: floods, drains, runs downhill, piles up when thick,
// and reacts where two kinds meet. Integers only, a fixed tick, no clock,
// no GPU: the same events at the same ticks give the same cells on every
// machine, so a server and each client can hold one and send only events.
//
// It works on a liquidRegion (liquid-stack.js): the region's bed, depth and
// kind are where it starts, and after every run they are what it holds, so
// queries and the drawn surface need nothing new.
//
// The method is virtual pipes: each pair of neighbouring cells has a pipe,
// the flow in it is pushed by the difference in surface height and held
// back by the liquid's viscosity; a cell never gives more than it has, so
// volume is kept exactly. `slope` from the table is the surface a liquid
// can hold at rest, which is what makes mud pile up.
//
// The step exists twice with the same integer arithmetic: in Rust
// (tools/engine/liquid-core/liquid.rs, built to liquid-sim.wasm) and here.
// Pass `core: await liquidCore()` for the Rust one.
import {packWords,unpackWords} from './media.js'

export const SIM_SUB=16         // parts of a mm the liquid is counted in
export const SIM_KINDS=32
export const SIM_MEETS=256
const CRUST=255,LIMIT=1<<28,MAGIC=0x4c51534d
const tail=2*SIM_KINDS+SIM_KINDS*SIM_KINDS+1+3*SIM_MEETS+4
export const simWords=n=>10*n+tail

// Built from tools/engine/liquid-core by `npm run build:liquid`.
export const liquidModule=new URL('./liquid-sim.wasm',import.meta.url)
// The Rust step, from the module's bytes or, without them, fetched.
// Resolves to null where WebAssembly or the file is missing.
export async function liquidCore(bytes=null){
  try{
    bytes??=await (await fetch(liquidModule)).arrayBuffer()
    const {memory,alloc,step}=new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports
    return {memory,alloc,step}
  }catch{return null}
}

// One tick over the block `m` (layout in liquid.rs). Kept line for line
// with the Rust; divisions cut towards zero in both.
export function stepCells(m,w,h,gain,open){
  // The argument carries the bed's drag above its low byte.
  const drag=gain>>8
  gain&=255
  const n=w*h,P=10*n,R=P+2*SIM_KINDS,M=R+SIM_KINDS*SIM_KINDS,B=M+1+3*SIM_MEETS
  m[M]=0
  if(m[B+2]<m[B]||m[B+3]<m[B+1])return
  const x0=Math.max(0,m[B]),z0=Math.max(0,m[B+1]),x1=Math.min(w-1,m[B+2]),z1=Math.min(h-1,m[B+3])
  const flux=(a,b,e)=>{
    const fa=m[n+a],fb=m[n+b]
    if(fa===0&&fb===0){m[e]=0;return}
    const dh=(m[a]*16+fa)-(m[b]*16+fb)
    const k=dh>=0?(fa>0?m[4*n+a]:m[4*n+b]):(fb>0?m[4*n+b]:m[4*n+a])
    let damp=m[P+k]
    const hold=m[P+SIM_KINDS+k]
    // Drag of the bed: the shallower the liquid that gives, the more of
    // the flow is lost a tick (drag / depth in mm, on top of the liquid's own).
    if(drag>0){const d=dh>=0?fa:fb;damp=Math.min(250,damp+Math.trunc(drag*16/Math.max(d,16)))}
    const drive=dh>hold?dh-hold:dh<-hold?dh+hold:0
    const push=Math.trunc(drive*gain/256)
    let f=Math.trunc(m[e]*(256-damp)/256)+(push!==0?push:drive>0?1:drive<0?-1:0)
    if((f>0&&fa===0)||(f<0&&fb===0))f=0
    f=f>LIMIT?LIMIT:f<-LIMIT?-LIMIT:f
    m[e]=f
    if(f>0)m[5*n+a]+=f
    else m[5*n+b]-=f
  }
  const limit=(a,b,e)=>{
    let f=m[e]
    if(f===0)return
    const giver=f>0?a:b,taker=f>0?b:a,sign=f>0?1:-1
    f*=sign
    const out=m[5*n+giver],have=m[n+giver]
    if(out>have)f=Math.trunc(f*Math.trunc(have*256/out)/256)
    m[e]=f*sign
    if(f===0)return
    m[7*n+giver]+=f;m[6*n+taker]+=f
    if(f>m[9*n+taker]){m[9*n+taker]=f;m[8*n+taker]=m[4*n+giver]}
  }
  for(let j=z0;j<=z1;j++)for(let i=x0;i<=x1;i++){
    const c=j*w+i
    m[5*n+c]=0;m[6*n+c]=0;m[7*n+c]=0;m[8*n+c]=0;m[9*n+c]=0
  }
  for(let j=z0;j<=z1;j++)for(let i=x0;i<=x1;i++){
    const c=j*w+i
    if(i<x1)flux(c,c+1,2*n+c)
    if(j<z1)flux(c,c+w,3*n+c)
  }
  for(let j=z0;j<=z1;j++)for(let i=x0;i<=x1;i++){
    const c=j*w+i
    if(i<x1)limit(c,c+1,2*n+c)
    if(j<z1)limit(c,c+w,3*n+c)
  }
  let nx0=1e9,nz0=1e9,nx1=-1,nz1=-1
  for(let j=z0;j<=z1;j++)for(let i=x0;i<=x1;i++){
    const c=j*w+i,own=m[n+c]-m[7*n+c],inc=m[6*n+c]
    let nf=own+inc,k=m[4*n+c]
    if(inc>0){
      const jk=m[8*n+c]
      if(own===0||k===0)k=jk
      else if(jk!==k){
        const count=m[M]
        if(count<SIM_MEETS){m[M+1+count*3]=c;m[M+2+count*3]=k;m[M+3+count*3]=jk;m[M]=count+1}
        const r=m[R+k*SIM_KINDS+jk]
        if(r===CRUST){m[c]+=Math.trunc(nf/16);nf=0}
        else if(r>0)k=r
        else if(m[9*n+c]>own)k=jk
      }
    }
    if(open&&nf>0&&(i===0||j===0||i===w-1||j===h-1))nf-=Math.max(1,Math.trunc(nf*gain/256))
    if(nf===0)k=0
    else{if(i<nx0)nx0=i;if(i>nx1)nx1=i;if(j<nz0)nz0=j;if(j>nz1)nz1=j}
    m[n+c]=nf;m[4*n+c]=k
  }
  if(nx1<0){m[B]=0;m[B+1]=0;m[B+2]=-1;m[B+3]=-1}
  else{m[B]=Math.max(0,nx0-1);m[B+1]=Math.max(0,nz0-1);m[B+2]=Math.min(w-1,nx1+1);m[B+3]=Math.min(h-1,nz1+1)}
}

function fnv(bytes,h=0x811c9dc5){
  for(let i=0;i<bytes.length;i++)h=Math.imul(h^bytes[i],0x01000193)
  return h>>>0
}
const TYPES=['source','sink','bed','stop']

// region: a liquidRegion. table: a liquidTable (viscosity, slope and what
// two liquids make where they meet); without one every kind flows like
// water. rate: ticks a second. gain: how hard a height difference pushes,
// in 256ths (at most 64 stays steady). drag: drag of the bed, 0 for none:
// a pipe loses drag / (depth in mm) 256ths of its flow a tick on top of the
// liquid's own, so a thin sheet runs slower than a deep channel on the same
// slope (4800 is near a stony stream bed for quarter-metre cells at 30
// ticks a second). open: liquid reaching the region's
// edge runs off. window: ticks a late event may reach back; stride: ticks
// between the snapshots kept for that. core: from liquidCore().
export function liquidSim(region,{table=null,rate=20,gain=48,drag=0,open=false,window=64,stride=8,core=null}={}){
  const w=region.width,h=region.height,n=w*h
  if(!Number.isInteger(gain)||gain<1||gain>64)throw RangeError('liquid sim: gain must be a whole number from 1 to 64')
  if(!Number.isInteger(drag)||drag<0||drag>1e6)throw RangeError('liquid sim: drag must be a whole number from 0 to 1,000,000')
  const push=gain|drag<<8
  if(table&&table.rows.length>=SIM_KINDS)throw RangeError('liquid sim: at most '+(SIM_KINDS-1)+' liquids')
  const words=simWords(n)
  let m
  if(core){
    const at=core.alloc(words)
    m=new Int32Array(core.memory.buffer,at,words)
  }else m=new Int32Array(words)
  const view=()=>{
    if(core&&m.buffer!==core.memory.buffer)m=new Int32Array(core.memory.buffer,m.byteOffset,words)
    return m
  }
  const P=10*n,R=P+2*SIM_KINDS,M=R+SIM_KINDS*SIM_KINDS,B=M+1+3*SIM_MEETS
  const cellMm=Math.round(region.cell*1000)
  for(let k=0;k<SIM_KINDS;k++){
    const row=table?.rows[k-1]
    m[P+k]=row?Math.min(250,8+Math.round(row.viscosity*240)):13
    m[P+SIM_KINDS+k]=row?Math.round(row.slope*cellMm*SIM_SUB):0
  }
  if(table)for(let a=0;a<table.rows.length;a++)for(let b=0;b<table.rows.length;b++){
    const what=a===b?null:table.meets(a,b)
    m[R+(a+1)*SIM_KINDS+b+1]=!what||what.gives===null?0:what.gives==='crust'?CRUST:table.index(what.gives)+1
  }
  const kindOf=k=>k===undefined?1:typeof k==='string'?table.index(k)+1:k+1
  let tick=0,log=[],snaps=[],order=0,met=[]
  // The region's cells are where it starts.
  function take(){
    const m=view()
    let x0=1e9,z0=1e9,x1=-1,z1=-1
    for(let c=0;c<n;c++){
      m[c]=region.bed[c]
      const d=region.kind[c]?region.depth[c]:0
      m[n+c]=d*SIM_SUB;m[4*n+c]=d>0?region.kind[c]:0
      m[2*n+c]=0;m[3*n+c]=0
      if(d>0){const i=c%w,j=(c-i)/w;if(i<x0)x0=i;if(i>x1)x1=i;if(j<z0)z0=j;if(j>z1)z1=j}
    }
    box(x0,z0,x1,z1,true)
  }
  function box(x0,z0,x1,z1,fresh=false){
    const m=view()
    if(x1<x0)return void(fresh&&m.set([0,0,-1,-1],B))
    x0=Math.max(0,x0-1);z0=Math.max(0,z0-1);x1=Math.min(w-1,x1+1);z1=Math.min(h-1,z1+1)
    if(fresh||m[B+2]<m[B])m.set([x0,z0,x1,z1],B)
    else m.set([Math.min(m[B],x0),Math.min(m[B+1],z0),Math.max(m[B+2],x1),Math.max(m[B+3],z1)],B)
  }
  // The cells an event covers: a disc at `position` or a band from `from`
  // to `to`, `radius` wide. Cell centres decide.
  function cover(e,each){
    const [ax,az]=e.from??e.position,[bx,bz]=e.to??e.position,r=e.radius??region.cell
    const ox=region.origin[0],oz=region.origin[1],s=region.cell
    const i0=Math.max(0,Math.floor((Math.min(ax,bx)-r-ox)/s)),i1=Math.min(w-1,Math.floor((Math.max(ax,bx)+r-ox)/s))
    const j0=Math.max(0,Math.floor((Math.min(az,bz)-r-oz)/s)),j1=Math.min(h-1,Math.floor((Math.max(az,bz)+r-oz)/s))
    const dx=bx-ax,dz=bz-az,len=dx*dx+dz*dz
    for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
      const x=ox+(i+.5)*s-ax,z=oz+(j+.5)*s-az
      const t=len>0?Math.min(1,Math.max(0,(x*dx+z*dz)/len)):0
      const px=x-t*dx,pz=z-t*dz
      if(px*px+pz*pz<=r*r)each(j*w+i,i,j)
    }
    if(i1>=i0&&j1>=j0)box(i0,j0,i1,j1)
  }
  function act(e){
    const m=view(),amount=Math.round(e.amount??0)
    if(e.type==='source'){
      const k=kindOf(e.kind)
      cover(e,c=>{
        if(m[n+c]>0&&m[4*n+c]!==k)return   // another liquid lies here: it has to flow in from beside
        m[n+c]=Math.min(LIMIT,m[n+c]+amount*SIM_SUB);if(m[n+c]>0)m[4*n+c]=k
      })
    }else if(e.type==='sink')cover(e,c=>{
      m[n+c]=Math.max(0,m[n+c]-amount*SIM_SUB);if(m[n+c]===0)m[4*n+c]=0
    })
    else if(e.type==='bed')cover(e,c=>{m[c]+=amount})
  }
  const stops=()=>{const s=new Map();for(const e of log)if(e.type==='stop'&&!s.has(e.of))s.set(e.of,e.tick);return s}
  const until=(e,s)=>Math.min(e.ticks<0?Infinity:e.tick+e.ticks,s.get(e.id)??Infinity)
  function one(){
    const s=stops()
    for(const e of log){
      if(e.tick>tick)break
      if(e.type!=='stop'&&tick<until(e,s))act(e)
    }
    const m=view()
    if(core)core.step(m.byteOffset,w,h,push,open?1:0)
    else stepCells(m,w,h,push,open)
    const now=view()
    for(let q=0;q<now[M];q++){
      const c=now[M+1+q*3],a=now[M+2+q*3]-1,b=now[M+3+q*3]-1,i=c%w
      met.push({tick,cell:c,x:region.origin[0]+(i+.5)*region.cell,z:region.origin[1]+((c-i)/w+.5)*region.cell,
        a,b,event:table?.meets(a,b)?.event??null})
    }
    tick++
  }
  const keep=()=>({tick,cells:view().slice(0,5*n),box:Array.from(view().subarray(B,B+4))})
  function restore(s){const m=view();m.set(s.cells);m.set(s.box,B);tick=s.tick}
  function run(target){
    if(target<=tick)return 0
    const from=tick
    while(tick<target){
      if(tick%stride===0&&snaps.at(-1)?.tick!==tick){
        snaps.push(keep())
        while(snaps.length>1&&snaps[1].tick<=tick-window)snaps.shift()
      }
      one()
    }
    const s=stops()
    log=log.filter(e=>e.type==='stop'?e.tick>tick-window||log.some(o=>o.id===e.of&&o!==e):until(e,s)>tick-window)
    give()
    return tick-from
  }
  // What the region shows: whole mm, the kind where there is at least one,
  // and the flow in mm a second.
  // Only cells that differ are written, and the region is told their
  // rectangle, so whoever reads it redoes no more than that.
  function give(){
    const m=view()
    let x0=w,z0=h,x1=-1,z1=-1
    for(let j=0,c=0;j<h;j++)for(let i=0;i<w;i++,c++){
      const d=m[n+c]>>4,k=d>0?m[4*n+c]:0
      let fx=0,fz=0
      if(d>0){
        const scale=cellMm*rate/(2*SIM_SUB*Math.max(d,20))
        fx=Math.max(-20000,Math.min(20000,Math.trunc(((i>0?m[2*n+c-1]:0)+m[2*n+c])*scale)))
        fz=Math.max(-20000,Math.min(20000,Math.trunc(((c>=w?m[3*n+c-w]:0)+m[3*n+c])*scale)))
      }
      if(region.bed[c]===m[c]&&region.depth[c]===d&&region.kind[c]===k&&region.flowX[c]===fx&&region.flowZ[c]===fz)continue
      region.bed[c]=m[c];region.depth[c]=d;region.kind[c]=k;region.flowX[c]=fx;region.flowZ[c]=fz
      if(i<x0)x0=i;if(i>x1)x1=i;if(j<z0)z0=j;if(j>z1)z1=j
    }
    if(x1>=x0)region.touch([x0,z0,x1+1,z1+1])
  }
  take()
  const api={
    region,rate,
    get tick(){return tick},
    get backend(){return core?'rust':'js'},
    // Run to the tick this many seconds in. Returns the ticks run. `most`:
    // run no more than this many ticks now and the rest in later calls,
    // so a frame after a long pause (a tab that was hidden, a slow load)
    // does not pay for all of the pause at once. The ticks are the same
    // ticks either way.
    step(time,most=Infinity){return run(Math.min(Math.floor(time*rate+1e-9),tick+most))},
    stepTo(target){return run(target)},
    // An event from the game:
    //   {type:'source', position:[x,z] or from/to, radius, amount (mm a
    //    tick on each cell), kind (name or index), ticks (how long; 1 when
    //    left out, -1 until stopped)}
    //   {type:'sink', ...} the same, taking away
    //   {type:'bed', ..., amount} raises (or, below 0, lowers) the ground:
    //    a wall of it parts the liquid
    //   {type:'stop', of: id} ends an event that runs on
    // with `tick` or `time` and an `id` that is the same on every machine
    // (events of one tick apply in order of id). One whose tick has passed
    // rewinds to the snapshot before it and runs forward again; returns
    // false when it is older than the window (it is then applied at the
    // oldest tick still held).
    apply(event){
      if(!TYPES.includes(event?.type))throw TypeError('liquid sim: unknown event')
      for(const k of ['position','from','to'])if(event[k]!==undefined&&!(Array.isArray(event[k])&&event[k].length===2&&event[k].every(Number.isFinite)))
        throw TypeError(`liquid sim: ${k} must be two finite numbers`)
      if(event.type!=='stop'&&!event.position&&!(event.from&&event.to))throw TypeError('liquid sim: an event needs a position, or from and to')
      const e={...event,tick:Number.isInteger(event.tick)?event.tick:Math.floor((event.time??tick/rate)*rate+1e-9),
        ticks:event.ticks??1,id:event.id??order,order:order++}
      delete e.time
      if(e.type==='source'&&e.kind!==undefined)e.kind=kindOf(e.kind)-1
      let inTime=true
      const now=tick
      if(e.tick<now){
        let s=null
        for(const snap of snaps)if(snap.tick<=e.tick)s=snap
        if(!s){s=snaps[0];inTime=false;e.tick=s?s.tick:now}
        if(s){restore(s);snaps=snaps.filter(q=>q.tick<s.tick);met=met.filter(q=>q.tick<s.tick)}
      }
      log.push(e)
      log.sort((a,b)=>a.tick-b.tick||a.id-b.id||a.order-b.order)
      run(now)
      return inTime
    },
    source(e){return api.apply({...e,type:'source'})},
    sink(e){return api.apply({...e,type:'sink'})},
    raise(e){return api.apply({...e,type:'bed'})},
    stop(of,e={}){return api.apply({...e,of,type:'stop'})},
    // Where two liquids met since the last call: {tick, x, z, a, b (liquid
    // indices), event (the table's name for it, 'steam' for lava and water)}.
    // At most 256 a tick are kept. For sound, steam and sparks.
    meetings(){const out=met;met=[];return out},
    // All the liquid there is, in mm summed over cells.
    total(){const m=view();let s=0;for(let c=0;c<n;c++)s+=m[n+c];return s/SIM_SUB},
    // A number that differs when two machines' cells differ.
    hash(){const m=view();return fnv(new Uint8Array(m.buffer,m.byteOffset,5*n*4),tick)},
    // Everything needed to carry on from here on another machine.
    getState(){
      const m=view()
      const head=new TextEncoder().encode(JSON.stringify({tick,size:[w,h],rate,gain,drag,open,box:Array.from(m.subarray(B,B+4)),events:log}))
      const cells=m.slice(0,5*n),part=packWords(new Uint16Array(cells.buffer))
      const pad=(4-head.length%4)%4,bytes=new Uint8Array(12+head.length+pad+part.byteLength)
      new Uint32Array(bytes.buffer,0,3).set([MAGIC,head.length,part.length])
      bytes.set(head,12);bytes.set(new Uint8Array(part.buffer),12+head.length+pad)
      return bytes.buffer
    },
    setState(buffer){
      const words=new Uint32Array(buffer,0,3)
      if(words[0]!==MAGIC)throw TypeError('liquid sim: not a liquid state')
      const head=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,12,words[1])))
      if(head.size.join()!==[w,h].join()||head.rate!==rate||head.gain!==gain||(head.drag??0)!==drag||head.open!==open)throw RangeError('liquid sim: state is for another grid or other settings')
      const o=12+words[1]+(4-words[1]%4)%4,cells=new Int32Array(5*n)
      unpackWords(new Uint16Array(buffer.slice(o,o+words[2]*2)),new Uint16Array(cells.buffer))
      const m=view();m.set(cells);m.set(head.box,B)
      tick=head.tick;log=head.events;snaps=[];met=[];order=log.length
      give()
      return api
    }
  }
  return api
}
