import * as T from "../node_modules/three/build/three.webgpu.js"
import {Fn,If,Loop,Break,uv,vec2,vec3,vec4,float,uniform,texture,texture3D,cos,sin,atan,asin,
  mix,smoothstep} from "../node_modules/three/build/three.tsl.js"
import {opticalDepth,domeSchedule,liveDomeSchedule} from './cloud-field.js'
import {cloudTexture,drawStrip} from './cloud-texture.js'
import {cloudLighting,iceVeil} from './cloud-banks.js'
import {opening} from './indirect.js'

const tau=2*Math.PI
const width=256
function transmissionTable(){
  const data=new Uint16Array(width*4*4)
  for(let j=0;j<2;j++)for(let i=0;i<width;i++){
    const {ray,mist}=opticalDepth(i/(width-1),j?opening[1]:.6)
    for(const [row,rgb] of [ray,mist].entries())for(let k=0;k<3;k++)
      data[4*((j*2+row)*width+i)+k]=T.DataUtils.toHalfFloat(rgb[k])
  }
  const table=new T.DataTexture(data,width,4,T.RGBAFormat,T.HalfFloatType)
  table.minFilter=table.magFilter=T.LinearFilter
  table.needsUpdate=true
  return table
}

function illuminate(field,table,clock,controls,steps,profile){
  const night=controls.twilight
  const sun=controls.sun
  const key=controls.direction??mix(vec3(-.56,.6,.57),vec3(...opening),night).normalize()
  const wind=vec3(clock.mul(.004),0,clock.mul(.007))
  const banks=controls.cloudBanks
  const density=(p,fine)=>{
    const h=p.y.sub(1.13).div(1.64)
    const vertical=smoothstep(0,.16,h).mul(smoothstep(.32,1,h).oneMinus())
    // Wind shear bends tall, moist updrafts. Compress the horizontal
    // wavelength so each broad cloud has a succession of lit shoulders.
    const lean=h.mul(h).mul(banks).mul(.21)
    const q=p.add(wind).add(vec3(lean,0,lean.mul(-.41)))
      .mul(mix(vec3(.158,.33,.158),vec3(.222,.279,.257),banks))
    const coarse=texture3D(field,q).level(0).toVar()
    const large=coarse.r.mul(.83).add(coarse.g.mul(.32))
    const detail=texture3D(field,q.mul(5.3).add(wind.mul(.075))).level(0).rg.toVar()
    const micro=fine?texture3D(field,q.mul(vec3(16,23,16)).add(detail.x.mul(.121))).level(0).rg:vec2(.5)
    const erosion=detail.x.mul(.21).add(detail.y.mul(.22)).add(micro.x.mul(.12)).add(micro.y.mul(.055)).sub(.154)
    const mass=large.add(erosion).add(vertical.mul(.34))
    const storm=controls.snowfall.mul(.102).add(profile.w)
    const deck=smoothstep(.959,1.211,mass.add(storm)).mul(vertical)
    const towers=smoothstep(.35,.8,coarse.r.add(coarse.b.mul(.2)))
    const shape=smoothstep(.008,.24,h.add(coarse.g.mul(.11)).sub(.046))
      .mul(smoothstep(.27,1,h.add(towers.oneMinus().mul(.52))).oneMinus())
    const vapor=coarse.r.mul(.95).add(coarse.g.mul(.26)).add(coarse.b.mul(.22))
      .add(shape.mul(.31)).add(erosion.mul(.715)).add(storm)
    const cell=smoothstep(1.048,1.188,vapor).mul(shape)
    return mix(deck,cell,banks)
  }
  return Fn(()=>{
    const angle=uv().x.sub(.5).mul(tau)
    const latitude=uv().y.mul(Math.PI/2)
    const dir=vec3(cos(angle).mul(cos(latitude)),sin(latitude),sin(angle).mul(cos(latitude))).toVar()
    const mu=dir.dot(key).clamp(-1,1)
    const u=dir.y.mul(width-1).add(.5).div(width)
    const coefficient=(y)=>texture(table,vec2(u,night.mul(.5).add(y))).level(0).rgb
    const phase=g=>float(1-g*g).div(mu.mul(-2*g).add(1+g*g).max(.001).pow(1.5))
    const ray=coefficient(.125).mul(mu.mul(mu).add(1)).mul(.75)
    const haze=coefficient(.375).mul(mix(phase(.78),phase(.57),profile.z)).mul(sun).mul(profile.z.mul(.82).oneMinus())
    const fill=mix(vec3(1.32,1.34,1.44),vec3(.254,.407,.85),night)
    const ambient=mix(vec3(.013,.016,.03),vec3(.003,.006,.019),night)
    const keyLight=mix(vec3(1,.92,.77),vec3(1,.61,.36),night).mul(sun)
    const skyline=dir.y.mul(-7.2).exp()
    const air=ray.mul(fill).add(ambient).add(haze.mul(keyLight).mul(.78))
      .add(keyLight.mul(skyline).mul(.29)).mul(mix(.18,1,sun)).toVar()
    const result=vec4(0).toVar()
    If(controls.volumetricClouds.greaterThan(0),()=>{
      // Front-to-back integration through a finite weather layer. Four
      // taps along the incident light estimate extinction inside the cloud.
      const view=vec3(dir.x,dir.y.max(.094),dir.z)
      // At low elevation the same vertical spacing can leave gaps hundreds
      // of metres wide. Shorten those steps and move the first sample within
      // its interval using a smooth direction field fixed to the sky.
      const reach=float(1.64).div(view.y)
      const extra=reach.div(steps===48?.075:.095).clamp(steps,3*steps)
      const count=mix(float(steps),extra,banks).ceil().toVar()
      const step=reach.div(count).toVar()
      const start=float(1.13).div(view.y)
      const scatter=phase(.68).mul(.26).add(phase(-.24).mul(.07))
      const scatterOrders=cloudLighting(phase)
      const wisps=texture3D(field,dir.mul(vec3(3.4,7.9,3.4)).add(wind)).level(0).rg
      const cleft=wisps.x.mul(.007).add(wisps.y.mul(.005)).sub(.0064)
      const hole=smoothstep(banks.mul(.007).add(.985),.9995,mu.add(cleft)).mul(night).mul(sun)
      const offset=wisps.x.sub(.5).mul(.79).mul(banks).add(.5).toVar()
      Loop({start:0,end:count.toInt(),type:'int'},({i})=>{
        const p=view.mul(start.add(step.mul(i.toFloat().add(offset)))).toVar()
        const d=density(p,true).mul(hole.oneMinus()).toVar()
        If(d.greaterThan(.002),()=>{
          const optical=float(0).toVar()
          for(const [depth,weight] of [[.092,.18],[.32,.29],[.75,.58],[1.67,1.13]])
            optical.addAssign(density(p.add(key.mul(depth)),false).mul(weight))
          const shaded=optical.mul(-5.8).exp()
          const diffuse=optical.mul(-2.25).exp().mul(.22)
          const edge=d.mul(-2.6).exp().oneMinus().mul(.64).add(.36)
          const silver=shaded.mul(scatter).add(diffuse).mul(edge)
          const light=keyLight.mul(silver).mul(mix(1.85,1.41,night))
          const height=p.y.sub(1.13).mul(.54)
          const bounce=mix(vec3(.28,.35,.47),vec3(.019,.038,.081),night)
            .mul(height.add(.32)).mul(mix(.32,1,sun))
          const opacity=d.mul(step).mul(-6.3).exp().oneMinus()
          const sunset=mix(keyLight,vec3(1,.488,.271).mul(sun),night)
          const layered=scatterOrders(optical,d,height,sunset,night,sun)
          result.addAssign(vec4(mix(light.add(bounce),layered,banks),1).mul(opacity).mul(result.a.oneMinus()))
        })
        If(result.a.greaterThan(.994),()=>{Break()})
      })
      // Fade to the aerial perspective solution for far banks.
      result.mulAssign(smoothstep(.022,.164,dir.y).mul(mix(.98,.85,controls.snowfall)))
    })
    const transmitted=result.a.oneMinus()
    const hardDisc=smoothstep(.99992,.999976,mu).mul(12).add(mu.max(0).pow(1600).mul(1.28))
    const diffuseDisc=mu.max(0).pow(320).mul(.34)
    const disk=mix(hardDisc,diffuseDisc,profile.z.mul(1.75).clamp())
    const veilColor=iceVeil(field,dir,mu,night,sun,wind,air)
    const uncovered=mix(air,veilColor,banks.mul(controls.volumetricClouds))
    const clear=uncovered.add(keyLight.mul(disk))
    const veil=texture3D(field,dir.mul(vec3(2.3,5.1,2.3)).sub(wind.mul(.54))).level(0)
    const turbulence=texture3D(field,dir.mul(vec3(6.1,16,8)).add(veil.g.mul(.19)).sub(wind)).level(0)
    const streaks=smoothstep(.11,.94,veil.g.mul(.51).add(veil.r.mul(.37)).add(turbulence.r.mul(.5)))
      .mul(controls.volumetricClouds)
    const illumination=clear.mul(transmitted).add(result.rgb)
      .mul(streaks.mul(.42).oneMinus())
      .add(ambient.mul(streaks))
    return vec4(illumination,transmitted)
  })()
}

