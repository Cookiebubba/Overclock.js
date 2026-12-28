// What lets a world live on when the module it lives in gives up: because of a
// mistake in it, because a place became no number, because a processor added
// up wrongly. About once a second the world is copied, and every call that
// changes it is written down. When a call does not come back, the memory is
// made what it was at the copy, what was written down is done again, and then
// the call that failed. The same calls in the same order give the same world
// to the last bit, so whoever called never knows: it only took a moment longer.
//
// What fails again at the same place is no accident. A question is refused
// then, or a thing that could not be made, as if it had been a wrong one, and
// the world goes on without. A tick is cut into another number of small steps:
// what goes wrong does so for one constellation of a great many numbers, and
// not for the next one. If that does not help, the ticks before it are cut so
// too. And last of all what it fails for is found, and stopped where it is.
//
// The copy is the module's memory without the shapes, which nobody changes
// once they are made, and without what a tick only needs while it runs (heap.h
// in its source): 0.2 ms for 1000 things.
//
// What this cannot help with: a call that never ends, a browser that ends the
// page, and shapes that were overwritten.

const PAGE=65536,NONE=0,SHAPES=2,SCRATCH=3,LOOSE=2,ASLEEP=1
const names=list=>new Set(list.split(' ').map(n=>'px_'+n))
// Calls that change nothing. All others are written down.
const ASKS=names('answer awake bounds build cast contacts count drawn edges endedlist forms gait head held hitlist hits jointrow jointrows joints key link lost lostlist made marks '+
  'measure mind mindsize moves outline overlap pages pen plan question row rows squares state ticks touches touchlist uses walking wants windat winds')
// Those whose answer lies in the memory until the next one is asked.
const ANSWERS=names('bounds cast contacts drawn edges held key made measure outline overlap squares state walking wants windat winds')
// Those whose answer is used in later calls: it has to be the same again.
const NUMBERS=names('body walker join find hull mesh heights keep pack')
// Those that can take long, and which of their values are places in memory
// that was lent for them.
const LONG=names('hull mesh heights keep pack'),LENT={px_give:[0],px_hull:[0],px_mesh:[0,2,4],px_heights:[0,5],px_keep:[0,2],px_pack:[0],px_miss:[1]}

// It is time for a copy when it would take AGAIN ms to do once more what was
// done since the last one, or a hundred times as long as to copy, whichever is
// longer; after so many calls; or when so many bytes were given in lists. A
// longer list than BIG is not kept, only until its shape is made.
const AGAIN=50,SHARE=100,CALLS=20000,HELD=16*2**20,BIG=4*2**20
// And after a second. While all is at rest it can wait for so many ticks: with
// two copies that is not further back than shapes stay that nobody uses.
const LATEST=280
// So many ticks after one that failed are cut like the one that did not. Twice
// as many if it fails again in them, but never more than MOST.
const CAREFUL=30,MOST=600
// A world that fails so often in MOST ticks is given up.
const OFTEN=100
// Even what is done again can fail by accident: so often it is tried.
const TRIES=12
// When there was no memory for a copy, the next one is tried after so many ms.
const LATER=5000

const NOTHING=[]

// Puts bytes at a place in the module's memory. at: the place, or the call that
// says where it is: [name, ...what it is given].
export const putter=raw=>(at,bytes)=>{
  const to=typeof at==='number'?at:raw[at[0]](...at.slice(1))
  if(to)new Uint8Array(raw.memory.buffer).set(bytes,to)
  return 0
}

