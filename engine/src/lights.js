import {scalar,triple} from './surface-types.js'
import {phaseLobe} from './droplets.js'
import {lightArray} from './light-buffers.js'
import { Vector3, Vector4, Color } from "../node_modules/three/build/three.webgpu.js"
import { Fn, If, uniform, vec3, positionWorld, cameraPosition, normalWorldGeometry, faceDirection } from "../node_modules/three/build/three.tsl.js"
import { clusters } from './clusters.js'
import { localShadows } from './local-shadows.js'
import { createVolumes } from './volumes.js'
import { lampShadows } from './lamp-shadows.js'
import { flames } from './flame.js'
import { budgetFor } from './authoring.js'

export function vector(v) {
  return v?.isVector3 ? v.clone() : new Vector3().fromArray(v || [0,0,0])
}

function light({pos,color=0x82bfff,intensity=10,radius=5,life=1,control,pane,shadow=false}={}) {
  return {pos:vector(pos), color:Array.isArray(color)?new Color(...color):new Color(color),
    intensity:Math.max(0,intensity), radius:Math.max(.01,radius),life,remaining:life,control,pane,shadow}
}

// Two vec4 arrays avoid Three creating a new lighting pipeline per spell count.
const capacity=192
export function makeLights(preset) {
  const shadows=localShadows(preset)
  const lampshade=lampShadows(preset,capacity)
  const cast=(i,delta,r,soft)=>lampshade.apply(i,delta,shadows.visibility(i,delta,r,soft))
  const flame=flames()
  const volumes=createVolumes(budgetFor(preset).volumes)
  const live=[], positions=Array.from({length:capacity},()=>new Vector4())
  const colors=positions.map(()=>new Vector4())
  const pr=lightArray(positions), rgb=lightArray(colors), count=uniform(0,'int')
  const grid=clusters(), bounce=uniform(0)
  let lamps=[],fixtures=[]
  function integrate(point,spellWeight,beam){
    const sum=vec3(0).toVar()
    grid.each(count,i=>{
      const source=pr.element(i)
      const delta=source.xyz.sub(point)
      const d2=delta.dot(delta)
      const fade=d2.mul(source.w).oneMinus().max(0)
      const light=rgb.element(i)
      const energy=light.w.max(0).mul(spellWeight.sub(1)).add(1)
      If(fade.greaterThan(0),()=>{
        const arriving=light.rgb.mul(energy).mul(cast(i,delta,source.w,false)).toVar()
        sum.addAssign(arriving.mul(fade.mul(fade)).div(d2.add(.21).sub(light.w.min(0))))
        if(beam)If(beam.enabled.greaterThan(0),()=>{
          const response=phaseLobe(delta,beam.dir,beam.length,beam.width,light.w.min(0).negate(),source.w)
          beam.sum.addAssign(arriving.mul(response).mul(light.w.max(0).mul(-.76).add(1)))
        })
      })
    },point)
    return sum
  }
  const scatter=Fn(([point,spellWeight])=>integrate(point,spellWeight))
  function fogLight(point,spellWeight,dir,length,width,enabled){
    const sum=vec3(0).toVar()
    const incident=integrate(point,spellWeight,{sum,dir,length,width,enabled})
    return {incident,forward:sum}
  }
  // Evaluate the narrow specular lobe separately from surface illumination.
  // Lift the cluster lookup so tall lamps can make long glancing reflections.
  const riverGlints=Fn(([n])=>{
    const sum=vec3(0).toVar()
    const eye=cameraPosition.sub(positionWorld).normalize().toVar()
    grid.each(count,i=>{
      const source=pr.element(i)
      const delta=source.xyz.sub(positionWorld)
      const d2=delta.dot(delta).max(.001).toVar()
      const l=delta.div(d2.sqrt()).toVar()
      const h=l.add(eye).normalize().toVar()
      const slope=h.sub(n)
      const error=slope.xz.dot(slope.xz)
      const streak=error.mul(-316).exp().mul(1.21).add(error.mul(-1531).exp().mul(6.9))
      const attenuation=d2.mul(source.w).mul(.43).oneMinus().clamp()
      sum.addAssign(rgb.element(i).rgb.mul(streak).mul(cast(i,delta,source.w,false)).mul(attenuation).mul(l.y.max(0)).div(d2.add(.37).sub(rgb.element(i).w.min(0))))
    },positionWorld.add(vec3(0,1.53,0)))
    return sum
  })
  const irradiance=Fn(([visibility,spec,albedo,normal,coat,rough])=>{
    const sum=vec3(0).toVar()
    const n=(normal??normalWorldGeometry.mul(faceDirection)).toVar()
    const eye=cameraPosition.sub(positionWorld).normalize().toVar()
    const nv=n.dot(eye).max(.06)
    const alpha=rough?.mul(rough).max(.045)
    const a2=alpha?.mul(alpha)
    grid.each(count,i=>{
      const source=pr.element(i)
      const delta=source.xyz.sub(positionWorld).toVar()
      const d2=delta.dot(delta).max(.0001).toVar()
      const w=d2.mul(source.w).oneMinus().max(0)
      const cosine=n.dot(delta).div(d2.sqrt()).max(0)
      const half=delta.div(d2.sqrt()).add(eye).normalize()
      const nh=n.dot(half).clamp()
      const highlight=nh.pow(100).mul(spec).mul(18)
      const base=albedo??vec3(1)
      let reflected=base.mul(highlight)
      if(coat){
        // GGX with Schlick Fresnel and Smith masking. The light powers
        // already include 1/pi. Dielectric highlights retain the lamp hue.
        const a=nh.mul(nh).mul(a2.sub(1)).add(1)
        const d=a2.div(a.mul(a).max(.00001))
        const fresnel=eye.dot(half).clamp().oneMinus().pow(5).mul(.978).add(.022)
        const k=alpha.mul(.5)
        const mask=nv.mul(k.oneMinus()).add(k).mul(cosine.mul(k.oneMinus()).add(k))
        const glossy=d.mul(fresnel).mul(cosine).div(mask.mul(4)).min(9)
        reflected=reflected.mul(coat.oneMinus()).add(vec3(glossy.mul(coat).mul(spec)))
      }
      const direct=base.mul(cosine).add(reflected).div(d2.add(.32).sub(rgb.element(i).w.min(0)))
      const returned=vec3(.24,.18,.15).mul(visibility).mul(bounce)
        .mul(rgb.element(i).w.max(0)).mul(n.y.mul(.5).oneMinus()).div(d2.add(2.8))
      If(w.greaterThan(0),()=>{
        sum.addAssign(rgb.element(i).rgb.mul(direct.mul(cast(i,delta,source.w)).add(returned.mul(base))).mul(w.mul(w)))
      })
    })
    return sum
  })
  function transmit(thin){
    return Fn(()=>{
      const sum=vec3(0).toVar()
      const n=normalWorldGeometry.mul(faceDirection)
      const view=cameraPosition.sub(positionWorld).normalize()
      grid.each(count,i=>{
        const source=pr.element(i)
        const delta=source.xyz.sub(positionWorld).toVar()
        const d2=delta.dot(delta).max(.001)
        const falloff=d2.mul(source.w).oneMinus().max(0)
        If(falloff.greaterThan(0),()=>{
          const l=delta.normalize()
          const nl=n.dot(l)
          const back=nl.negate().max(0)
          const wrap=nl.mul(.5).add(.5).sub(nl.max(0)).max(0)
          const forward=view.dot(l.negate()).max(0).pow(5)
          const phase=back.mul(thin?1.5:.72).add(forward.mul(thin?1.36:.46)).add(wrap.mul(.83))
          const bright=falloff.mul(falloff).mul(phase).div(d2.add(.21).sub(rgb.element(i).w.min(0)))
          sum.addAssign(rgb.element(i).rgb.mul(bright).mul(cast(i,delta,source.w,false)))
        })
      })
      const sun=n.dot(vec3(-.56,.6,.57).normalize()).negate().max(0)
      return sum.add(vec3(.17,.29,.51).mul(sun).mul(skyAmount))
    })()
  }
  const skyAmount=uniform(0)
  function spawn(options) {
    const entry=light(options)
    entry.set=(pos,color,intensity,radius)=>{
      if(pos!==undefined){
        if(pos?.isVector3)entry.pos.copy(pos)
        else if(pos)entry.pos.fromArray(pos)
        else entry.pos.setScalar(0)
      }
      if(color!==undefined) {
        if(Array.isArray(color)) entry.color.setRGB(...color)
        else entry.color.set(color)
      }
      if(intensity!==undefined) entry.intensity=Math.max(0,intensity)
      if(radius!==undefined) entry.radius=Math.max(.01,radius)
      return entry
    }
    entry.remove=()=>{
      const i=live.indexOf(entry)
      if(i<0) return false
      live.splice(i,1)
      entry.remaining=0
      return true
    }
    entry.seek=seconds=>{
      if(!Number.isFinite(seconds))throw TypeError('Expected a finite light age')
      if(seconds<0||seconds>=entry.life){entry.remove();return false}
      entry.manualClock=true
      entry.remaining=entry.life-seconds
      if(!live.includes(entry))admit(entry)
      return true
    }
    if(entry.life>0)admit(entry)
    return entry
  }
  function admit(entry){
    if(live.length>=128) {
      // A new volley can arrive after cancellation but before the next step.
      // Release those slots before evicting a still-live persistent light.
      for(let i=live.length-1;i>=0;i--) if(live[i].remaining<=0)live.splice(i,1)
      if(live.length>=128) live.shift().remaining=0
    }
    live.push(entry)
  }
  function step(dt,settings) {
    volumes.step(dt,settings.volumeEffects&&settings.effects)
    flame.tick(dt,settings)
    skyAmount.value=settings.sun?(settings.twilight?.7:2.6):0
    let total=0
    shadows.reset()
    function add(l,k,isSpell) {
      const {x,y,z}=l.pos, {r,g,b}=l.color
      positions[total].set(x,y,z,1/(l.radius*l.radius))
      const power=l.intensity*k/Math.PI
      if(settings.spellShadows && isSpell)shadows.claim(l,total)
      lampshade.assign(total,l,settings.lampShadows&&!isSpell)
      // Sign separates the spell mask from the finite emitter correction
      // (square metres). Soften the near field on adjacent walls and iron.
      const spread=l.control==='propLights'&&l.pane?(.58+2*l.pane[3])**2:0
      colors[total++].set(r*power,g*power,b*power,isSpell||-spread)
    }
    for(let i=live.length-1;i>=0;i--) {
      const l=live[i]
      if(!l.manualClock||dt===Infinity)l.remaining-=dt
      if(l.remaining<=0) live.splice(i,1)
      else if(settings.spellLights) add(l,l.life===Infinity?1:Math.min(1,l.remaining*3/l.life),1)
    }
    if(settings.lanterns) for(const l of lamps) {
      if(total===capacity) break
      add(l,(settings.twilight?2.85:1)*flame.gain(l.pos,settings,l.pane),0)
      if(settings.twilight){
        colors[total-1].y*=.56
        colors[total-1].z*=.32
      }
    }
    if(settings.lanterns && settings.fixtureLights) for(const l of fixtures){
      if(total===capacity) break
      if(l.control && !settings[l.control]) continue
      add(l,(settings.twilight?2.45:1)*flame.gain(l.pos,settings,l.pane),0)
    }
    count.value=total
    bounce.value=+settings.spellBounce
    grid.update(positions,total,settings.clusteredLights)
  }
  return {flame,transmit,fogLight,volumes,spawn,step,riverGlints,scatter:(point=positionWorld,spells=1)=>scatter(point,spells),
    visit:fn=>grid.each(count,i=>fn(pr.element(i),rgb.element(i))),
    irradiance:(visibility=1,spec=0)=>irradiance(visibility,spec),live,drawShadows:shadows.draw,dispose(){lampshade.dispose();flame.reset();volumes.clear();shadows.dispose();grid.dispose()},
    surface:(visibility,spec,base,n,coat,rough)=>irradiance(scalar(visibility),scalar(spec),
      triple(base),triple(n),scalar(coat),scalar(rough)),
    get lampInfo(){return lampshade.info},
    setMap(list=[],bounds,extra=[],panes=[],renderer,town,settings) {
      flame.reset()
      lampshade.clear()
      volumes.clear()
      grid.attach(renderer)
      grid.reset(bounds)
      lamps=list.map((l,i)=>light({...l,pane:panes[i]}))
      fixtures=extra.map(light)
      lampshade.load(renderer,town,[...lamps,...fixtures],settings)
      live.length=0
    }}
}
