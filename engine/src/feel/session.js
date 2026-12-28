import {createAdapter,createFeel} from './index.js'

// Attach once after the map, then let render take exactly one presentation
// sample. Warm-up and internal passes use the unwrapped renderer.
export function presentation(engine,draw){
  const settings=engine.settings
  let current=null,enabled=settings.feel??true,closed=false
  const costs={frames:0,lastMs:0,totalMs:0,maxMs:0}
  function resetTiming(){
    costs.frames=costs.lastMs=costs.totalMs=costs.maxMs=0
  }
  function toggle(value){
    if(typeof value!=='boolean')throw TypeError('Expected a boolean feel setting')
    if(enabled===value&&(!current||current.cues.flags.enabled===value))return
    enabled=value
    if(current){
      current.cues.flags.enabled=value
      if(!value)current.cues.reset()
    }
  }
  Object.defineProperty(settings,'feel',{enumerable:true,get:()=>current?.cues.flags.enabled??enabled,set:toggle})
  function detach(){
    if(!current)return
    const old=current
    current=null
    old.cues.flags.enabled=false
    old.adapter.dispose()
  }
  function dispose(){detach();closed=true}
  function attach(options){
    if(closed)throw Error('Engine is disposed')
    const quality=settings.preset
    const cues=createFeel({...options,quality})
    if(options.settings?.enabled!==undefined&&typeof options.settings.enabled!=='boolean')throw TypeError('Expected a boolean feel setting')
    detach()
    if(options.settings?.enabled!==undefined)toggle(options.settings.enabled)
    cues.flags.enabled=enabled
    const adapter=createAdapter(engine,cues)
    const session={cues,adapter,quality}
    current=session
    resetTiming()
    return {cues,flags:cues.flags,vfxEngine:adapter.vfxEngine,bind:adapter.bind,
      apply:adapter.apply,restore:adapter.restore,
      dispose(){if(current===session)detach()}}
  }
  function render(dt,camera,frame){
    const session=current
    if(!session)return draw(dt,camera)
    const {adapter,cues}=session
    if(session.quality!==settings.preset){
      session.quality=settings.preset
      cues.setQuality(session.quality)
    }
    const now=frame?.now??cues.now+dt
    const begin=performance.now()
    let elapsed=0,restoreStart
    try{
      adapter.apply(now,camera,frame?.firstPerson??true)
      elapsed=performance.now()-begin
      return draw(dt,camera)
    }finally{
      restoreStart=performance.now()
      adapter.restore()
      elapsed+=performance.now()-restoreStart
      costs.frames++
      costs.lastMs=elapsed
      costs.totalMs+=elapsed
      if(elapsed>costs.maxMs)costs.maxMs=elapsed
    }
  }
  return {attach,detach,dispose,render,resetTiming,costs,get active(){return !!current}}
}
