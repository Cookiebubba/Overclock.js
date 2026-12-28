// The last ticks of a world, to go back to: for multiplayer, where a push of
// another player arrives after the tick it belongs to.
//
//   const past=createHistory(sim,{ticks:60})
//   sim.step();past.note()            // after every tick
//   past.back(sim.tick-7)             // the world is what it was then
//   while(sim.tick<now){..;sim.step();past.note()}
//
// Only what a tick changed is kept: the old content of every block of 4 KB
// that is different now. Going back puts them in again, newest first. So it
// is with what lies beside the memory (ledger.js).
import {LONGEST} from './sim.js'

export function createHistory(sim,{ticks=60}={}){
  if(!(ticks>=1&&ticks<=LONGEST))throw RangeError(`A history can be 1 to ${LONGEST} ticks long, not ${ticks}`)
  const {core}=sim,{x}=core
  // Each: the tick the world was at before, and what to put in to be there.
  const steps=[],spare=[],{ledger}=sim
  // line, done: where in the ledger that is, and in what rescue.js writes down.
  let block=0,marks=null,copy=null,at=-1,line=0,done=0,life=0

  function look(){
    const from=x.px_marks(0),head=x.px_head(),{u32,u64}=core
    return {block:u32[head>>2],marks:u64.subarray(from>>3,(from>>3)+u32[(head>>2)+1])}
  }
  // Begins anew with the world as it is.
  function start(){
    const now=look(),{u8}=core
    steps.length=0;block=now.block;marks=now.marks.slice();at=sim.tick
    line=ledger.keep();done=core.line;life=ledger.life
    copy=new Uint8Array(marks.length*block)
    for(let i=0;i<marks.length;i++)if(marks[i])copy.set(u8.subarray(i*block,(i+1)*block),i*block)
  }

  function note(){
    // After a world was loaded the ticks before that are not its own.
    if(!copy||life!==ledger.life)return start()
    const now=look(),{u8}=core
    // The memory has outgrown its blocks: they are larger now.
    if(now.block!==block)return start()
    if(now.marks.length>marks.length){
      const more=new BigUint64Array(now.marks.length);more.set(marks);marks=more
      const larger=new Uint8Array(marks.length*block);larger.set(copy);copy=larger
    }
    let count=0
    for(let i=0;i<now.marks.length;i++)if(now.marks[i]!==marks[i])count++
    let step=steps.length>=ticks?steps.shift():spare.pop()
    if(!step||step.bytes.length<count*block)step={bytes:new Uint8Array(Math.ceil(count*1.25)*block),which:new Uint32Array(Math.ceil(count*1.25)),marks:new BigUint64Array(Math.ceil(count*1.25)),count:0,tick:0}
    step.count=0;step.tick=at;step.line=line;step.done=done
    for(let i=0;i<now.marks.length;i++){
      if(now.marks[i]===marks[i])continue
      const k=step.count++,start=i*block
      step.which[k]=i;step.marks[k]=marks[i]
      if(marks[i])step.bytes.set(copy.subarray(start,start+block),k*block)
      if(now.marks[i])copy.set(u8.subarray(start,start+block),start)
      marks[i]=now.marks[i]
    }
    steps.push(step);at=sim.tick;line=ledger.line;done=core.line
    ledger.forget(steps[0].line)
  }

  // Makes the world what it was after that tick. Whatever happened since the
  // last note is gone too.
  function back(tick){
    if(!copy||life!==ledger.life||tick>at||tick<(steps[0]?.tick??at))throw RangeError(`Tick ${tick} is not in the history (${steps[0]?.tick??at} to ${at})`)
    const {u8}=core,first=core.u32[(x.px_head()>>2)+2],changed=new Set(),clear=core.unmarked(false)
    while(at>tick){
      const step=steps.pop()
      for(let k=0;k<step.count;k++){
        const i=step.which[k]
        marks[i]=step.marks[k];changed.add(i)
        if(marks[i])copy.set(step.bytes.subarray(k*block,(k+1)*block),i*block)
      }
      at=step.tick;line=step.line;done=step.done;spare.push(step)
    }
    ledger.back(line);sim.refresh()
    // And what the world did since the last note.
    const now=look()
    for(let i=0;i<now.marks.length;i++)if(now.marks[i]!==(marks[i]??0n))changed.add(i)
    for(const i of changed){
      const start=Math.max(i*block,first),end=(i+1)*block
      if(marks[i])u8.set(copy.subarray(i*block,end),i*block)
      else u8.fill(0,start,end)
    }
    clear(block,i=>!marks[i])
    core.back(done)
  }
  return {note,back,start,
    get from(){return steps[0]?.tick??at},get to(){return at},
    get bytes(){return (copy?.length??0)+[...steps,...spare].reduce((n,s)=>n+s.bytes.length,0)}}
}
