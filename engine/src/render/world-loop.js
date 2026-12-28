import {animationContext,beginNodeFrame} from './three-adapter.js'
import {framePacing} from '../pacing.js'

// Only admitted draws reach the frame hooks. The queue fence includes the
// last overlay. Nothing in here depends on a scene, URL or benchmark.
export function worldLoop({renderer,update,visibility,lighting,effects,finish,firstPass,measure,overlay,after,
  depth=Infinity,skip=false,afterEffects=false,pacing=false,paused,observer,onError,events=globalThis}){
  if(depth!==Infinity&&(!Number.isSafeInteger(depth)||depth<1))throw RangeError('Invalid frame queue')
  const pace=pacing||afterEffects||depth<Infinity?framePacing():null
  const queueMode=afterEffects?'effects':skip?'skip':'frames'
  const unlisten=pace?.listen(events)
  const animation=animationContext(renderer)
  const previous=animation?.getContext?.()??events
  const held=!skip&&depth<Infinity?pace.frames(depth,previous,{patience:Infinity}):null
  if(held)animation.setContext(held)
  let frames=0,stopped=false,attached=false,first=null,last=null
  // A caller can drive the very same frame synchronously with draw({delta,
  // camera}). The browser clock supplies elapsed seconds and delta to the
  // automatic loop. Never take ownership of a manual caller's callback.
  function draw(context){
    if(stopped||loop.paused||paused?.()||pace&&!pace.ready(depth))return
    const now=performance.now(),id=frames+1
    const input=pace?.begin(now)
    let restore
    try{
      // A supplied simulation clock advances only on admitted draws.
      // Wall timestamps for pacing, input and measurements stay real.
      const frame=context??loop.clock?.()??{time:first==null?0:(now-first)/1000,delta:last==null?0:(now-last)/1000}
      if(frame.fixed&&(!Number.isFinite(frame.time)||!Number.isFinite(frame.delta)||frame.delta<0))
        throw RangeError('Invalid fixed frame clock')
      restore=beginNodeFrame(renderer,frame.fixed?frame:null)
      loop.observer?.begin?.(id,now,input)
      update?.(now,id,frame)
      visibility?.(now,id,frame)
      // Lighting remembers precisely the projection used by this draw.
      // Restore the original even if an effect aborts before presentation.
      try{
        const cut=finish.begin?.(frame)
        lighting?.(frame,cut)
        effects?.(frame)
        if(afterEffects)pace.checkpoint(renderer.backend.device.queue.onSubmittedWorkDone())
        if(id===1&&firstPass){
          const detach=firstPass()
          try{finish.render(frame)}finally{detach()}
        }else finish.render(frame)
        measure?.()
      }finally{finish.end?.()}
      overlay?.(frame)
      frames=id
      if(!context){first??=now;last=now}
      const submitted=performance.now()
      loop.observer?.end?.(id,submitted,renderer.info?.render)
      const done=pace||loop.observer?.submitted?renderer.backend.device?.queue.onSubmittedWorkDone():null
      loop.observer?.submitted?.(id,done,pace?.queued())
      pace?.submit(done,submitted)
      after?.(id,now,frame)
    }catch(error){
      stopped=attached||!!onError
      loop.observer?.failed?.(error)
      if(!onError)throw error
      onError(error)
    }finally{restore?.()}
  }
  const loop={
    observer,clock:null,paused:false,pace,draw,queueMode,get frames(){return frames},
    stats:()=>({frames,queue:Number.isFinite(depth)?depth:null,skip,queueMode,overlay:!!overlay,finish:finish.stats()}),
    start(){
      if(stopped||attached)return
      attached=true
      renderer.setAnimationLoop(()=>draw())
    },
    stop(){
      stopped=true
      if(attached)renderer.setAnimationLoop(null)
      attached=false
      if(held&&animation.getContext()===held)animation.setContext(previous)
      unlisten?.()
    }
  }
  return loop
}
