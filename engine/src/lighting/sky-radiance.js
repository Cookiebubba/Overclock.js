import {DataTexture,Data3DTexture,DataUtils,HalfFloatType,LinearFilter,RGBAFormat} from "../../node_modules/three/build/three.webgpu.js"
import {Fn,If,Loop,float,mix,smoothstep,texture,texture3D,vec2,vec3} from "../../node_modules/three/build/three.tsl.js"
import {moonrise} from './moon.js'
import {twilight,shell,airglow} from './night.js'
import {earth,skyCeiling,viewColumns} from './scattering.js'

// Every lookup here is linear in its parameter, never in display colour.
// Fetch from texel centres, including the first and last samples.
function lookup(own,{data,width,height,depth=1}){
  const values=Uint16Array.from(data,DataUtils.toHalfFloat)
  const t=own(depth>1?new Data3DTexture(values,width,height,depth):new DataTexture(values,width,height))
  t.format=RGBAFormat
  t.type=HalfFloatType
  t.minFilter=t.magFilter=LinearFilter
  t.needsUpdate=true
  if(depth>1){
    const node=texture3D(t)
    const scale=vec3(width-1,height-1,depth-1),size=vec3(width,height,depth)
    return (u,v,w)=>node.sample(vec3(u,v,w).mul(scale).add(.5).div(size)).level(0)
  }
  const node=texture(t)
  return (u,v)=>node.sample(vec2(u,v).mul(vec2(width-1,height-1)).add(.5).div(vec2(width,height))).level(0)
}

// Most of the sky can wait for a new cloud capture. Light scattered
// within a few degrees of the sun needs to move with its visible disc.
// Split that part of the integral out of the cached sky. Both parts
// still read the same air tables and use the same angular response.
export const outer=Math.cos(7*Math.PI/180),inner=Math.cos(4*Math.PI/180)
export function skyRadianceNode(own,air,night){
  return skyLighting(own,air,night).light
}

