// Which cluster pages to hold. Bookkeeping only: the caller supplies
// `fetchPage(page, priority)` (a promise of the decoded words),
// `install(id, words)` (false when the pool cannot fit it) and
// `evict(id)`. Sizes are in pool words.
//
// Requests come from the GPU (gpu-scene.js `feedback`): per page, how far
// off the view's stand-in is. A request touches the page and every page
// it needs (`deps`: all of them, see pageNeeds in dag.js), so those are
// never older than the page that needs them, and are worth more. When the pool is full a page makes room
// by evicting what is no longer asked for, then what is worth under half
// of it. Correctness does not depend on the order: residentErrors clamps
// any resident set to a closed cut.
export function pageStreamer({budget,fetchPage,install,evict,grace=8,maxPending=8,maxAttempts=3}){
  if(!Number.isSafeInteger(maxAttempts)||maxAttempts<1)throw RangeError('Invalid page attempt limit')
  const pages=[],queue=[],inflight=new Set()
  // State 0 absent, 1 loading, 2 installed, 3 failed for this package.
  let tick=0,resident=0,pending=0,pendingCount=0
  const stats={requested:0,installed:0,evicted:0,dropped:0,failed:0,refused:0,exhausted:0,lastFailure:null}
  // Pages of one mesh as returned by addMesh. Pinned pages load at once
  // and are never evicted; the coarsest page of a mesh must be one.
  function add(list,pinned=[0]){
    const first=pages.length
    list.forEach((p,i)=>{
      if(p.id!==first+i)throw Error('Pages must be added in id order')
      pages.push({id:p.id,words:p.words,deps:p.deps,job:p.job,state:0,attempts:0,wanted:-1,priority:0,pinned:pinned.includes(i)})
    })
    for(const i of pinned)start(pages[first+i],Infinity)
  }
  function start(page,priority){
    page.state=1
    pending+=page.words;pendingCount++
    stats.requested++
    async function load(){
      let stage='fetch'
      try{
        const words=await fetchPage(page,priority)
        stage='install'
        arrive(page,words)
        if(page.state===2)page.attempts=0
        else if(page.pinned)throw Error('Cannot fit required page')
        // An ordinary refusal is temporary backpressure in streaming
        // mode. The strict full load below bounds repeated refusals.
      }catch(error){
        stats.failed++
        const reason=String(error?.message??error)
        page.failure={id:page.id,pinned:page.pinned,stage,reason,attempts:++page.attempts}
        stats.lastFailure=page.failure
        page.state=page.attempts>=maxAttempts?3:0
        if(page.state===3){
          stats.exhausted++
          if(!page.pinned)console.warn('Keeping coarser geometry after page failure',page.failure)
        }
      }finally{
        pending-=page.words;pendingCount--
      }
    }
    const task=load()
    inflight.add(task)
    task.then(()=>inflight.delete(task))
  }
  async function idle(){
    while(inflight.size)await Promise.all(inflight)
  }
  // Strict initial and offline loads. Never advertise a drawable mesh
  // without its root or wait for an impossible fully resident cut.
  async function requirePages(pinnedOnly=false){
    const required=pages.filter(p=>!pinnedOnly||p.pinned)
    if(required.reduce((n,p)=>n+p.words,0)>budget)throw RangeError('Required pages exceed pool budget')
    const requests=new Uint32Array(pages.length)
    for(const p of required)requests[p.id]=1
    let stalled=0
    await idle()
    for(;;){
      const failed=required.find(p=>p.state===3)
      if(failed){
        const f=failed.failure
        throw Error((f.pinned?'Pinned page ':'Page ')+f.id+' failed during '+f.stage+' after '+f.attempts+' attempts: '+f.reason)
      }
      const missing=required.find(p=>p.state!==2)
      if(!missing)return
      if(stalled>=maxAttempts)throw Error('Cannot install page '+missing.id+' in the available pool')
      const before=resident
      want(requests)
      await idle()
      stalled=resident>before?0:stalled+1
    }
  }
  // What a resident page is worth now: its last request while that is
  // recent, nothing once the view has stopped asking.
  const worth=p=>p.wanted>tick-grace?p.priority:0
  // Cheapest first, then least recently wanted, then finest. Only pages
  // worth less than `limit` may go.
  function evictOne(keep,limit){
    let best=null
    for(const p of pages){
      if(p.state!==2||p.pinned||p===keep||worth(p)>=limit)continue
      if(!best||worth(p)<worth(best)||worth(p)===worth(best)&&(p.wanted<best.wanted||p.wanted===best.wanted&&p.id>best.id))best=p
    }
    if(!best)return false
    evict(best.id)
    best.state=0
    resident-=best.words
    stats.evicted++
    return true
  }
  function arrive(page,words){
    // A page displaces only what is worth under half of it, so two pages
    // of similar value never take turns.
    const limit=page.pinned?Infinity:Math.max(page.priority/2,Number.MIN_VALUE)
    for(;;){
      if((resident+page.words<=budget||page.pinned)&&install(page.id,words)){
        page.state=2
        resident+=page.words
        stats.installed++
        return
      }
      if(!evictOne(page,limit))break
    }
    page.state=0
    stats.dropped++
  }
  function touch(page,priority,direct){
    if(page.wanted!==tick||page.priority<priority){
      page.wanted=tick
      page.priority=priority
      if(page.state===0)queue.push(page)
    }
    // `deps` is everything the page needs, already transitive.
    if(direct)for(const d of page.deps)touch(pages[d],priority+1,false)
  }
  // `requests[id]` is the priority of page id, 0 for not wanted.
  function want(requests){
    tick++
    queue.length=0
    for(let id=0;id<requests.length&&id<pages.length;id++)if(requests[id])touch(pages[id],requests[id],true)
    // Requests in order of need. Each may count on the free room and on
    // resident pages worth under half of it, cheapest first; what an
    // earlier request counted on is spent.
    queue.sort((a,b)=>b.priority-a.priority||a.id-b.id)
    const victims=pages.filter(p=>p.state===2&&!p.pinned).sort((a,b)=>worth(a)-worth(b))
    let room=budget-resident-pending,spent=0,last=null
    for(const page of queue){
      if(page===last||page.state!==0)continue
      last=page
      if(pendingCount>=maxPending)break
      let have=room,take=spent
      while(have<page.words&&take<victims.length&&worth(victims[take])<page.priority/2)have+=victims[take++].words
      if(have<page.words){stats.refused++;continue}
      room=have-page.words
      spent=take
      start(page,page.priority)
    }
  }
  return {add,want,stats,idle,requirePages,
    failures:()=>pages.filter(p=>p.state===3).map(p=>({...p.failure})),
    get resident(){return resident},get pending(){return pendingCount},get tick(){return tick},
    state:id=>pages[id].state,count:()=>pages.length,
    // For tools: [state, ticks since wanted, priority, words, pinned] per page.
    dump:()=>pages.map(p=>[p.state,tick-p.wanted,p.priority,p.words,+p.pinned])}
}

// The page requests of one view that is cut once and whose picture is
// then kept (a sun under a cached shadow page). While the picture is kept
// the requests stay what the view wants; and only a page among them, or
// one such a page needs, can change what the cut draws: a page the cut
// did not ask for holds clusters finer than it draws or outside its
// frustum, and clamps no group above what it draws (pageNeeds lists every
// page whose absence would). `deps(id)`: the pages page `id` needs.
// Until `take` has seen the requests of the last cut, every page matters.
export function heldRequests(deps){
  let relevant=null
  return {
    cut(){relevant=null},
    take(want){
      relevant=new Uint8Array(want.length)
      for(let p=0;p<want.length;p++)if(want[p]){relevant[p]=1;for(const d of deps(p)??[])relevant[d]=1}
    },
    matters:id=>!relevant||!!relevant[id],
    get known(){return !!relevant}}
}
