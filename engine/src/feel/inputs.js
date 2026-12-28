// A single replaceable *presentation* request. Never reissue or amend client.step.
export function createInputs(feel,start,cancel){
  let pending='',until=0,lastGround=-Infinity
  function clear(){pending='';until=0}
  function step(now,available,grounded=true){
    if(grounded)lastGround=now
    if(!pending)return false
    if(now>until||!feel.flags.enabled||!feel.flags.queue){clear();return false}
    if(!available)return false
    const id=pending
    clear()
    start(id,now)
    return true
  }
  function press(id,now,available,grounded=true){
    const p=feel.presets[id],f=feel.flags
    if(!p)return false
    if(grounded)lastGround=now
    if(!grounded&&p.graceMs&&!(f.enabled&&f.grace&&now-lastGround<=p.graceMs*.001))return false
    if(available){clear();start(id,now);return true}
    if(f.enabled&&f.queue&&p.bufferMs){
      pending=id;until=now+p.bufferMs*.001
      feel.press(id,now)
      feel.queued(id)
    }
    return false
  }
  function abort(now,denied=false){
    clear()
    const s=feel.slots[0]
    if(!s.wind||!denied&&(!feel.flags.cancel||now>=s.t+s.launch-s.p.cancelMs*.001))return false
    cancel?.()
    return feel.cancel(0,now)
  }
  return {press,step,abort,clear,get pending(){return pending}}
}

const ignore=()=>{}
export function createHaptics(nav=globalThis.navigator){
  let pad=null,touch=false
  const pulseOptions={duration:0,weakMagnitude:0,strongMagnitude:0,startDelay:0}
  function select(device,controller){
    pad=device==='pad'?controller?.vibrationActuator:null
    touch=device==='touch'
  }
  function pulse(power,ms){
    try{
      if(power&&pad?.playEffect){
        pulseOptions.duration=Math.round(26+power*66)
        pulseOptions.weakMagnitude=Math.min(1,power)
        pulseOptions.strongMagnitude=Math.min(1,power*.78)
        pad.playEffect('dual-rumble',pulseOptions)?.catch(ignore)
      }else if(touch&&ms>0)nav?.vibrate?.(Math.round(ms))
    }catch{}
  }
  function stop(){
    try{pad?.reset?.()?.catch(ignore);if(touch)nav?.vibrate?.(0)}catch{}
  }
  return {select,pulse,stop}
}
