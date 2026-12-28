import { Color,Vector4 } from "../node_modules/three/build/three.webgpu.js"
import { Loop,If,vec2,vec3,vec4,uniform,uniformArray,texture,smoothstep,mix } from "../node_modules/three/build/three.tsl.js"

// Density is extinction in inverse metres. Emission and single scatter
// are source radiance per unit extinction. No layer relies on draw order.
function triple(v,min=-Infinity) {
  const a=v?.isVector3?[v.x,v.y,v.z]:v
  if(!Array.isArray(a)||a.length!==3||!a.every(x=>Number.isFinite(x)&&x>=min))throw TypeError('Invalid volume vector')
  return [...a]
}
function colour(v){
  if(v?.isColor)return triple(v.toArray(),0)
  if(Number.isInteger(v)&&v>=0&&v<=0xffffff)return new Color(v).toArray()
  return triple(v,0)
}
function scalar(x,a,b){
  if(!Number.isFinite(x)||x<a||x>b) throw RangeError('Invalid volume parameter')
  return x
}
const defaults={pos:[0,0,0],radius:1,color:0xe0e4eb,emission:0,velocity:[0,0,0],density:1,noise:.8,flow:1,life:1.5}
function normalize(patch,base=defaults){
  for(const k of Object.keys(patch))if(!Object.hasOwn(defaults,k))throw TypeError('Unknown volume field '+k)
  const {pos,velocity,radius,color,emission,density,noise,flow,life}={...base,...patch}
  return {pos:triple(pos),velocity:triple(velocity),color:colour(color),emission:colour(emission),
    radius:triple(typeof radius==='number'?[radius,radius,radius]:radius,.01),
    density:scalar(density,0,100),noise:scalar(noise,0,1),flow:scalar(flow,-20,20),
    life:life===Infinity?life:scalar(life,.001,1e5)}
}

export function createVolumes(limit){
  const live=[]
  const slots=()=>Array.from({length:limit},()=>new Vector4())
  const centre=slots(),shape=slots(),albedo=slots(),emitted=slots()
  const bounds=uniformArray(centre,'vec4'),radii=uniformArray(shape,'vec4')
  const colors=uniformArray(albedo,'vec4'),sources=uniformArray(emitted,'vec4')
  const count=uniform(0,'int')
  function spawn(options={}){
    let state=normalize(options),age=0,manual=false
    const origin=[...state.pos]
    const api={
      get age(){return age},
      get active(){return live.includes(entry)},
      update(patch){
        if(!api.active)return false
        state=normalize(patch,state)
        if(patch.pos!==undefined)for(let j=0;j<3;j++)origin[j]=state.pos[j]
        return true
      },
      seek(seconds){
        if(!Number.isFinite(seconds))throw TypeError('Expected a finite volume age')
        if(!api.active)return false
        manual=true
        age=seconds
        return true
      },
      remove(){
        const i=live.indexOf(entry)
        if(i<0)return false
        live.splice(i,1)
        return true
      }
    }
    const entry=(dt,i)=>{
      if(!manual)age+=dt
      const {pos,radius,density,color,emission,noise,flow,velocity,life}=state
      if(age>=life||age<0){
        if(!manual)return false
        // Keep a dormant reservation safe to seek back into range.
        centre[i].set(0,0,0,0)
        shape[i].set(1,1,1,0)
        albedo[i].set(0,0,0,0)
        emitted[i].set(0,0,0,0)
        return true
      }
      for(let axis=0;axis<3;axis++)pos[axis]=manual?origin[axis]+velocity[axis]*age:pos[axis]+velocity[axis]*dt
      centre[i].set(...pos,density*Math.min(1,(life-age)/Math.min(.45,life*.3)))
      shape[i].set(1/radius[0],1/radius[1],1/radius[2],age)
      albedo[i].set(...color,noise)
      emitted[i].set(...emission,flow)
      return true
    }
    if(live.length>=limit)live.shift()
    live.push(entry)
    return api
  }
  function step(dt,enabled){
    let used=0
    for(const entry of live)if(entry(dt,used))live[used++]=entry
    live.length=used
    count.value=enabled?used:0
  }

  // Integrate the intersection with the actual slice segment, even for a
  // distant plume smaller than one Z step. Midpoint-only sampling pops.
  function inject(noise,p,dir,length,light){
    const result=vec4(0).toVar()
    const half=length.mul(.5)
    Loop({start:0,end:count,type:'int'},({i})=>{
      const src=bounds.element(i),scale=radii.element(i)
      const local=p.sub(src.xyz).mul(scale.xyz)
      const ray=dir.mul(scale.xyz)
      const a=ray.dot(ray).max(1e-8)
      const closest=local.dot(ray).negate().div(a)
      const perpendicular=local.add(ray.mul(closest))
      const h2=perpendicular.dot(perpendicular).oneMinus().div(a)
      const reach=h2.max(0).sqrt()
      const lo=closest.sub(reach).max(half.negate()),hi=closest.add(reach).min(half)
      If(hi.greaterThan(lo),()=>{
        const q=local.add(ray.mul(hi.add(lo).mul(.5))).toVar()
        const col=colors.element(i),fire=sources.element(i)
        const t=scale.w.mul(fire.w)
        const swirl=q.xz.mul(.76).add(q.y.mul(vec2(.325,-.72))).add(t.mul(vec2(.039,.21)))
          .add(src.xz.mul(.031))
        const warp=texture(noise,swirl.mul(.68)).level(0).rg.sub(.5)
        const base=texture(noise,swirl.add(warp.mul(.42))).level(0).r
        const detail=texture(noise,q.xy.mul(2.2).sub(q.z.mul(.92)).sub(t.mul(.27)).add(warp)).level(0).r
        const clumps=smoothstep(.33,.68,base.mul(.65).add(detail.mul(.35)))
        const body=q.dot(q).oneMinus().max(0)
        const density=mix(1,clumps.mul(2),col.w).mul(body.mul(body)).mul(src.w)
          .mul(hi.sub(lo).div(length.max(.0001)))
        const source=light.mul(col.rgb).add(fire.rgb.mul(body.mul(body)))
        result.addAssign(vec4(source,1).mul(density))
      })
    })
    return result
  }
  return {live,spawn,step,inject,clear(){live.length=count.value=0}}
}
