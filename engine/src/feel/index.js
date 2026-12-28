// Seconds, metres, Y up. Slot 0 is the listener. One instance per room.
export {createHUD} from './hud.js'
export {createAdapter} from './adapter.js'
export {createSound} from './sound.js'
export {createInputs,createHaptics} from './inputs.js'
export const presetURL=new URL('./cues.json',import.meta.url)
export async function loadPresets(url=presetURL){
  const response=await fetch(url)
  if(!response.ok)throw Error('Feel presets '+response.status)
  return response.json()
}
const unit=x=>Math.max(0,Math.min(1,x))
const fade=(t,seconds)=>seconds>0?unit(1-t/seconds):0
const rad=Math.PI/180
const defaults={enabled:true,motion:1,flashes:1,press:true,charge:true,pull:true,recoil:true,kick:true,roll:true,fov:true,
  shake:true,stop:true,releaseFlash:true,impactFlash:true,light:true,fringe:true,flinch:true,push:true,
  marker:true,damage:true,kill:true,sound:true,pitch:true,confirm:true,duck:true,rumble:true,vibration:true,
  queue:true,cancel:true,grace:true,assist:true}
function slot(){
  return {p:null,id:'',token:0,t:0,launch:0,wind:false,anchor:null,palm:null,dir:1,
    light:0,lightT:0,lightP:null,point:[0,0,0],hurt:-100,hitP:null,dx:0,dz:0,
    lean:0,offset:0,stopUntil:0,charge:0,glow:0}
}
function copy(a,b){a[0]=b[0];a[1]=b[1];a[2]=b[2]}
export function createFeel({presets,capacity=10,quality='high',sound,haptics,hud,settings}){
  if(!presets||typeof presets!=='object')throw TypeError('Expected feedback presets')
  if(!Number.isSafeInteger(capacity)||capacity<1)throw RangeError('Expected a positive slot count')
  const flags={...defaults,...settings}
  function strengthControl(key){
    let value
    const initial=flags[key]
    Object.defineProperty(flags,key,{enumerable:true,get(){return value},set(n){
      if(!Number.isFinite(n)||n<0||n>1)throw RangeError(key+' must be between zero and one')
      value=n
    }})
    flags[key]=initial
  }
  strengthControl('motion')
  strengthControl('flashes')
  const slots=Array.from({length:capacity},slot)
  const out={pitch:0,yaw:0,roll:0,fov:0,pull:0,recoil:0,stop:false,
    flash:0,tint:null,edge:0,fringe:0,press:0,marker:0,kill:0,charge:0}
  let time=0,releaseT=-100,impactT=-100,damageT=-100,pressT=-100,killT=-100,markerT=-100
  let rp,ip,dp,pp,kp,mp,trauma=0,traumaT=0,sign=1,hold=0,seq=0,lastImpact=0
  let low=false,strength=1
  function setQuality(q){
    low=q==='low'
    strength=low?.53:q==='medium'?.86:1
    sound?.quality?.(low)
  }
  setQuality(quality)
  function play(i,id,phase,p,gain=1,duration=0){
    if(!flags.enabled||!flags.sound||!sound||low&&i>3)return
    sound.play(i,id,phase,gain*p.gain*(low?.82:1),flags.pitch?p.pitch:0,duration)
  }
  function buzz(p,amt){
    if(flags.enabled)haptics?.pulse(flags.rumble?p.rumble*amt*strength:0,
      flags.vibration?p.vibrateMs*amt*strength:0)
  }
  function press(id,now){
    const p=presets[id]
    if(!p||!flags.enabled)return
    pp=p;pressT=now
    if(flags.press)hud?.press?.(p.press*strength)
    buzz(p,.28)
  }
  // Call at accepted wind-up. launch is a delay, not an absolute timestamp.
  function begin(i,id,now,launch,anchor,palm=anchor){
    const s=slots[i],p=presets[id]
    if(!s||!Object.hasOwn(presets,id)||!p||!flags.enabled||i!==0&&p.localOnly)return 0
    if(s.wind)cancel(i,now)
    s.p=p;s.id=id;s.token=++seq;s.t=now;s.launch=launch;s.anchor=anchor;s.palm=palm;s.wind=true
    if(i===0)press(id,now)
    if(launch>0)play(i,id,'windup',p,1,launch)
    return s.token
  }
  function cancel(i,now,token=slots[i].token){
    const s=slots[i]
    if(!s.wind||s.token!==token)return false
    s.wind=false;s.charge=0
    sound?.stop(i,'windup')
    play(i,s.id,'cancel',s.p,.65)
    if(!i){pressT=now-1;pp=null}
    return true
  }
  function impulse(p,now,power){
    const rem=Math.max(0,trauma-(now-traumaT)*2.8)
    trauma=unit(rem+p.trauma*power);traumaT=now
    if(flags.duck&&flags.sound&&p.duckDb)sound?.duck(p.duckDb*strength)
  }
  function light(s,p,now,pos,k){
    if(!pos||!flags.light)return
    copy(s.point,pos);s.lightP=p;s.lightT=now;s.light=p.light*k
  }
  // Use the actual package marker or a replicated cast, never a guessed timer.
  function release(i,now,pos,travel=0,token=slots[i].token){
    const s=slots[i]
    if(!s.wind||s.token!==token)return false
    s.wind=false;s.charge=0
    if(!flags.enabled)return false
    const p=s.p
    light(s,p,now,pos,.72)
    play(i,s.id,'release',p)
    if(travel>0)play(i,s.id,'travel',p,.82,travel)
    if(!i){
      rp=p;releaseT=now;sign=-sign
      impulse(p,now,.62);buzz(p,.85)
    }
    return true
  }
  // Activation, wall strike and catch have no victim. Only confirmed damage makes a marker.
  function contact(i,id,now,pos,phase='impact',duration=0){
    const p=presets[id],s=slots[i]
    if(!Object.hasOwn(presets,id)||!p||!s||!flags.enabled)return
    light(s,p,now,pos,1)
    play(i,id,phase,p)
    if(duration>0)play(i,id,'active',p,.82,duration)
    if(!i){
      ip=p;impactT=now;impulse(p,now,.78)
      if(now-releaseT>.09)buzz(p,.82)
    }
  }
  function confirm(i,target,id,now,damage,blocked,knockout,dx=0,dz=1){
    const p=presets[id]
    if(!Object.hasOwn(presets,id)||!p||!flags.enabled||!(damage>0||blocked>0))return
    if(blocked>0)play(i,id,'absorb',p)
    if(!(damage>0))return
    const victim=slots[target]
    const stop=flags.stop?p.stopMs*.001*strength:0
    if(victim){
      victim.hitP=p;victim.hurt=now;victim.stopUntil=now+stop
      const l=Math.hypot(dx,dz)||1
      victim.dx=dx/l;victim.dz=dz/l
    }
    if(i===0){
      mp=p;markerT=now;hold=Math.max(hold,now+stop)
      if(flags.confirm)play(0,id,'confirm',p,p.confirm)
      if(knockout&&flags.kill){kp=p;killT=now;play(0,id,'kill',p)}
    }
    if(target===0){
      damageT=now;dp=p;impulse(p,now,.92);buzz(p,1)
      play(0,id,'hurt',p)
    }
  }
  // Public client.state().impacts is an ordered, rolling room-local window.
  const at=[0,0,0]
  function snapshot(state,now,lookup,resolve){
    const hits=state.impacts
    if(!hits)return
    for(let j=0;j<hits.length;j++){
      const e=hits[j]
      if(e.id<=lastImpact)continue
      lastImpact=e.id
      const i=lookup(e.owner),v=lookup(e.target),id=resolve?resolve(e):e.ability
      if(!presets[id]||!(e.damage>0||e.blocked>0))continue
      at[0]=e.x;at[1]=e.y;at[2]=e.z
      if(e.damage>0)contact(i,id,now,at,e.burn?'burn':'impact')
      let dx=0,dz=1
      for(let n=0;n<state.players.length;n++){
        const actor=state.players[n]
        if(actor.id===e.owner){dx=e.x-actor.x;dz=e.z-actor.z;break}
      }
      confirm(i,v,id,now,e.damage,e.blocked,e.knockout,dx,dz)
    }
  }
  function sample(now){
    time=now
    const f=flags,k=f.enabled?strength:0
    for(let i=0;i<slots.length;i++){
      const s=slots[i],p=s.p
      const t=now-s.t,u=unit(t/Math.max(.001,s.launch))
      s.charge=k&&s.wind&&t>=0?(.27+.73*u*u)*k:0
      s.glow=f.charge&&s.charge?p.charge*s.charge*(.9+.1*Math.cos(t*p.pulseHz*6.283185)):0
      const a=now-s.stopUntil
      const recoil=s.hitP&&a>0&&a<.29?Math.sin(Math.PI*a/.29)*Math.exp(-a*8)*k:0
      s.lean=f.flinch&&recoil?s.hitP.flinch*recoil*rad:0
      s.offset=f.push&&recoil?s.hitP.push*recoil:0
      s.dir=f.stop&&k&&now<s.stopUntil?0:1
    }
    const self=slots[0],p=self.p,wind=self.charge
    const t=now-releaseT,r=rp?fade(t,rp.settleMs*.001):0
    const punch=r*r*(1+.19*Math.sin(t*38))
    const a=unit(trauma-Math.max(0,now-traumaT)*2.8)
    const shake=f.shake?k*a*a:0
    const kick=f.kick&&rp?rp.kick*punch*k:0
    out.pitch=rad*(kick+shake*(Math.sin(83*now)*.62+Math.sin(142*now)*.28))
    out.yaw=rad*shake*Math.sin(97*now+.82)*.68
    out.roll=rad*((f.roll&&rp?rp.roll*r*k:0)+shake*Math.sin(59*now)*.49*sign)
    out.fov=f.fov&&p?(rp?rp.fov*punch*k:0)-p.fov*.22*wind:0
    out.pull=f.pull&&p?p.pullMm*.001*wind:0
    out.recoil=f.recoil&&rp?rp.recoilMm*.001*punch*k:0
    out.stop=!!(k&&f.stop&&now<hold)
    const x=f.releaseFlash&&rp?rp.releaseFlash*fade(t,.105):0
    const y=f.impactFlash&&ip?ip.impactFlash*fade(now-impactT,.132):0
    out.flash=Math.max(x,y)*k;out.tint=x>y?rp:ip
    out.fringe=f.fringe&&!low&&ip?k*ip.fringe*fade(now-impactT,.16):0
    out.edge=f.damage&&dp?dp.edge*fade(now-damageT,.43)**2*k:0
    out.press=f.press&&pp?pp.press*fade(now-pressT,.135)*k:0
    out.charge=self.glow
    out.marker=f.marker&&mp?unit(fade(now-markerT,mp.markerMs*.001)*2)*k:0
    out.kill=f.kill&&kp?unit(fade(now-killT,kp.killMs*.001)*1.6)*k:0
    // Apply accessibility after composing the envelopes so a hot change
    // also affects a release or contact already in progress.
    out.pitch*=f.motion
    out.yaw*=f.motion
    out.roll*=f.motion
    out.fov*=f.motion
    out.pull*=f.motion
    out.recoil*=f.motion
    out.fringe*=f.motion
    out.flash*=f.flashes
    out.edge*=f.flashes
    hud?.update(out)
    return out
  }
  function reset(){
    rp=ip=dp=pp=kp=mp=null;lastImpact=trauma=hold=0;releaseT=impactT=-100
    for(let i=0;i<slots.length;i++){
      const s=slots[i]
      s.p=s.hitP=s.anchor=s.palm=s.lightP=null
      s.wind=false;s.stopUntil=s.light=s.glow=s.charge=0
    }
    sample(time);sound?.clear();haptics?.stop()
  }
  function queued(id){play(0,id,'queue',presets[id],.22,.065)}
  return {queued,begin,cancel,press,release,contact,confirm,snapshot,sample,reset,flags,slots,out,presets,setQuality,
    get low(){return low},get strength(){return flags.enabled?strength:0},get now(){return time},
    aim(id,device){return flags.enabled&&flags.assist&&
      (device==='pad'||device==='touch'||device==='mouse')?presets[id]?.[device]??0:0}}
}
