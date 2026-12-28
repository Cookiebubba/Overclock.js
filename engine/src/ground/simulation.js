import {makeBed,block,writeCell,readCell,mass} from './bed.js'
import {contact,touch} from './contact.js'
import {range} from './materials.js'
import {settle} from './settle.js'
import {climate,weather} from './climate.js'

// Publish a complete tick at a time. Both buffers start the next tick with
// the same data. Readers can keep sampling even while a large edit yields.
function* publish(b){
  const {nx,nz,cols,dirty,back}=b
  const changed=[]
  for(let t=0;t<dirty.length;t++)if(dirty[t]){
    const x=t%cols*block,z=Math.floor(t/cols)*block
    const stop=Math.min(z+block,nz),end=Math.min(x+block,nx)
    for(let j=z;j<stop;j++)for(let k=j*nx+x;k<j*nx+end;k++)writeCell(b,k,back)
    changed.push(t)
    dirty[t]=0
    yield
  }
  return changed
}

function* mirror(b,changed){
  const {nx,nz,cols,front,back}=b
  // Above modest coverage, copy contiguous runs instead of creating
  // thousands of short-lived subarray views.
  if(changed.length*block*block*12>=nx*nz){
    for(let start=0;start<front.length;start+=32768){
      back.set(front.subarray(start,start+32768),start)
      yield
    }
    return
  }
  for(const t of changed){
    const x=t%cols*block,z=Math.floor(t/cols)*block
    const stop=Math.min(z+block,nz),end=Math.min(x+block,nx)
    for(let j=z;j<stop;j++){
      const start=(j*nx+x)*4
      back.set(front.subarray(start,(j*nx+end)*4),start)
    }
    yield
  }
}

// Commands are applied in message order within a fixed tick. Wall time can
// delay publication, never change the number of solver iterations.
export function createLooseGround(options={}){
  const {budgetMs=1,rate=10}=options
  range(budgetMs,'budget',0,1000)
  range(rate,'tick rate',1,120)
  const b=makeBed(options),queue=new Map()
  b.hasSnow=b.primary===b.snow
  let sky=climate(options.weather)
  const moisture=()=>({wet:b.primary.wet,ice:b.primary.ice,snowWet:b.snow.wet,snowIce:b.snow.ice})
  let climateState=moisture()
  let tick=0,version=0,job=null,copy=[],results=[],changed=[]
  const next=()=>tick+(job?2:1)
  function send(input,at=input.tick??next()){
    if(!Number.isSafeInteger(at)||at<next())throw RangeError('Late ground message')
    const message=input.type==='weather'?climate(input):contact(input)
    if(!queue.has(at))queue.set(at,[])
    queue.get(at).push(message)
    // The returned message is ready to send to peers or to keep in a
    // game save. Its recipient can feed it to send() without retiming.
    return {tick:at,...message,...(message.wind?{wind:[...message.wind]}:{})}
  }
  function* step(){
    yield* mirror(b,copy)
    const messages=queue.get(tick+1)??[],done=[]
    for(const m of messages)if(m.type==='weather')sky=m
    yield* weather(b,sky,1/rate,tick+1)
    yield* settle(b,tick+1,1/rate)
    for(const m of messages){
      if(m.type==='weather')continue
      if(m.type==='pile'&&b.primary===b.snow)b.hasSnow=true
      const result=yield* touch(b,m)
      done.push({type:m.type,...result})
    }
    changed=yield* publish(b)
    if(changed.length){
      const old=b.front
      b.front=b.back
      b.back=old
      version++
    }
    copy=changed
    climateState=moisture()
    results=done
    queue.delete(++tick)
  }
  function advance(to,ms=budgetMs){
    if(!Number.isSafeInteger(to)||to<tick)throw RangeError('Invalid ground tick')
    if(ms!==Infinity)range(ms,'budget',0,1000)
    const start=performance.now(),end=start+ms,receipts=[]
    // Leave room for the final row or tile. A zero budget does no work.
    const reserve=Math.min(ms*.15,.05)
    while(tick<to&&performance.now()<end-reserve){
      job??=step()
      if(job.next().done){
        job=null
        // Keep all receipts if catching up across multiple ticks.
        if(results.length)receipts.push({tick,results})
      }
    }
    return {tick,pending:to-tick,ms:performance.now()-start,receipts}
  }
  function sample(x,z){
    const height=readCell(b,x,z)
    return height===null?null:{height,packed:readCell(b,x,z,1),snow:readCell(b,x,z,2),depth:readCell(b,x,z,3)}
  }
  return {send,advance,sample,rate,budgetMs,heightAt:(x,z)=>readCell(b,x,z),
    grid:{nx:b.nx,nz:b.nz,x0:b.x0,z0:b.z0,cell:b.cell,cols:b.cols,block,seed:b.seed},
    material:b.primary.m,snowMaterial:b.snow.m,
    get moisture(){return climateState},
    get tick(){return tick},get next(){return next()},get version(){return version},
    get data(){return b.front},get changed(){return changed},get results(){return results},
    massKg(){
      if(job)throw Error('Finish the ground tick before auditing mass')
      return mass(b,b.base)+mass(b,b.snow)
    }}
}
