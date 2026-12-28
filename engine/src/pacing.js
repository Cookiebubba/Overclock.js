const quantile=(sorted,q)=>{
  if(!sorted.length)return null
  const i=(sorted.length-1)*q,lo=Math.floor(i),hi=Math.ceil(i)
  return sorted[lo]+(sorted[hi]-sorted[lo])*(i-lo)
}

// Summary of a list of times in ms. jitter: mean change from one sample to
// the next. hitches: samples over `hitch` times the median, and the time
// they ran over it in total.
export function pacingStats(samples,{hitch=1.5}={}){
  const n=samples.length
  if(!n)return {count:0,mean:null,median:null,p95:null,p99:null,max:null,jitter:null,hitches:0,hitchMs:0}
  const sorted=Float64Array.from(samples).sort()
  const median=quantile(sorted,.5)
  let sum=0,jitter=0,hitches=0,hitchMs=0
  for(let i=0;i<n;i++){
    const v=samples[i]
    sum+=v
    if(i)jitter+=Math.abs(v-samples[i-1])
    if(v>median*hitch){hitches++;hitchMs+=v-median}
  }
  return {count:n,mean:sum/n,median,p95:quantile(sorted,.95),p99:quantile(sorted,.99),max:sorted[n-1],jitter:n>1?jitter/(n-1):0,hitches,hitchMs}
}

const INPUTS=['pointerdown','pointerup','pointermove','wheel','keydown','keyup']