export function skyLighting(own,air,night,defer=false,altitude=null){
  const sun=lookup(own,air.sun),indirect=lookup(own,air.indirect)
  const profile=viewColumns(air,!!altitude),volume=lookup(own,profile)
  const {width,height,above,below,steps}=profile,h=height/2
  const {gas,sunRadius,radius}=earth
  const level=altitude?.div(skyCeiling).clamp().sqrt()
  const dip=altitude?.mul(altitude.add(2*radius)).sqrt().div(altitude.add(radius))
  function viewRow(up){
    if(!altitude)return up.clamp().sqrt().mul(above-1)
    const y=up.add(dip)
    const sky=y.div(dip.add(1)).clamp().sqrt().mul(above-1)
    const ground=y.negate().div(dip.oneMinus()).clamp().sqrt().mul(below)
    return sky.sub(ground).add(below)
  }
  const surface=(row)=>volume(float(1),row.div(height-1),level)
  const split=defer&&air.aureole>0
  function aerosol(phase,cosine,core){
    const lobe=g=>phase.mul(2*(1-g*g)/(2+g*g))
      .div(float(1+g*g).sub(cosine.mul(2*g)).max(.0001).pow(1.5))
    if(!air.aureole)return lobe(earth.g)
    const narrow=lobe(earth.forward)
    const weight=split?smoothstep(outer,inner,cosine):null
    if(core)return narrow.mul(weight).mul(air.aureole)
    return mix(lobe(earth.g),split?narrow.mul(weight.oneMinus()):narrow,air.aureole)
  }

  // A cloud blocks only the part of the air behind its scattering
  // centre. Smooth the boundary over roughly one integration interval.
  const integral=core=>Fn(([up,sunY,cosine,cloud])=>{
    const row=viewRow(up).toVar()
    const phase=cosine.mul(cosine).add(1).mul(3/(16*Math.PI))
    const ray=vec3(...gas).mul(phase).toVar()
    const mie=aerosol(phase,cosine,core).toVar()
    const result=vec3(0).toVar()
    Loop(steps,({i})=>{
      const x=i.toFloat().div(width-1)
      const cell=volume(x,row.div(height-1),level).toVar()
      const path=volume(x,row.add(h).div(height-1),level).toVar()
      const mu=sunY.mul(path.x).add(cosine.mul(path.y)).toVar()
      const elevation=mu.sub(path.w).toVar()
      const u=elevation.div(path.w.oneMinus()).max(0).sqrt()
      const direct=sun(u,path.z).rgb.mul(smoothstep(-sunRadius,sunRadius,elevation))
      if(core){
        result.addAssign(cell.rgb.mul(cell.w.mul(mie)).mul(direct))
        return
      }
      const fill=indirect(mu.add(.2).div(1.2).clamp().sqrt(),path.z).rgb
      const scattered=ray.add(cell.w.mul(mie)).mul(direct)
      const source=cell.rgb.mul(scattered.add(vec3(...gas).add(cell.w).mul(fill)))
      if(cloud){
        const distance=path.y.mul(altitude?altitude.add(radius):radius).div(path.x)
        const behind=smoothstep(cloud.x.mul(.8),cloud.x.mul(1.2).add(.001),distance)
        result.addAssign(source.mul(behind.mul(cloud.y).oneMinus()))
      }else result.addAssign(source)
    })
    if(altitude&&!core)If(row.lessThan(below),()=>{
      const land=surface(row).toVar()
      const mu=sunY.mul(altitude.div(radius).add(1)).add(cosine.mul(land.w))
      const direct=sun(mu.clamp().sqrt(),float(0)).rgb.mul(mu.max(0).div(Math.PI))
      const fill=indirect(mu.add(.2).div(1.2).clamp().sqrt(),float(0)).rgb
      const returned=land.rgb.mul(vec3(...air.ground)).mul(direct.add(fill))
      result.addAssign(cloud?returned.mul(cloud.y.oneMinus()):returned)
    })
    return result
  })
  const scatter=integral(false),moon=night?.settings.moon
  function lunar(sunY){
    return vec3(...moon.irradiance).mul(smoothstep(...moonrise,sunY.negate()))
  }
  const core=integral(true)
  // The narrow component sees the transmission along the line to the
  // light. Thick cloud on that line hides the core as well as the disc.
  const glow=split?Fn(([up,sunY,cosine,clear])=>{
    const result=vec3(0).toVar()
    If(cosine.greaterThan(outer).and(clear.greaterThan(0)),()=>{
      result.assign(core(up,sunY,cosine))
    })
    if(moon)If(sunY.lessThan(-moonrise[0]).and(cosine.lessThan(-outer)).and(clear.greaterThan(0)),()=>{
      result.assign(core(up,sunY.negate(),cosine.negate()).mul(lunar(sunY)))
    })
    return result.mul(clear)
  }):null
  const light=night?Fn(([up,sunY,cosine,cloud])=>{
    const result=scatter(up,sunY,cosine,cloud).toVar()
    if(moon)If(sunY.lessThan(-moonrise[0]),()=>{
      result.addAssign(scatter(up,sunY.negate(),cosine.negate(),cloud).mul(lunar(sunY)))
    })
    const gain=smoothstep(...twilight,sunY.negate())
    const factor=float(1).sub(up.pow2().oneMinus().mul(shell)).sqrt()
    const u=altitude?up.add(dip).div(dip.add(1)).clamp():up.clamp()
    const clear=sun(u.sqrt(),altitude?altitude.div(earth.top).sqrt():float(0)).rgb.mul(vec3(...night.source))
      .mul(float(airglow).div(factor).add(1-airglow))
    const weight=cloud?gain.mul(cloud.y.oneMinus()):gain
    if(altitude){
      const land=surface(viewRow(up)).rgb
      const dim=vec3(...night.ambient).mul(vec3(...air.ground)).mul(land)
      result.addAssign(clear.mul(land.oneMinus()).add(dim).mul(weight))
    }else result.addAssign(clear.mul(weight))
    return result
  }):scatter
  return {light,glow}
}
