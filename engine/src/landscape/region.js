import {answersOf} from '../kept-answers.js'

// A moving circle of world-space pages, independent of the camera's
// heading. Applications (e.g. a forest) supply the page contents. The
// closest pages have first call on the free workers even after a jump.
// If the first view is held until settled, the caller may supply
// loadBatch and an initialBatch limit to keep workers busy while the
// main thread is building other assets. After a move, use singles
// unless the source also supports short batches on the move.
// waits: the loader takes a request before it has answered the last one.
// A height-aware loader receives a vertical interval and returns
// {low,high,value}. It can omit value only for a disjoint page.
//
// Before its first picture a page builds other things for seconds, and a
// worker whose answer it does not take stands idle. A region made between
// holdFirstView() and the call of what that returns gives its workers all
// they have to do at once, until its first circle is complete or left.
const AHEAD=64
let held=0
export function holdFirstView(){
  let on=true
  held++
  return ()=>{if(on)held--;on=false}
}
// A smaller centreStep trades more frequent queue updates for a
// tighter loading and retention margin without changing page contents.
// A height-aware loader receives a vertical interval and returns
// {low,high,value}. It can omit value only for a disjoint page.
export function pageRegion({size,radius,extent,centreStep=size,includePage,workers=4,load,dispose,loadBatch,initialBatch=1,streamBatch=1,heightAware=false,waits=false}){
  if(![size,radius,extent,centreStep].every(v=>Number.isFinite(v)&&v>0)||centreStep>size||
     !Number.isSafeInteger(Math.ceil(extent/centreStep))||includePage!==undefined&&typeof includePage!=='function'||
     !Number.isInteger(workers)||workers<1||workers>64||typeof load!=='function'||typeof heightAware!=='boolean'||
     ![initialBatch,streamBatch].every(n=>Number.isSafeInteger(n)&&n>0&&(n===1||typeof loadBatch==='function'))||
     Math.min(extent,radius)/size>512)
    throw RangeError('Invalid page region')
  const resident=new Map(),busy=new Map(),changes=new Map()
  const heights=heightAware?new Map():null
  let deferred=0,cy
  let queue=[],head=0,batch=1,cx,cz,requested=0,dispatches=0,evicted=0,loaded=0,discarded=0,error,closed=false
  const distance=(x,z,a=cx,b=cz)=>{
    const dx=Math.max(0,Math.abs((x+.5)*size-a)-size*.5)
    const dz=Math.max(0,Math.abs((z+.5)*size-b)-size*.5)
    return dx*dx+dz*dz
  }
  // Whole-page tracking snaps to a grid. Finer tracking can travel one
  // step from its last centre in any direction before planning again.
  // Both margins enclose the actual loading radius throughout the move.
  const moving=centreStep<size
  const snap=v=>Math.round(v/centreStep)*centreStep
  const limit=(radius+centreStep*(moving?1:.71))**2,retain=(radius+2*centreStep)**2
  // Allow half a step for height rounding. Keep that extra lead on
  // descents too, where several pages often come into reach together.
  function band(d,outer=limit){
    const dy=Math.sqrt(Math.max(0,outer-d))+centreStep*.5
    return [cy-dy,cy+dy]
  }
  const order=(a,b)=>a.d-b.d||a.x-b.x||a.z-b.z
  const separate=({low,high},[a,b])=>low>b||high<a
  function fail(e){
    if(closed)return
    error??=e instanceof Error?e:Error(String(e))
  }
  // A place for each request that a worker may have. Once the first circle
  // is there one place each is left, so that the closest pages of a new one
  // have first call.
  const ahead=held&&waits?AHEAD:1
  const free=Array.from({length:workers*ahead},(_,i)=>i%workers),places=new Uint32Array(workers).fill(ahead)
  let first=ahead>1
  const back=slot=>{if(first||places[slot]===1)free.push(slot);else places[slot]--}
  function calm(){
    if(!first)return
    first=false
    for(const slot of free.splice(0))back(slot)
  }
  function accept(p,data){
    busy.delete(p.key)
    const d=distance(p.x,p.z)
    if(d<=limit){
      if(heights){
        const {low,high,value}=data
        if(!Number.isFinite(low)||!Number.isFinite(high)||low>high||
           value==null&&!separate(data,p.band))throw Error('Invalid page height interval')
        heights.set(p.key,{x:p.x,z:p.z,low,high})
        if(separate(data,band(d))){deferred++;return}
        if(value==null){
          // A climb while the heights were in flight made this page
          // relevant. Reissue with the new interval even at rest.
          let at=head
          const retry={x:p.x,z:p.z,key:p.key,d}
          while(at<queue.length&&order(queue[at],retry)<0)at++
          queue.splice(at,0,retry)
          return
        }
        p.low=low;p.high=high
        data=value
      }
      p.data=data
      resident.set(p.key,p)
      changes.set(p.key,p)
      loaded++
    }else discarded++
  }
  function pump(){
    while(head<queue.length&&free.length&&!closed&&!error){
      // Taper the batches as work runs out. Never hold back the last
      // pages for one worker when the others could help.
      const count=Math.min(batch,Math.ceil((queue.length-head)/workers))
      const slot=free.pop(),p=queue[head]
      const group=count>1?queue.slice(head,head+count):null
      head+=count
      if(group)for(const item of group)busy.set(item.key,item)
      else busy.set(p.key,p)
      try{
        dispatches++
        if(heights){
          if(group)for(const item of group)item.band=band(item.d)
          else p.band=band(p.d)
        }
        const task=group?loadBatch(group,slot):load(p.x,p.z,slot,p.band)
        Promise.resolve(task).then(data=>{
          if(closed||error)return
          back(slot)
          if(group){
            if(!Array.isArray(data)||data.length!==count)throw Error('Incomplete page batch')
            for(let i=0;i<count;i++)accept(group[i],data[i])
          }else accept(p,data)
          pump()
          if(!busy.size&&head===queue.length)calm()
        }).catch(fail)
      }catch(e){fail(e)}
    }
  }
  function update(x,z,y){
    if(closed)throw Error('Closed page region')
    if(error)throw error
    if(!Number.isFinite(x)||!Number.isFinite(z)||Math.abs(x)>extent||Math.abs(z)>extent||heights&&!Number.isFinite(y))
      throw RangeError('Outside page region')
    if(moving){
      if(cx!==undefined){
        const dx=x-cx,dz=z-cz,dy=heights?y-cy:0
        const travel=Math.hypot(dx,dy,dz)
        if(travel<=centreStep)return
        // Put half the spare step ahead along the move to group
        // requests. Leave room for an immediate reversal. Start
        // exactly at the eye after a cut or a large jump.
        if(travel<2*centreStep){
          const scale=centreStep*.5/travel
          x=Math.max(-extent,Math.min(extent,x+dx*scale))
          z=Math.max(-extent,Math.min(extent,z+dz*scale))
          if(heights)y+=dy*scale
        }
      }
    }else{
      x=snap(x);z=snap(z)
      if(heights)y=snap(y)
      if(cx===x&&cz===z&&(!heights||cy===y))return
    }
    // (Handed out all at once, small batches share the work out evenly.)
    batch=cx!==undefined?streamBatch:first&&workers>1?Math.ceil(initialBatch/8):initialBatch
    if(cx!==undefined)calm()
    cx=x;cz=z;cy=heights?y:undefined
    if(heights)for(const [key,p] of heights)if(distance(p.x,p.z)>retain)heights.delete(key)
    for(const [key,p] of resident){
      const d=distance(p.x,p.z)
      if(d<=retain&&(!heights||!separate(heights.get(key),band(d,retain))))continue
      resident.delete(key)
      changes.set(key,{key,x:p.x,z:p.z,removed:true})
      evicted++
    }
    queue=[];head=0;requested=0
    const end=Math.ceil(extent/size)-1,r=Math.sqrt(limit)
    for(let j=Math.max(-end-1,Math.ceil((cz-r)/size)-1);j<=Math.min(end,Math.floor((cz+r)/size));j++)
      for(let i=Math.max(-end-1,Math.ceil((cx-r)/size)-1);i<=Math.min(end,Math.floor((cx+r)/size));i++){
        const d=distance(i,j)
        if(d>limit)continue
        const key=i+','+j
        const known=heights?.get(key)
        if(known&&separate(known,band(d)))continue
        // A parent stream may already know this page cannot contribute.
        // Only skip a request on conclusive information, never a guess.
        if(includePage&&!includePage(key,heights?band(d):null))continue
        requested++
        if(!resident.has(key)&&!busy.has(key))queue.push({key,x:i,z:j,d})
      }
    queue.sort(order)
    pump()
    if(error)throw error
  }
  return {update,resident,
    // Count missing page rectangles near the actual eye. The queue
    // also contains a margin beyond it, and a busy page may already
    // be stale. An optional predicate can check known page heights
    // against the squared horizontal distance without scanning residents.
    pendingWithin(x,z,reach,include){
      if(![x,z,reach].every(Number.isFinite)||reach<0)throw RangeError('Invalid page query')
      const r2=reach*reach
      function inside(p){
        const d=distance(p.x,p.z,x,z)
        return d<=r2&&(!include||include(p.key,d))
      }
      let count=0
      for(let i=head;i<queue.length;i++){
        if(inside(queue[i]))count++
      }
      for(const p of busy.values())
        if(distance(p.x,p.z)<=limit&&inside(p))count++
      return count
    },
    // A single notification per changed page between renders, even if
    // the caller is stalled and a page arrives then falls out of range.
    flush(visit){
      if(error)throw error
      for(const p of changes.values())visit(p)
      changes.clear()
    },
    get settled(){
      if(error)throw error
      return !closed&&cx!==undefined&&!busy.size&&head===queue.length
    },
    stats:()=>({resident:resident.size,requested,dispatches,loaded,evicted,discarded,
      queued:queue.length-head,busy:busy.size,failed:!!error,...heights&&{heightPages:heights.size,deferred}}),
    dispose(){
      if(closed)return
      closed=true
      queue=[];head=0
      changes.clear();resident.clear();busy.clear();heights?.clear()
      dispose?.()
    }}
}