// window: frames kept. now: the clock, in the time base of event.timeStamp.
export function framePacing({window:keep=600,hitch=1.5,now=()=>performance.now()}={}){
  let intervals=[],lags=[],ages=[],fresh=[],latency=[],depths=[]
  let marks=null,responses=[],failed=0
  let epoch=0,inputId=0,checkpoint=null,checkpoints=0,stageHolds=0
  let last=null,oldest=null,newest=null,queued=0,held=0,late=0,frames=0
  const waiting=[]
  const push=(list,v)=>{list.push(v);if(list.length>keep)list.shift()}
  function ready(depth=Infinity){
    if(queued<depth&&!checkpoint)return true
    held++
    if(checkpoint&&queued<depth)stageHolds++
    return false
  }
  // A resumed callback can submit work or set a new checkpoint.
  function wake(){
    while(waiting.length&&!checkpoint&&queued<waiting[0].depth)waiting.shift().run()
  }
  const pace={
    // An input the next frame will show. timeStamp: the event's own.
    input(timeStamp=now()){
      if(oldest===null)oldest=timeStamp
      newest=timeStamp
      inputId++
    },
    // Call once when the action is requested. Invoke the returned
    // function in the draw that actually emits the cue, even several
    // frames later. Time stamps use the same origin as performance.now.
    action(name,timeStamp=now()){
      if(typeof name!=='string'||!name||!Number.isFinite(timeStamp))throw TypeError('Invalid response marker')
      const generation=epoch
      let used=false
      return ()=>{
        if(used||generation!==epoch)return false
        used=true
        marks??=[]
        push(marks,{name,timeStamp,emit:now()-timeStamp})
        return true
      }
    },
    responses:()=>responses.map(r=>({...r})),
    // Listens for input on a target. Raw pointer updates where the browser
    // has them: they are not held back to the frame as pointermove is.
    listen(target){
      const names=[...INPUTS,...('onpointerrawupdate' in target?['pointerrawupdate']:[])]
      const on=e=>pace.input(e.timeStamp)
      for(const name of names)target.addEventListener(name,on,{passive:true})
      return ()=>{for(const name of names)target.removeEventListener(name,on)}
    },
    // Frames submitted whose GPU work is not done.
    queued:()=>queued,
    // False while `depth` frames wait on the GPU: skip this turn of the
    // loop and input is sampled later, for the frame that can start.
    ready,
    // An optional earlier signal limits when CPU work may begin on
    // the next frame. It never retires a frame or times an input.
    checkpoint(work){
      checkpoints++
      checkpoint=work
      const release=()=>{
        if(checkpoint===work){checkpoint=null;wake()}
      }
      work.then(release,release)
    },
    // An object to take requestAnimationFrame from, in place of the window:
    // a frame is called at the display's refresh if fewer than `depth` wait
    // on the GPU, and otherwise as soon as one of them is done. (Three.js:
    // boundFrameQueue below.) patience: a held frame starts after this many
    // ms even if the GPU has not reported, so a lost signal cannot stop the
    // loop for good; needs base.setTimeout. depth may be a function, read
    // each refresh.
    frames(depth,base=globalThis,{patience=1000}={}){
      let ids=0
      const live=new Map(),limit=typeof depth==='function'?depth:()=>depth
      return {
        requestAnimationFrame(callback){
          const id=++ids
          live.set(id,base.requestAnimationFrame((...args)=>{
            if(ready(limit())){live.delete(id);callback(...args);return}
            live.set(id,null)
            let timer=null
            const run=()=>{
              if(timer!==null){base.clearTimeout?.(timer);timer=null}
              if(live.delete(id))callback(now())
            }
            if(patience<Infinity&&base.setTimeout)timer=base.setTimeout(()=>{timer=null;if(live.has(id))late++;run()},patience)
            waiting.push({depth:limit(),run})
          }))
          return id
        },
        cancelAnimationFrame(id){
          const request=live.get(id)
          if(request!=null)base.cancelAnimationFrame(request)
          live.delete(id)
        },
      }
    },
    begin(t=now()){
      marks=null
      if(last!==null)push(intervals,t-last)
      last=t
      return newest===null?null:{id:inputId,oldest,newest}
    },
    // After the frame's last submit. work: a promise that resolves when the
    // GPU has finished it (device.queue.onSubmittedWorkDone()); without it
    // only pacing and input age are measured.
    submit(work,t=now()){
      const frame=++frames,actions=marks
      marks=null
      const generation=epoch,first=oldest,latest=newest,stage=checkpoint
      oldest=newest=null
      if(first!==null){push(ages,t-first);push(fresh,t-latest)}
      if(!work)return
      push(depths,queued)
      queued++
      const done=lost=>{
        queued--
        const end=now()
        if(epoch===generation){
          if(lost)failed++
          else{
            push(lags,end-t)
            if(first!==null)push(latency,end-first)
            if(actions)for(const {name,timeStamp,emit} of actions)
              push(responses,{name,frame,emit,submit:t-timeStamp,done:end-timeStamp})
          }
        }
        // A final signal also covers an earlier checkpoint of
        // this frame. It must never release the following frame.
        if(stage===checkpoint)checkpoint=null
        wake()
      }
      work.then(()=>done(false),()=>done(true))
    },
    // interval: between frame starts. inputAge / inputFresh: from the
    // oldest / newest input a frame shows to its submit. gpuLag: submit to
    // GPU done. latency: oldest input to GPU done. queue: frames already
    // waiting when one was submitted. held: frames held back by the cap.
    // late: held frames that started on patience, not on the GPU's word.
    stats(){
      const q=pacingStats(depths)
      return {frames,held,late,checkpoints,stageHolds,failed,actions:pacingStats(responses.map(r=>r.done)),interval:pacingStats(intervals,{hitch}),inputAge:pacingStats(ages),inputFresh:pacingStats(fresh),
        gpuLag:pacingStats(lags),latency:pacingStats(latency),queue:{mean:q.mean,max:q.max}}
    },
    reset(){
      epoch++
      marks=null;responses=[];failed=0
      oldest=newest=null
      intervals=[];lags=[];ages=[];fresh=[];latency=[];depths=[]
      last=null;held=0;late=0;frames=0;checkpoints=0;stageHolds=0
    },
  }
  return pace
}

export function boundFrameQueue(renderer,{depth=2,pace=framePacing(),patience=1000}={}){
  const animation=renderer?._animation
  if(!animation?.setContext||!animation.getContext)throw Error('boundFrameQueue: the renderer has no animation loop to take over (a Three.js WebGPURenderer is expected)')
  const before=animation.getContext()??globalThis
  let bound=true
  const clock=pace.frames(()=>bound?depth:Infinity,before,{patience})
  const done=()=>renderer.backend?.device?.queue?.onSubmittedWorkDone?.()
  const context={
    requestAnimationFrame:callback=>clock.requestAnimationFrame((...args)=>{
      pace.begin()
      try{callback(...args)}finally{pace.submit(done())}
    }),
    cancelAnimationFrame:id=>clock.cancelAnimationFrame(id),
  }
  // A request made on one clock must be cancelled on the same one, so a
  // running loop is stopped on the old clock and started on the new one;
  // the start is made without the loop's callback, so no frame is rendered
  // from inside this call.
  const swap=to=>{
    const running=animation._requestId!=null,loop=animation.getAnimationLoop()
    if(running)animation.stop()
    animation.setContext(to)
    if(running){animation.setAnimationLoop(null);animation.start();animation.setAnimationLoop(loop)}
  }
  swap(context)
  return {pace,depth,stop(){bound=false;if(animation.getContext()===context)swap(before)}}
}
