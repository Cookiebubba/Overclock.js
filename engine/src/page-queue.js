import {readPage} from './chunk.js'

// Each slot owns at most one fetch, decoder and transferable result.
// A failed worker must release the slot even on a script load error.
export function pageQueue({slots=2,request=fetch,spawn,budget=Infinity,workerTimeout=0}={}){
  if(!Number.isInteger(slots)||slots<1||slots>8)throw RangeError('Invalid worker count')
  if(budget!==Infinity&&(!Number.isSafeInteger(budget)||budget<=0))throw RangeError('Invalid page budget')
  let reserved=0,peakReserved=0
  const pending=[],idle=[],active=new Set()
  const workerFactory=spawn??(typeof Worker==='function'&&request===fetch?
    ()=>new Worker(new URL('./chunk-worker.js',import.meta.url),{type:'module'}):null)
  let closed=false,peak=0,maxQueued=0,delivered=0,started=0,lastResponse=0,responses=0
  function pump(){
    while(active.size<slots&&pending.length){
      // Keep the highest priority request first even if smaller jobs
      // would fit. A large page must eventually make progress.
      if(pending[0].job.bytes>budget-reserved)break
      const task=pending.shift()
      reserved+=task.job.bytes
      peakReserved=Math.max(peakReserved,reserved)
      function release(){
        reserved-=task.job.bytes
        pump()
      }
      active.add(complete)
      peak=Math.max(peak,active.size)
      let worker,timer
      function complete(error,data){
        if(!active.delete(complete))return
        clearTimeout(timer)
        if(worker){
          worker.onmessage=worker.onerror=worker.onmessageerror=null
          if(error)worker.terminate()
          else idle.push(worker)
        }
        if(error){
          task.reject(error)
          release()
          return
        }
        delivered+=data.byteLength
        if(!task.consume){
          task.resolve(data)
          release()
          return
        }
        // The worker is idle but ownership of its output lasts through
        // the consumer's final queued upload, including thrown errors.
        Promise.resolve().then(()=>task.consume(data)).finally(release).then(task.resolve,task.reject)
        pump()
      }
      if(!workerFactory){
        readPage(task.job,request).then(data=>complete(null,data),complete)
        continue
      }
      try{
        worker=idle.pop()
        if(!worker){worker=workerFactory();started++}
        worker.onmessage=event=>{
          const {error,data,end}=event.data
          if(error||!(data instanceof Uint8Array)||data.byteLength!==task.job.bytes)
            complete(Error(error||'Bad worker result'))
          else{
            if(Number.isFinite(end)&&end>performance.timeOrigin){
              responses++
              lastResponse=Math.max(lastResponse,end-performance.timeOrigin)
            }
            complete(null,data)
          }
        }
        worker.onerror=worker.onmessageerror=e=>complete(Error(e.message||'Page worker failed'))
        if(workerTimeout>0)timer=setTimeout(()=>complete(Error('Page worker timed out')),workerTimeout)
        worker.postMessage(task.job)
      }catch(error){complete(error)}
    }
  }
  function get(job,priority=0,consume){
    return new Promise((resolve,reject)=>{
      if(closed)throw Error('Page queue disposed')
      if(!Number.isSafeInteger(job?.bytes)||job.bytes<1||job.bytes>budget)
        throw RangeError('Page exceeds staging budget')
      const pos=pending.findIndex(item=>item.priority<priority)
      pending.splice(pos<0?pending.length:pos,0,{priority,job:{...job},consume,resolve,reject})
      pump()
      maxQueued=Math.max(maxQueued,pending.length)
    })
  }
  function trim(){
    for(const worker of idle.splice(0))worker.terminate()
  }
  // Cancel work that has not reached a consumer. Bytes already handed
  // to an upload stay reserved until that consumer settles as usual.
  function dispose(){
    if(closed)return
    closed=true
    const error=Error('Page queue disposed')
    for(const task of pending.splice(0))task.reject(error)
    for(const complete of active)complete(error)
    trim()
  }
  const stats=()=>({queued:pending.length,maxQueued,active:active.size,peak,delivered,started,lastResponse,responses,
    ...(budget===Infinity?{}:{budget,reserved,peakReserved})})
  return {get,trim,dispose,stats}
}
