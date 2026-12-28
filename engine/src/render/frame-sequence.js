import {detailReport} from './detail.js'

// A frame number identifies an instant. Camera travel and scene time
// can start at different points. Playback speed belongs to the encoder.
export function frameTime(index,{fps=30,time=0,from=0}={}){
  if(!Number.isSafeInteger(index)||index<0||!Number.isFinite(fps)||fps<1||fps>1000||
    !Number.isFinite(time)||time<0||!Number.isFinite(from)||from<0)throw RangeError('Invalid frame clock')
  return {index,time:time+index/fps,pathTime:from+index/fps,delta:index?1/fps:0}
}

// Drive a world without starting its animation loop. Stage streaming and
// simulation once per picture. Extra submissions hold all clocks still.
// read() must queue a copy before the browser releases its canvas image.
export function frameSequence({world,renderer,camera,clock={},warmup=16,settle=0,prepare,read,check}){
  if(![warmup,settle].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1024))throw RangeError('Invalid settling count')
  const initial=world.finish.stats(),samples=initial.spatial?.samples
  let history,firstDraw
  const queue=renderer.backend.device.queue
  const {loop}=world
  // A comparison refreshes the two shadow pages on the same frames.
  const refresh=clock.refreshShadows??(Object.keys(detailReport(renderer)?.distances??{}).length>0)
  const shadowEye=refresh?[]:null
  let index=0,running=false,failed=false,first=true
  async function submit(frame,last=false){
    const n=loop.frames
    // An offline camera can cut across the world with no change of
    // clock. Only the first submitted draw belongs to the cut.
    if(first){frame={...frame,shotStart:true};first=false}
    loop.draw(frame)
    check?.()
    if(loop.frames!==n+1)throw Error('World did not draw the requested frame')
    const copied=last?read?.(frame):null
    // A held draw may consume a camera cut before the saved image.
    // Keep every reset and the final base weight for this instant.
    if(history){
      const {reason,retention}=world.finish.stats().history
      if(reason)history.resets.push({draw:n-firstDraw+1,held:!!frame.preview,reason})
      if(last)history.retention=retention
    }
    await Promise.all([queue.onSubmittedWorkDone(),world.meter?.ready?.(),world.lighting?.ready?.()])
    check?.()
    return copied
  }
  async function next(exposure,cool){
    if(running||failed)throw Error(failed?'Sequence interrupted':'Capture already in progress')
    running=true
    try{
      const instant=frameTime(index,clock)
      const held={...instant,fixed:true,delta:0,preview:true,exposure,cool}
      await prepare?.(instant)
      // A static sun can now see a different detail selection when
      // the eye moves even if no caster has actually changed pose.
      if(shadowEye){
        camera.updateWorldMatrix(true,false)
        const p=camera.matrixWorld.elements
        if(index&&shadowEye.some((v,i)=>v!==p[12+i]))world.invalidate?.()
        for(let i=0;i<3;i++)shadowEye[i]=p[12+i]
      }
      if(!index){
        await world.lighting?.ready?.()
        world.lighting?.beginShot?.()
      }
      firstDraw=loop.frames
      history=initial.history?{resets:[]}:null
      let extra=0
      // Pending cluster installation and the first lighting iteration
      // publish at frame boundaries. Wait before starting the warm-up.
      // A cut beyond the lighting volume starts a rebuild on the
      // first draw even when the previous shot had fully converged.
      const busy=()=>world.waiting||(!index&&(world.lighting?.relocating||world.lighting?.stats().busy))
      // The first draw can replace a rendered sky. Its reduction is
      // asynchronous. The next lighting step publishes the result and
      // can request more convergence even if the eye did not move.
      const prime=!index&&world.daylight&&world.lighting?2:0
      while(extra<prime||busy()){
        if(++extra>1024)throw Error('World failed to settle')
        await submit(held)
      }
      const count=index?settle:warmup
      for(let j=0;j<count;j++){
        // No time passes in the previews. The meter would otherwise
        // hold its first reading while shadows and indirect light
        // converge. Take a fresh one from the last warm-up draw.
        if(!index&&j===count-1)world.meter?.reset()
        await submit(held)
      }
      let image,used=exposure,cast=cool
      for(let sample=0;sample<(samples??1);sample++){
        const frame={...instant,delta:sample?0:instant.delta,fixed:true,exposure:used,cool:cast}
        if(samples)frame.sample=sample
        image=await submit(frame,sample+1===(samples??1))
        used??=renderer.toneMappingExposure
        cast??=world.finish.balance?.cool
      }
      const {matrixWorld,projectionMatrix}=camera
      const lens=projectionMatrix.toArray(),eye=matrixWorld.toArray()
      index++
      return {...instant,exposure:used,...world.finish.balance&&{cool:world.finish.balance.cool},
        eye,lens,extra,settling:count,samples:samples??0,...history&&{history},image}
    }catch(error){
      failed=true
      throw error
    }finally{running=false}
  }
  return {next,get index(){return index}}
}