// Send the settings only with the first page a worker has to work out. A
// distant jump can reuse the same workers. Each answers its requests in their
// order, so it may have more than one of them waiting. What a run before this
// one wrote down (kept-answers.js) the worker only has to unpack.
export function pageWorkers(spawn,settings,input){
  // A mesh that reads another page at dispatch is not keyed by its coordinates alone.
  const pool=[],answers=input?null:answersOf(spawn,settings)
  function hire(){
    const worker=spawn(),waiting=[]
    worker.onerror=e=>{for(const {fail} of waiting.splice(0))fail(Error('Page worker failed. '+e.message))}
    worker.onmessage=({data})=>{
      const {ok,fail,note}=waiting.shift()
      if(data.error)fail(Error(data.error))
      else{
        if(data.pressed)note?.(data.pressed)
        ok(data.page)
      }
    }
    return {worker,waiting,told:false}
  }
  function request(slot,question,note=null){
    const one=pool[slot]??=hire()
    return new Promise((ok,fail)=>{
      one.waiting.push({ok,fail,note})
      if(question.kept)return one.worker.postMessage(question,[question.kept].flat().map(bytes=>bytes.buffer))
      const first=!one.told
      one.told=true
      one.worker.postMessage(first||note?{...question,...first&&settings,...note&&{keep:true}}:question)
    })
  }
  const place=({x,z,band})=>band?[x,z,band]:[x,z]
  const write=(at,{bytes,ms})=>answers.add(at,bytes,ms)
  return {waits:true,
    load(x,z,slot,band){
      if(input)return request(slot,{x,z,band,input:input(x,z)})
      const at=place({x,z,band}),kept=answers?.find(at)
      if(kept)return request(slot,{kept})
      return request(slot,band?{x,z,band}:{x,z},answers?.record?p=>write(at,p):null)
    },
    async loadBatch(items,slot){
      if(input)return request(slot,{pages:items.map(({x,z,band})=>[x,z,band,input(x,z)])})
      const pages=items.map(place),kept=pages.map(at=>answers?.find(at)??null),some=kept.filter(Boolean)
      if(!some.length)return request(slot,{pages},answers?.record?all=>all.forEach((p,i)=>write(pages[i],p)):null)
      const rest=pages.filter((_,i)=>!kept[i])
      const [found,made]=await Promise.all([request(slot,{kept:some}),rest.length?request(slot,{pages:rest}):[]])
      return kept.map(k=>(k?found:made).shift())
    },
    dispose(){for(const one of pool)one?.worker.terminate()}
  }
}
