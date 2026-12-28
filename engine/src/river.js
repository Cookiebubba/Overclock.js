import {shallows} from './shallows.js'
import {deformation} from './deformation.js'
import {waves,whitewater} from './breakers.js'
import * as T from "../node_modules/three/build/three.webgpu.js"
import { positionWorld, positionGeometry, normalView, cameraPosition, cameraViewMatrix, vec2, vec3, vec4, texture, mix,
  sin, cos, smoothstep, float } from "../node_modules/three/build/three.tsl.js"

export function waterway(map,manifest,attachments) {
  const river=map.ground?.river
  const banks=Array.isArray(river)?river:river?.banks
  if(!Array.isArray(banks)||banks.length!==2||!banks.every(Number.isFinite)||banks[1]<=banks[0]) return null
  const [left,right]=banks,[start,end]=river.range??map.bounds?.slice(2)??[-50,50]
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start) return null
  const level=river.y??map.ground.waterY??-.5
  const wheels=attachments?.(map,manifest,{left,right,start,end,level})??[]
  return {left,right,start,end,level,wheels}
}

// A single downward orthographic view, clipped at the waterline, captures
// real submerged surfaces. Keep its colour and metric depth with the map.
export function riverBed(channel,own) {
  const {left,right,start,end,level}=channel
  const width=right-left,length=end-start
  const size=n=>T.MathUtils.clamp(Math.ceil(n*22),32,4096)
  const bottom=4.8
  const target=own(new T.RenderTarget(size(width),size(length),{type:T.HalfFloatType}))
  target.depthTexture=new T.DepthTexture(target.width,target.height,T.UnsignedIntType)
  const camera=new T.OrthographicCamera(-width/2,width/2,length/2,-length/2,.01,bottom+.01)
  camera.position.set((left+right)/2,level+.01,(start+end)/2)
  camera.rotation.x=-Math.PI/2
  let ready=false,compact
  function capture(r,scene,town,s){
    if((ready&&compact===s.compactProbes)||!s.water||!(s.waterRefraction||s.foam))return
    const hidden=[town.water,...scene.children.filter(o=>o!==town.root&&!o.isLight)].filter(o=>o.visible)
    const previous=r.getRenderTarget()
    try{
      for(const o of hidden)o.visible=false
      r.setRenderTarget(target)
      const draw=()=>r.render(s.compactProbes&&town.probeScene?town.probeScene(scene):scene,camera)
      if(town.stream)town.stream.coarse(draw)
      else draw()
      compact=s.compactProbes
      ready=true
    }finally{
      for(const o of hidden)o.visible=true
      r.setRenderTarget(previous)
    }
  }
  const coords=xz=>xz.sub(vec2(left,start)).div(vec2(width,length)).clamp()
  const sampleDepth=xz=>texture(target.depthTexture,coords(xz)).r.mul(bottom)
  const colour=xz=>texture(target.texture,coords(xz)).rgb
  return {capture,sampleDepth,colour}
}

// Both the water mesh and surface contacts use the same local ripple height.
export function riverHeight(x,z,clock,channel,enabled){
  const surface=z.sub(clock.mul(.67))
  const base=sin(surface.mul(3.31).add(x.mul(.97))).mul(.017)
    .add(sin(surface.mul(6.7).sub(x.mul(2.5)).add(clock.mul(.62))).mul(.009))
  if(!channel||!enabled)return base
  const world=vec2(x.add((channel.left+channel.right)*.5),z.negate().add((channel.start+channel.end)*.5))
  return mix(base,waves(world,clock,channel).height,enabled)
}

