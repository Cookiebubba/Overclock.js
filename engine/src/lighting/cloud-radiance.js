import {DataTexture,LinearFilter,RGFormat,RepeatWrapping} from "../../node_modules/three/build/three.webgpu.js"
import {Break,Fn,If,Loop,cos,float,mix,sin,smoothstep,texture,texture3D,uv,vec2,vec3,vec4} from "../../node_modules/three/build/three.tsl.js"
import {cloudOrders} from '../cloud-banks.js'
import {cloudTexture} from '../cloud-texture.js'
import {weatherMap,weatherSpan,shadowSpan} from './weather.js'
import {earth} from './scattering.js'

// In kilometres, in a local tangent plane. Small and large changes in
// weather affect the same density in the view, light and shadow marches.
export function cloudVolume(own,{base,depth,seed}){
  const field=own(cloudTexture())
  const {data,size}=weatherMap(seed)
  const map=own(new DataTexture(data,size,size,RGFormat))
  map.wrapS=map.wrapT=RepeatWrapping
  map.minFilter=map.magFilter=LinearFilter
  map.needsUpdate=true
  const low=base*.001,thickness=depth*.001
  const height=p=>p.y.sub(low).div(thickness)
  function density(p,{coverage,offset},detailWeight){
    const h=height(p).toVar()
    const xz=p.xz.sub(offset).toVar()
    const weather=texture(map,xz.mul(1000/weatherSpan)).level(0).rg.toVar()
    // Long banks stretch along the prevailing wind. Vary the altitude
    // of their tops more than their shared condensation level.
    const lean=h.mul(h).mul(.058)
    const q=vec3(xz.x.mul(.116).add(xz.y.mul(.053)).add(lean),
      h.mul(.262).add(.28),xz.y.mul(.174).sub(xz.x.mul(.04)).sub(lean.mul(.43))).toVar()
    const cell=texture3D(field,q).level(0).rgb.toVar()
    const top=smoothstep(.26,.76,weather.y).mul(.54).add(cell.r.mul(.39)).add(.16).min(1)
    const baseShape=smoothstep(0,.052,h.add(cell.g.sub(.5).mul(.035)))
    const profile=baseShape.mul(smoothstep(.17,1,h.div(top)).oneMinus()).toVar()
    // Break up the shoulders of the cloud. Sample the smallest curls
    // only on the view and ground-shadow rays, and lose their contrast
    // before the footprint of a distant pixel grows larger than a curl.
    const moist=weather.x.sub(.45).mul(1.32).add(.444).add(coverage.sub(.45).mul(1.36))
    const bulk=cell.dot(vec3(.87,.245,.116)).add(moist).sub(profile.oneMinus().mul(.34)).toVar()
    let mass=bulk
    if(detailWeight){
      const coarse=texture3D(field,q.mul(5.19).add(cell.g.mul(.14))).level(0).rgb.toVar()
      const fine=texture3D(field,q.mul(15.83).add(coarse.mul(.104))).level(0).rgb.toVar()
      const ridges=coarse.dot(vec3(.25,.174,.103)).sub(.251)
      const curls=fine.dot(vec3(.108,.103,.062)).sub(.128)
      const edges=ridges.add(curls.mul(detailWeight).mul(.78)).mul(detailWeight)
      mass=bulk.add(edges.mul(smoothstep(1.052,1.229,bulk)).mul(.82))
    }
    return smoothstep(1.194,1.36,mass).mul(profile).mul(smoothstep(0,.08,coverage))
  }
  return {density,height,low,thickness,extinction:14}
}

// Each collision broadens the angular distribution of the scattered
// light. Use the same orders as the older sky, in radiance per unit sun.
function scattering(mu){
  const phase=g=>float((1-g*g)/(4*Math.PI)).div(mu.mul(-2*g).add(1+g*g).max(.001).pow(1.5))
  const lobes=cloudOrders.map(({energy,forward,back})=>
    mix(phase(back),phase(forward),.73).mul(energy).toVar())
  return tau=>{
    const sum=float(0).toVar()
    for(const [i,{scale}] of cloudOrders.entries())sum.addAssign(tau.mul(-scale).exp().mul(lobes[i]))
    return sum
  }
}