// Three rotating hemispheres share a common sky at infinity. Render the
// upcoming weather in strips while the two complete fields interpolate.
// A jump in simulation time regenerates both visible samples before use.
export function heavens(renderer,own,settings,controls,clock,profile){
  const ultra=settings.preset==='ultra'
  const size=settings.liveSky?1024:ultra?3072:settings.preset==='high'?2048:1024
  const height=size/4
  const times=uniform(0),blend=uniform(0)
  const schedule=domeSchedule(),live=liveDomeSchedule(settings.staggerClouds===false?1:8)
  const snapshots=[]
  function freeze(src){
    const dest=uniform(src.value?.clone?.()??src.value)
    snapshots.push([dest,src])
    return dest
  }
  const sky=settings.liveSky?Object.fromEntries(Object.entries(controls).map(([k,v])=>[k,freeze(v)])):controls
  const cloudProfile=settings.liveSky?freeze(profile):profile
  const targets=Array.from({length:3},()=>{
    const t=own(new T.RenderTarget(1,1,{type:T.HalfFloatType,depthBuffer:false,wrapS:T.RepeatWrapping}))
    return t
  })
  const front=texture(targets[0].texture),back=texture(targets[1].texture)
  let quad,field
  function turbulence(){return field??=own(cloudTexture())}
  function create(){
    const field=turbulence()
    const mat=own(new T.NodeMaterial())
    mat.depthTest=mat.depthWrite=false
    mat.fragmentNode=illuminate(field,own(transmissionTable()),times,sky,ultra?48:32,cloudProfile)
    quad=new T.QuadMesh(mat)
  }
  function strip(r,t,x,y,w,h){
    t.setSize(size,height)
    drawStrip(r,quad,t,x,y,w,h)
  }
  function refresh(r,now,dirty){
    const update=live.advance(now,dirty)
    if(update.snapshot){
      // The sun can keep moving while the cloud texture is built.
      for(const [dest,src] of snapshots){
        if(dest.value?.copy)dest.value.copy(src.value)
        else dest.value=src.value
      }
      if(!quad)create()
    }
    for(const {slot,start,end} of update.writes){
      const x=Math.round(start*size)
      strip(r,targets[slot],x,0,Math.round(end*size)-x,height)
    }
    if(update.publish){
      front.value=targets[update.front].texture
      back.value=targets[update.back].texture
    }
    blend.value=update.blend
    return update.publish
  }
  function draw(r,s){
    if(!s.atmosphericSky&&!(s.clouds&&s.volumetricClouds))return
    if(!quad)create()
    const key=+s.twilight | s.sun<<1 | s.snowfall<<2 | s.volumetricClouds<<3 | s.cloudBanks<<4 | s.clouds<<5 | Math.round(profile.value.z*100)<<6
    const {current,next,fraction,writes}=schedule(s.wind&&s.clouds&&s.volumetricClouds?clock.value:0,key,height)
    for(const {time,start,end,slot} of writes){
      times.value=time
      strip(r,targets[slot],0,start,size,end-start)
    }
    front.value=targets[current].texture
    back.value=targets[next].texture
    blend.value=fraction
  }
  function lookup(dir){
    const st=vec2(atan(dir.z,dir.x).div(tau).add(.5),asin(dir.y.clamp()).div(Math.PI/2))
    return mix(front.sample(st).level(0),back.sample(st).level(0),blend).toVar()
  }
  function through(point){
    // Project a world point into the key direction of the cloud shell.
    // The cached alpha channel stores integrated transmittance.
    const ray=vec3(...opening).normalize().mul(5100).add(point).normalize()
    return mix(1,lookup(ray).a,controls.volumetricClouds)
  }
  function sample(dir,fallback){
    const c=lookup(dir)
    const physical=mix(fallback,c.rgb,controls.atmosphericSky)
    const cloudy=mix(c.rgb,fallback,c.a.mul(controls.atmosphericSky.oneMinus()))
    return mix(physical,cloudy,controls.volumetricClouds)
  }
  return {sample,draw,through,turbulence,refresh,get busy(){return live.busy},stats:live.stats}
}