export function current({water,channel,preset,controls,noise,clock,own,lights,rings,impacts,still,base,skyColor,reflections}){
  const bed=riverBed(channel,own)
  const wakes=shallows(channel,preset,own)
  const flow=controls.riverFlow,foam=controls.foam
  const p=positionWorld
  const eye=p.sub(cameraPosition).normalize()
  const edge=p.x.sub(channel.left).min(float(channel.right).sub(p.x)).max(0)
  const shore=smoothstep(0,1.26,edge).oneMinus()
  const t=clock.mul(flow)
  // Use paired offset noise fields for different rates in the main current
  // and the slower return flow at the bank. The race moves towards -Z.
  const passing=p.xz.add(vec2(.073,.67).mul(t))
  const eddy=texture(noise,passing.mul(vec2(.104,.078))).rg
  const curl=texture(noise,p.xz.mul(vec2(.13,.21)).sub(t.mul(vec2(.013,.024))).add(eddy.mul(.069)))
  const fast=texture(noise,passing.mul(vec2(.22,.35)).add(curl.rg.mul(.071)))
  const wind=texture(noise,passing.mul(vec2(.45,.66)).add(t.mul(.083)).add(eddy.mul(.073)))
  const current=fast.rg.sub(.5).mul(.084).add(wind.gb.sub(.5).mul(.032))
  let froth=float(0)
  for(const w of channel.wheels){
    const delta=p.xz.sub(vec2(w.x,w.z))
    const lateral=delta.dot(vec2(Math.cos(w.angle),-Math.sin(w.angle)))
    const along=delta.dot(vec2(Math.sin(w.angle),Math.cos(w.angle)))
    const churn=lateral.abs().add(curl.g.sub(.5).mul(.89))
    const spread=along.negate().max(0).mul(.21).add(w.width*.55)
    const under=smoothstep(.8,1.63,churn.div(spread)).oneMinus()
    const turbulence=under.mul(smoothstep(.22,1.33,along).oneMinus())
      .mul(smoothstep(.72,6.25,along.negate()).oneMinus().pow(1.54))
    froth=froth.max(turbulence)
  }
  const turbulence=froth.mul(.27).add(shore.mul(.1))
  const chop=current.mul(vec2(.52,1.63)).add(fast.gb.sub(.5).mul(turbulence)).add(rings.mul(impacts.mul(.093).add(.052)))
  const wave=waves(p.xz,clock,channel,true)
  const disturbance=wakes.sample(p.xz)
  const original=still.mul(vec3(.53,1,.53)).add(vec3(chop.x,0,chop.y))
  const slope=chop.mul(.62).sub(wave.slope.mul(.63))
  const violent=vec3(slope.x,1,slope.y)
  const n=mix(still,mix(original,violent,controls.breakers).sub(vec3(disturbance.slope.x,0,disturbance.slope.y)),flow).normalize()
  const waterXZ=vec2(positionGeometry.x.add((channel.left+channel.right)*.5),
    positionGeometry.y.negate().add((channel.start+channel.end)*.5))
  const displacement=deformation(clock,time=>
    vec3(0,0,riverHeight(positionGeometry.x,positionGeometry.y,time,channel,controls.breakers)
      .add(wakes.elevation(waterXZ,time!==clock)).mul(flow)))
  water.positionNode=displacement.position
  const path=eye.refract(n,1/1.333)
  const direction=path.xz.div(path.y.negate().max(.2))
  const depth=bed.sampleDepth(p.xz)
  const first=p.xz.add(direction.mul(depth.min(1.55)))
  const d=depth.min(bed.sampleDepth(first)).mul(.67).add(depth.mul(.33))
  const floor=p.xz.add(direction.mul(d))
  const silt=bed.colour(floor).min(.43)
  const absorption=vec3(1.46,.62,.48).mul(d.div(path.y.negate().max(.2))).negate().exp()
  const teal=vec3(.003,.045,.055).mul(curl.r.mul(.43).add(.77))
  const bottom=vec3(.04,.115,.079).add(silt.mul(1.45)).mul(fast.r.mul(.47).add(.76))
  const transmitted=mix(base,mix(teal,bottom,absorption),controls.waterRefraction)
  const wash=shore.pow(2).mul(.4).add(smoothstep(.08,.49,depth).oneMinus().mul(.48))
  const broken=fast.r.mul(.58).add(curl.g.mul(.24)).add(wind.b.mul(.18))
  const rip=smoothstep(.47,.65,broken).mul(smoothstep(.65,.86,broken).oneMinus())
  const turbulent=texture(noise,passing.mul(vec2(.89,.69)).add(fast.rg.mul(.153)))
  const lace=turbulent.r.mul(.47).add(turbulent.g.mul(.26)).add(wind.r.mul(.27))
  const bubbles=smoothstep(.41,.69,lace).mul(.83).add(.17)
  const surf=froth.mul(smoothstep(.31,.67,broken).add(.22)).mul(bubbles).add(wash.mul(rip).mul(bubbles))
  const tails=smoothstep(.67,.82,fast.g.mul(.66).add(curl.r.mul(.34))).mul(.07)
  const turbulentWater=controls.breakers.mul(flow)
  const caps=whitewater({noise,p,clock,edge,depth,froth,wave,fast,curl})
  const aeration=disturbance.foam.add(lace.sub(.5).mul(.66)).sub(.094)
  const wake=aeration.clamp().mul(disturbance.foam.mul(6).clamp()).mul(bubbles.mul(.85).add(.49))
  const white=mix(surf.add(tails),caps,turbulentWater).add(wake).mul(foam).clamp()
  const frothColour=vec3(.43,.67,.72)
  const colour=mix(transmitted,frothColour,white)
  const glancing=eye.dot(n).abs().oneMinus().pow(4)
  const wet=white.oneMinus()
  const f=glancing.mul(.44).add(.065).mul(wet)
  const shine=lights.surface(float(1),wet.mul(.88),colour,n,flow,float(.213))
  const sky=skyColor(eye.reflect(n))
  const glint=sky.mul(f).mul(mix(1,.11,reflections))
  const rolling=vec3(.009,.031,.046).mul(controls.waterRefraction).mul(fast.r)
  const foamGlow=white.mul(mix(vec3(.107,.176,.195),vec3(.112,.18,.221),turbulentWater))
  water.colorNode=colour
  const active=flow.max(foam).max(controls.waterRefraction)
  const perturbed=cameraViewMatrix.mul(vec4(n,0)).xyz
  water.normalNode=mix(normalView,perturbed,active)
  water.reflectorNode=mix(water.reflectorNode,vec4(perturbed,white.mul(.38).add(.174)),active)
  // Recover the sky on the steep facing side of a raindrop ring, even
  // where the reflected ray leaves the screen within a few pixels.
  const crest=rings.dot(eye.xz).abs().mul(impacts).mul(wet)
  const flash=sky.min(vec3(1.5)).mul(crest.mul(.27))
  const glitter=lights.riverGlints(n).mul(wet).mul(flow)
  water.emissiveNode=mix(water.emissiveNode,glint.add(shine).add(rolling).add(foamGlow).add(glitter).add(flash),active)
  return {wakes,capture:bed.capture,step:displacement.step}
}
