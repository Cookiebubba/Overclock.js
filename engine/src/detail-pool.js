// Atomic groups of maps share a residency decision. The caller estimates
// projected pixels per current texel. Count staged results and old flights
// against the same byte cap as resident entries. Entries may join and leave
// (actors spawning); a removed entry's in-flight result is discarded.
export function detailPool(initial,budget){
  const valid=e=>Number.isSafeInteger(e?.bytes)&&e.bytes>=1
  if(!Number.isSafeInteger(budget)||budget<1||!initial.every(valid)||
     new Set(initial.map(e=>e.key)).size!==initial.length)throw Error('Invalid detail pool')
  const entries=[...initial]
  let wanted=[],active=null,reserved=0,peak=0,evictions=0,promotions=0,stale=0,closed=false
  const bound=new Map(),failed=new Map()
  function demand(scores){
    if(closed)return
    const order=entries.map(e=>{
      const ratio=scores.get(e.key)??0
      const held=bound.has(e)||active?.entry===e
      return {e,rank:held?ratio*1.25:ratio}
    }).filter(x=>x.rank>=1&&!failed.has(x.e)).sort((a,b)=>b.rank-a.rank)
    wanted=[]
    let free=budget
    for(const {e} of order)if(e.bytes<=free){
      wanted.push(e)
      free-=e.bytes
    }
  }
  function evict(entry,value){
    entry.bind(null)
    entry.release(value)
    reserved-=entry.bytes
    bound.delete(entry)
    evictions++
  }
  function discard(entry,value){
    entry.release(value)
    reserved-=entry.bytes
    stale++
  }
  function tick(){
    if(closed)return
    for(const [e,data] of bound)if(!wanted.includes(e))evict(e,data)
    if(active){
      if(!active.done)return
      const {entry,value}=active
      active=null
      if(wanted.includes(entry)){
        entry.bind(value)
        bound.set(entry,value)
        promotions++
      }else discard(entry,value)
    }
    const next=wanted.find(e=>!bound.has(e)&&!failed.has(e)&&reserved+e.bytes<=budget)
    if(!next)return
    reserved+=next.bytes
    peak=Math.max(peak,reserved)
    const job=active={entry:next,done:false}
    Promise.resolve().then(()=>next.load()).then(value=>{
      if(closed){discard(next,value);return}
      job.value=value
      job.done=true
    },error=>{
      if(entries.includes(next))failed.set(next,String(error))
      reserved-=next.bytes
      active=null
    })
  }
  function add(entry){
    if(closed||!valid(entry)||entries.some(e=>e.key===entry.key))throw Error('Invalid detail entry')
    entries.push(entry)
  }
  function remove(key){
    const i=entries.findIndex(e=>e.key===key)
    if(i<0)return false
    const [entry]=entries.splice(i,1)
    wanted=wanted.filter(e=>e!==entry)
    failed.delete(entry)
    if(bound.has(entry))evict(entry,bound.get(entry))
    return true
  }
  function dispose(){
    if(closed)return
    closed=true
    for(const [e,data] of bound)evict(e,data)
    if(active?.done)discard(active.entry,active.value)
    active=null
  }
  return {tick,demand,dispose,add,remove,stats:()=>({
    budget,reserved,peak,evictions,promotions,stale,
    requested:wanted.map(e=>e.key),resident:Array.from(bound.keys(),e=>e.key),
    pending:active?.entry.key??null,errors:Array.from(failed.values())
  })}
}

// A failure of one companion must retire the successful one before the
// pool releases the reservation. Promise.all alone cannot guarantee this.
export async function promoteMaps(pack,uploads,maps){
  const out=await Promise.allSettled(maps.map(t=>pack.promote(t,uploads)))
  const error=out.find(r=>r.status==='rejected')
  if(error){
    for(const r of out)if(r.status==='fulfilled')r.value.dispose()
    throw error.reason
  }
  return out.map(r=>r.value)
}