// raw: what the module gives. told: is given what happened, each time:
// {how, call, why, tick, ms, ticks, things}. how: 'same' it was an accident,
// nothing is different; 'other' the last `ticks` went another way than they
// had; 'stopped' these `things` were put to sleep where they are; 'refused'
// this call was not made. Gives the same functions, and what core.js needs
// beside them. null for a module that does not want this: one that checks
// itself.
export function createRescue(raw,told){
  if(!raw.px_uses||!raw.__stack_pointer)return null
  const {memory,__stack_pointer:stack}=raw,top=stack.value,uses=raw.px_uses(),first=top/PAGE,now=()=>performance.now()
  const view=()=>new Uint8Array(memory.buffer),put=putter(raw)
  // What was done since the older of the two copies, each: {f, name, given,
  // gave, lay: what lay in the places it reads}.
  const log=[],copies=[],buffers=[],areas=[],reads={},x={}
  // Since ever: ticks, ms and bytes. cut: so many lines are not in the log any
  // more, and from `sure` on it leads to what is there now. cost: ms that a copy
  // takes. lending: so many pieces of memory are lent, and those are no part of
  // a copy. big: a long list was among them. wait: until when there is no
  // memory for a copy.
  let steps=0,spent=0,held=0,cut=0,sure=0,cost=0,lending=0,big=false,wait=0,dead=null
  // Ticks that are not cut as they should be: [from, to, detail]. The ticks
  // that failed for certain, and what had to be stopped.
  const odd=[],failed=[],stopped=new Set()
  let careful=CAREFUL,lately=-Infinity,other=false,warned=0

  // The copy ------------------------------------------------------------------

  function copy(from){
    const u8=view(),runs=[]
    let size=0
    for(let p=first,start=0,n=u8.length/PAGE;p<=n;p++){
      const use=p<n?u8[uses+p]&7:NONE
      if(use!==NONE&&use!==SHAPES&&use!==SCRATCH)start||=p
      else if(start){runs.push(start*PAGE,p*PAGE);size+=(p-start)*PAGE;start=0}
    }
    const fits=buffers.findIndex(b=>b.length>=size&&b.length<=4*size),data=fits<0?new Uint8Array(Math.ceil(size*1.2)):buffers.splice(fits,1)[0]
    buffers.length=0
    let at=0
    for(let i=0;i<runs.length;i+=2){data.set(u8.subarray(runs[i],runs[i+1]),at);at+=runs[i+1]-runs[i]}
    return {from,runs,data,steps,spent,held,tick:raw.px_ticks()>>>0}
  }
  const drop=c=>{if(c)buffers.push(c.data)}
  function forget(){while(copies.length)drop(copies.pop());cut+=log.length;log.length=0}
  function save(){
    const began=now()
    if(copies.length>1)drop(copies.shift())
    // What lies before the older of the two is not needed any more.
    const before=copies[0]?.from??log.length
    log.splice(0,before);cut+=before
    for(const c of copies)c.from-=before
    try{copies.push(copy(log.length));wait=0}
    catch{forget();buffers.length=0;wait=began+LATER}
    big=false;cost=now()-began
  }
  // What is there now came from outside: a moment of the past, or another world
  // that was loaded (fresh). Nothing from before leads to it.
  function keep(fresh=false){
    forget();save()
    if(fresh){odd.length=failed.length=0;stopped.clear();lately=-Infinity}
  }
  // Somebody has made the world what it was at a line (history.js): what was
  // done since is not to be done again. No copy is needed for that.
  function back(line){
    const at=line-cut
    while(copies.length>1&&copies[copies.length-1].from>at)drop(copies.pop())
    if(line<=sure||!copies.length||copies[0].from>at)return keep()
    log.length=at
  }
  function restore({runs,data}){
    const u8=view(),n=u8.length/PAGE
    let at=0
    for(let i=0;i<runs.length;i+=2){u8.set(data.subarray(at,at+runs[i+1]-runs[i]),runs[i]);at+=runs[i+1]-runs[i]}
    // What was not in use then is empty, whatever has been there since.
    for(let p=first,start=0;p<=n;p++){
      if(p<n&&(u8[uses+p]&7)===NONE)start||=p
      else if(start){u8.fill(0,start*PAGE,p*PAGE);start=0}
    }
    // Nobody has come back from the call that failed.
    stack.value=top;lending=0
  }
  function due(){
    if(lending)return false
    const last=copies[copies.length-1]
    return last?spent-last.spent>Math.max(AGAIN,SHARE*cost)||held-last.held>HELD||log.length-last.from>CALLS:!wait||now()>wait
  }

  // Calls ---------------------------------------------------------------------

  // Puts bytes into the memory so that this too can be done again.
  function write(at,list){
    if(dead)throw dead
    if(due())save()
    if(list.byteLength>BIG)big=true
    else list=list.slice()
    const call={f:put,name:'write',given:[at,list],gave:0,lay:NOTHING}
    if(copies.length){log.push(call);held+=list.byteLength}
    // It may be a call that says where.
    try{put(at,list)}catch(e){revive(e,call)}
  }
  // These calls read what the host wrote at a place before.
  function area(at,bytes,...names){areas.push([at,bytes]);for(const n of names)(reads[n]??=[]).push([at,bytes])}
  const laid=list=>{const u8=view();return list.map(([at,bytes])=>[at,u8.slice(at,at+bytes)])}

  // The last question that was answered in the memory, and the last look at
  // all of it (px_marks): when the next call fails, that may not be read yet.
  const answered={f:null,a:0,given:null,line:0},looked={f:null,a:0,given:null,line:0}
  function asked(name,f){
    const kept=name==='px_marks'?looked:ANSWERS.has(name)?answered:null,again=(e,...given)=>{if(kept)kept.f=null;return revive(e,{f,name,given})}
    if(f.length===0)return ()=>{try{return f()}catch(e){return again(e)}}
    if(f.length===1)return kept?
      a=>{kept.f=f;kept.a=a;kept.given=null;kept.line=cut+log.length;try{return f(a)}catch(e){return again(e,a)}}:
      a=>{try{return f(a)}catch(e){return again(e,a)}}
    return (...given)=>{if(kept){kept.f=f;kept.given=given;kept.line=cut+log.length};try{return f(...given)}catch(e){return again(e,...given)}}
  }
  function changed(name,f){
    const own=reads[name]??=[],long=LONG.has(name)
    return (...given)=>{
      if(due())save()
      const call={f,name,given,gave:0,lay:own.length?laid(own):NOTHING},began=long?now():0
      if(copies.length)log.push(call)
      try{call.gave=f(...given)}catch(e){call.gave=revive(e,call)}
      if(long)spent+=now()-began
      if(name==='px_take'){if(call.gave)lending++}
      else if(name==='px_give'&&!--lending&&big)keep()
      return call.gave
    }
  }
  function step(dt,detail){
    const since=copies.length?steps-copies[copies.length-1].steps:0
    if(due()||!lending&&since>=1/dt-.5&&(x.px_awake()||since>=LATEST))save()
    const began=now(),given=[dt,small(x.px_ticks()>>>0,detail)],call={f:raw.px_step,name:'px_step',given,gave:0,lay:NOTHING,asked:detail}
    if(copies.length)log.push(call)
    steps++
    try{call.gave=raw.px_step(dt,given[1])}catch(e){call.gave=revive(e,call)}
    spent+=now()-began
    return call.gave
  }
  // Into how many small steps a tick is cut. The same tick always into as many,
  // also when it is played again.
  function small(tick,detail){
    for(let i=odd.length;i--;)if(tick>=odd[i][0]&&tick<odd[i][1])return odd[i][2]
    return detail
  }

  // Again ---------------------------------------------------------------------

  // What is in the last copy may have been wrong already. Once the world was
  // what it was at the older one there is no way back to the last: the shapes
  // that were made between them are gone.
  function older(){if(copies.length>1)drop(copies.pop())}
  // Makes the world what it was at the last copy, and does what stands in the
  // log from there on up to a line. From the line `since` on ticks are cut into
  // `detail` small steps. Gives 1 when all of it went as it had before, 2 when
  // something came out otherwise, and 0 when it failed or there are other
  // numbers now for the same things.
  function replay(to,since=Infinity,detail=0){
    const last=copies[copies.length-1],lent=new Map()
    let went=1
    try{
      restore(last)
      for(let i=last.from;i<to;i++){
        // Lent memory may lie elsewhere now.
        const {f,name,given,gave,lay}=log[i],places=lent.size&&(name==='write'?LENT.px_give:LENT[name])
        for(const [at,bytes] of lay)put(at,bytes)
        const is=name==='px_step'?f(given[0],i>=since?detail:given[1]):f(...places?given.map((v,k)=>places.includes(k)?lent.get(v)??v:v):given)
        if(name==='px_take'){if(is)lending++;if(is!==gave)lent.set(gave,is)}
        else if(name==='px_give')lending--
        else if(is!==gave&&!(is!==is&&gave!==gave)){if(NUMBERS.has(name))return 0;went=2}
      }
    }catch{return 0}
    return went
  }
  // What fails here once more: null.
  const tried=use=>{try{return use()}catch{return null}}
  const count=to=>{let n=0;for(let i=copies[copies.length-1].from;i<to;i++)n+=log[i].name==='px_step';return n}

  // A call has not come back. Gives what it would have given.
  function revive(error,call){
    if(dead)throw dead
    stack.value=top
    const began=now(),isStep=call.name==='px_step',end=log[log.length-1]===call?log.length-1:log.length,last=copies[copies.length-1],tick=last?last.tick+count(end):0
    // Whoever called may have written something for a later call, and not have
    // read an answer yet.
    const lay=laid(areas),putBack=()=>{
      for(const [at,bytes] of lay)put(at,bytes)
      for(const {f,a,given,line} of [looked,answered])if(f&&line===cut+end)given?f(...given):f(a)
    }
    if(last&&call.name!=='px_new'){
      // The same once more. It is no accident when it fails here again, twice,
      // or once if it just has been so.
      const enough=tick-lately<120?1:2
      let way=null,again=0
      for(let i=0;i<TRIES&&!way&&again<enough;i++){
        if(again||i>2)older()
        const went=replay(end),did=went&&tried(()=>{putBack();return {gave:call.f(...call.given)}})
        if(!did){again+=went>0;continue}
        // It is this that is right, not what was told before.
        if(went>1)other=true
        way={how:went>1?'other':'same',...did,...went>1&&{ticks:count(end)}}
      }
      if(!way&&again){
        lately=tick
        let there=0
        for(let i=0;i<TRIES&&!there;i++)there=replay(end)
        if(there)way=isStep?tried(()=>otherwise(call,end,tick)):{how:'refused',gave:0}
        if(way?.how==='refused')log.length=end
        if(way)tried(putBack)
      }
      if(way){
        const {gave,...rest}=way,what={call:call.name,why:error.message,tick:tick+isStep,...rest,ms:now()-began}
        // What anybody noted of the last ticks is not what they are now.
        if(way.how!=='same')sure=cut+log.length
        // The next time may be near.
        if((way.how!=='same'||copies.length<2)&&!lending)save()
        if(warned<20||!(warned%1000))console.warn(`The physics module failed and was brought back (${what.call}, ${what.how}, tick ${what.tick}, ${what.ms.toFixed(1)} ms): ${error.stack??error.message}`)
        warned++;told(what)
        return gave
      }
    }
    dead=Object.assign(Error(error.message),{stopped:true,cause:error})
    for(const name in x)x[name]=()=>{throw dead}
    forget();buffers.length=0
    throw dead
  }

  // A tick that fails for certain, with the world as it is before it.
  function otherwise(call,end,tick){
    const here=copy(0),[dt,used]=call.given,{asked}=call
    const others=[asked+1,asked-1,asked,asked*2,asked+3,asked+5].filter(d=>d>0&&d!==used)
    const step=detail=>({gave:raw.px_step(dt,detail)})
    while(failed.length&&failed[0]<tick-MOST)failed.shift()
    careful=failed.length&&tick-failed[failed.length-1]<=careful?Math.min(MOST,careful*2):CAREFUL
    failed.push(tick)
    if(failed.length>OFTEN)return null
    while(odd.length&&odd[0][1]<tick-4*MOST)odd.shift()

    // In another number of small steps.
    for(const detail of others){
      const went=tried(()=>{restore(here);return step(detail)})
      if(!went)continue
      call.given=[dt,detail];odd.push([tick,tick+careful,detail]);drop(here)
      return {how:'other',...went,ticks:1}
    }
    // The ticks before it too. Something may have fallen out of the world then
    // at another tick than was told: sim.js looks after that.
    older()
    const lines=[];for(let i=end;i-->copies[0].from;)if(log[i].name==='px_step')lines.push(i)
    for(const n of new Set([4,16,64,Infinity].map(n=>Math.min(n,lines.length))))for(const detail of n?others.slice(0,2):[]){
      const since=lines[n-1],went=tried(()=>replay(end,since,detail)?step(detail):null)
      if(!went)continue
      for(let i=since;i<=end;i++)if(log[i].name==='px_step')log[i].given=[dt,detail]
      odd.push([tick-n,tick+careful,detail]);other=true;drop(here)
      return {how:'other',...went,ticks:n+1}
    }
    // Which is it that it fails for? All that move by themselves are put to
    // sleep, and then of those with which it goes on always only half.
    const rest=refs=>refs.length?tried(()=>{restore(here);for(const ref of refs)raw.px_set(ref,ASLEEP,0);return step(used)}):null
    restore(here)
    const awake=[],isAwake=ref=>{const o=raw.px_state(ref)>>2,b=memory.buffer;return new Int32Array(b,o*4+80,1)[0]===LOOSE&&new Uint32Array(b,o*4+84,1)[0]}
    for(let i=1,n=raw.px_rows();i<n;i++){const ref=raw.px_row(i)>>>0;if(ref&&isAwake(ref))awake.push(ref)}
    let things=awake.filter(ref=>stopped.has(ref)),went=rest(things)
    if(!went){
      went=rest(things=awake)
      while(went&&things.length>1){
        const half=things.length>>1,part=[things.slice(0,half),things.slice(half)].find(rest)
        if(!part)break
        things=part
      }
      if(went)went=rest(things)
    }
    drop(here)
    if(!went)return null
    for(const ref of things)stopped.add(ref)
    log.splice(end,0,...things.map(ref=>({f:raw.px_set,name:'px_set',given:[ref,ASLEEP,0],gave:1,lay:NOTHING})))
    return {how:'stopped',...went,things}
  }

  for(const [name,f] of Object.entries(raw))if(name.startsWith('px_'))x[name]=ASKS.has(name)?asked(name,f):name==='px_step'?step:changed(name,f)
  return {x,write,area,keep,back,get line(){return cut+log.length},
    // Whether what was told of the last ticks is not so any more. Asked once.
    get other(){const was=other;other=false;return was},
    get bytes(){return [...copies.map(c=>c.data),...buffers].reduce((n,b)=>n+b.length,0)}}
}
