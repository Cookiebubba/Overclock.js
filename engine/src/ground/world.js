import {block} from './bed.js'
import {contact,contactExtent,touch} from './contact.js'
import {range} from './materials.js'
import {key,tile,sparsePages} from './pages.js'
import {settle} from './settle.js'
import {climate} from './climate.js'
import {worldWeather} from './world-weather.js'

// Infinite procedural ground. Neither looking at an area nor the passage
// of time there allocates a simulation. Each impact spans one continuous
// rectangle, so its mass and pressure are never repeated at page edges.
export function createGroundWorld(options={}){
  const {rate=10,budgetMs=1,store=new Map()}=options
  range(rate,'rate',1,120)
  range(budgetMs,'budget',0,1000)
  const pages=sparsePages(options,store),{model}=pages
  const {cell,seed}=model,queue=new Map()
  let weather=options.weather?climate(options.weather):null
  let active=new Map(),tick=0,job=null,version=0
  // Slow creep gets its own time slots. Changing one spot must not sort
  // or examine every other track that is slowly filling back in.
  const fill=Math.max(model.primary.m.fill,model.snow.m.fill)
  const period=Math.max(1,Math.floor(Math.min(10,.15/fill)*rate))
  const timers=new Map()
  let waiting=0
  const views=new Set()
  // A camera can own any number of cheap terrain windows. Initial lookup
  // walks the smaller of the archive and the visible extent. Later edits
  // only invalidate a window they intersect.
  function region(x,z,side,length=side,track=false){
    const left=tile(x),top=tile(z),right=tile(x+side),bottom=tile(z+length)
    const visible=new Set(),changed=track?new Set():null
    const view={revision:0,layout:0,climate:0,dispose:()=>views.delete(view),
      notify(id){
        const [i,j]=id.split(',').map(Number)
        if(i<left||i>right||j<top||j>bottom)return
        if(store.has(id)!==visible.has(id))view.layout++
        if(store.has(id))visible.add(id)
        else visible.delete(id)
        changed?.add(id)
        view.revision++
      },
      get changedPages(){return changed?.size??0},
      eachChange(add){
        for(const id of changed){
          const [i,j]=id.split(',').map(Number)
          add(i*block,j*block,store.get(id))
        }
      },
      drain(add){
        if(add)view.eachChange(add)
        changed.clear()
      },
      eachPage(add){
        for(const id of visible){
          const [i,j]=id.split(',').map(Number)
          add(i*block,j*block,store.get(id))
        }
      }}
    if(store.size<(right-left+1)*(bottom-top+1)){
      for(const id of store.keys())view.notify(id)
    }else for(let j=top;j<=bottom;j++)for(let i=left;i<=right;i++){
      const id=key(i,j)
      if(store.has(id))view.notify(id)
    }
    views.add(view)
    return view
  }
  const next=()=>tick+(job?2:1)
  function send(input,at=input.tick??next()){
    if(!Number.isSafeInteger(at)||at<next())throw RangeError('Late ground message')
    if(input.type==='weather'){
      const message=climate(input)
      if(!queue.has(at))queue.set(at,[])
      queue.get(at).push({message})
      return {tick:at,...message,wind:[...message.wind]}
    }
    const message=contact(input)
    const {reach}=contactExtent(model.primary,cell,message)
    range(Math.max(Math.abs(message.x),Math.abs(message.z))+reach,'world bounds',0,1e7)
    const radius=Math.ceil(reach/cell)+1
    if(radius>511)throw RangeError('Ground tool exceeds 1023 samples across')
    if(!queue.has(at))queue.set(at,[])
    queue.get(at).push({message,radius})
    return {tick:at,...message}
  }

  function* step(){
    const tx=pages.transaction(),pending=new Map(),results=[]
    function wake(i,j,priority=2){
      const id=key(i,j),prior=pending.get(id)
      if(!prior)pending.set(id,[i,j,priority])
      else prior[2]=Math.max(priority,prior[2])
    }
    const messages=queue.get(tick+1)??[]
    for(const {message} of messages)if(message.type==='weather')weather=message
    const air=weather?yield* worldWeather(pages,store,tx,weather,1/rate,tick+1,wake):model
    function apply(b){
      for(const k of ['base','snow']){
        b[k].wet=air[k].wet
        b[k].ice=air[k].ice
      }
    }
    const slot=(tick+1)%period,due=timers.get(slot)
    if(active.size||due){
      // Only the upper-left owner evaluates an edge. One extra row and
      // column provide its neighbours, also at negative coordinates.
      const b=tx.scratch(block+1,block+1)
      apply(b)
      b.period=period
      const ordered=[...active.values()]
      if(due)for(const task of due.values())ordered.push(task)
      ordered.sort(([x,z],[u,v])=>z-v||x-u)
      if(tick%2===0)ordered.reverse()
      for(const [i,j,priority] of ordered){
        const phase=i+5*j
        yield* tx.load(b,i*block,j*block)
        b.awake[0]=priority
        yield* settle(b,tick+1,1/rate,phase)
        if(b.dirty.some(Boolean))yield* tx.flush(b,wake,Math.max(1,...b.awake))
        else if(b.awake[0])wake(i,j,b.awake[0])
        yield
      }
    }
    for(const {message:m,radius:r} of messages){
      if(m.type==='weather')continue
      const b=tx.scratch(2*r+1,2*r+1)
      apply(b)
      yield* tx.load(b,Math.round(m.x/cell)-r,Math.round(m.z/cell)-r)
      const result=yield* touch(b,m)
      results.push({type:m.type,...result})
      yield* tx.flush(b,wake)
    }
    apply(model)
    if(tx.edits.size||air.changed)version++
    tx.publish()
    for(const view of views){
      if(air.changed){view.revision++;view.climate++}
      for(const id of tx.edits.keys())view.notify(id)
    }
    if(weather&&!weather.snowfall&&!weather.temperature&&weather.wet===undefined&&
       !weather.wind[0]&&!weather.wind[1])weather=null
    if(due){timers.delete(slot);waiting-=due.size}
    active=new Map()
    for(const [id,task] of pending){
      const [i,j,priority]=task
      const when=(-(i+5*j)%period+period)%period
      let bucket=timers.get(when)
      if(priority===2){
        if(bucket?.delete(id)){
          waiting--
          if(!bucket.size)timers.delete(when)
        }
        active.set(id,task)
      }else{
        if(!bucket)timers.set(when,bucket=new Map())
        if(!bucket.has(id)){bucket.set(id,task);waiting++}
      }
    }
    queue.delete(++tick)
    return results
  }

  function advance(to,ms=budgetMs){
    if(!Number.isSafeInteger(to)||to<tick)throw RangeError('Invalid ground tick')
    if(ms!==Infinity)range(ms,'budget',0,1000)
    const start=performance.now(),receipts=[],end=start+ms-Math.min(.06,ms*.2)
    while(tick<to&&performance.now()<end){
      if(!job&&!active.size&&!weather&&!queue.has(tick+1)&&!timers.has((tick+1)%period)){
        let until=to
        for(const k of queue.keys())until=Math.min(k-1,until)
        for(const slot of timers.keys())until=Math.min(until,tick+((slot-tick%period+period)%period||period)-1)
        tick=until
        continue
      }
      job??=step()
      const part=job.next()
      if(part.done){
        job=null
        if(part.value.length)receipts.push({tick,results:part.value})
      }
    }
    return {tick,pending:to-tick,ms:performance.now()-start,receipts}
  }
  return {send,advance,rate,budgetMs,cell,seed,sample:pages.sample,region,rise:pages.rise,rest:pages.rest,
    heightAt:pages.heightAt,
    get uniformRise(){return pages.uniformRise()},uniformDepth:pages.uniformDepth,
    material:model.primary.m,snowMaterial:model.snow.m,
    get moisture(){return {wet:model.primary.wet,ice:model.primary.ice,snowWet:model.snow.wet,snowIce:model.snow.ice}},
    get next(){return next()},get tick(){return tick},get version(){return version},
    stats:()=>({activeTiles:active.size+waiting,storedPages:store.size,editedSamples:pages.count,
      storedBytes:pages.count*40,working:job!==null})}
}