function path(volume,start,dir,project=false){
  // Shadow rays always point up. From a high camera the view can
  // enter through the top of the slab and leave through its base.
  const y=project?dir.y.max(.006):dir.y.lessThan(0).select(dir.y.min(-1e-6),dir.y.max(1e-6))
  // A point on the plane can already be above the base. Its shadow
  // still includes the part below the plane on the same sunlight ray.
  const base=float(volume.low).sub(start.y).div(y)
  const top=float(volume.low+volume.thickness).sub(start.y).div(y)
  const enter=(project?base:base.min(top).max(0)).toVar()
  const end=(project?top:base.max(top)).min(60)
  // Keep nearby rays on the same shells. Repartitioning a cloud into
  // equal intervals per elevation moves all its samples every time the
  // count rounds up. Coarser spacing with distance bounds the cost.
  const origin=enter.min(0)
  const shell=t=>t.sub(origin).max(0).div(2).add(1).log()
  const begin=shell(enter).toVar(),stop=shell(end).toVar()
  const k=stop.sub(begin).div(94).max(.0115).toVar()
  const a=begin.div(k).floor().toVar()
  const n=stop.div(k).ceil().sub(a).toVar()
  const scale=k.exp().sub(1).toVar()
  function at(i){
    const r=a.add(i.toFloat()).mul(k).exp().mul(2).toVar()
    const step=r.mul(scale).toVar()
    const t=origin.add(r.sub(2)).add(step.mul(.5)).toVar()
    return {t,step}
  }
  return {n,at}
}

// Both hemispheres meet at the original texel spacing. The ground
// occupies fewer rows. Bend its elevation more rapidly to reach the
// nadir with the same derivative at the horizon.
const above=512,below=192
export const cloudRows={above,below,bend:(2-below/above)*(above/below)**2}

export function cloudySkyNode(volume,state,air,light){
  const {key,solar=key,eye,direct,indirect,coverage}=state
  const {density,height,extinction}=volume
  return Fn(()=>{
    const angle=uv().x.sub(.5).mul(2*Math.PI)
    // Finer sampling near the horizon where whole banks are foreshortened.
    const {above,below,bend}=cloudRows
    const q=uv().y.mul((above+below)/above).sub(below/above)
    const rise=q.mul(q.max(q.mul(-bend)).add(1)).mul(Math.PI/4)
    const dir=vec3(cos(angle).mul(cos(rise)),sin(rise),sin(angle).mul(cos(rise))).toVar()
    const mu=dir.dot(key).clamp(-1,1).toVar()
    const {n,at}=path(volume,eye,dir)
    const result=vec4(0).toVar(),distance=float(0).toVar()
    If(coverage.greaterThan(0).and(n.greaterThan(0)),()=>{
      const phase=scattering(mu)
      Loop({start:0,end:n.toInt(),type:'int'},({i})=>{
        const {t,step}=at(i)
        const p=eye.add(dir.mul(t)).toVar()
        const detail=smoothstep(4,21,t).oneMinus()
        const amount=density(p,state,detail).toVar()
        If(amount.greaterThan(.001),()=>{
          const optical=amount.mul(.037).toVar()
          for(const [d,w] of [[.071,.084],[.19,.155],[.38,.24],[.67,.36],[1.17,.61],[1.97,1.02]])
            optical.addAssign(density(p.add(key.mul(d)),state).mul(w))
          const beam=direct.mul(phase(optical.mul(extinction)))
          const fill=indirect.mul(height(p).mul(.95).add(.76))
          const opacity=amount.mul(step).mul(-extinction).exp().oneMinus()
          const weight=result.a.oneMinus().mul(opacity).toVar()
          result.addAssign(vec4(beam.add(fill),1).mul(weight))
          distance.addAssign(weight.mul(t))
        })
        If(result.a.greaterThan(.996),()=>{Break()})
      })
    })
    distance.divAssign(result.a.max(.00001))
    // The cloud removes distant sky, leaving foreground air. Its own
    // light also travels through that column before reaching the observer.
    const midpoint=dir.y.mul(distance).mul(.5).add(state.altitude??0).max(0)
    const gas=vec3(...earth.gas).mul(midpoint.mul(-1/earth.gasHeight).exp())
    const dust=midpoint.mul(-1/earth.dustHeight).exp().mul(air.dust)
    const through=gas.add(dust).mul(distance.negate()).exp()
    const sky=light(dir.y,solar.y,dir.dot(solar).clamp(-1,1),vec2(distance,result.a))
    return vec4(sky.add(through.mul(result.rgb)),result.a.oneMinus())
  })()
}

export function cloudShadowNode(volume,state){
  const {key,eye,right,up,coverage}=state
  const {density,extinction}=volume
  return Fn(()=>{
    const plane=uv().sub(.5).mul(shadowSpan*.001)
    const origin=eye.add(right.mul(plane.x)).add(up.mul(plane.y)).toVar()
    const {n,at}=path(volume,origin,key,true)
    const optical=float(0).toVar()
    If(coverage.greaterThan(0).and(n.greaterThan(0)).and(key.y.greaterThan(0)),()=>{
      Loop({start:0,end:n.toInt(),type:'int'},({i})=>{
        const {t,step}=at(i)
        optical.addAssign(density(origin.add(key.mul(t)),state,smoothstep(4,21,t).oneMinus()).mul(step).mul(extinction))
        If(optical.greaterThan(7),()=>{Break()})
      })
    })
    return vec4(vec3(optical.negate().exp()),1)
  })()
}
