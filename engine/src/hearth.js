import {movingObject} from './scene/motion.js'
import * as T from "../node_modules/three/build/three.webgpu.js"
import {Fn,If,vec2,vec3,vec4,uniform,textureLoad,ivec2,texture,mix,smoothstep} from "../node_modules/three/build/three.tsl.js"

// Authored openings are piece-local. A project can infer a world-space
// opening from an older asset when it has no explicit list.
export function chimneys(sources,infer){
  const list=[]
  const point=new T.Vector3()
  for(const {root,placement,piece} of sources){
    if(!placement||movingObject(root))continue
    const authored=placement.chimneys??piece.chimneys
    if(authored!==undefined){
      if(!Array.isArray(authored))throw TypeError('Expected local chimney positions')
      for(const xyz of authored){
        if(!Array.isArray(xyz)||xyz.length!==3||!xyz.every(Number.isFinite))throw TypeError('Expected local chimney point')
        list.push(point.fromArray(xyz).applyMatrix4(root.matrixWorld).clone())
      }
      continue
    }
    const opening=infer?.(root,piece,placement)
    if(opening)list.push(opening)
  }
  return list
}

// Project parallel plume axes into a sheared XZ grid. Only the closest
// flue is needed per cell, independent of the town's chimney count.
const dx=.56,dz=-.28
export function hearthMap(limits,sources,storage){
  const [l,r,t,b]=limits??[-50,50,-50,50]
  const ox=l-26,oz=t-12,sx=r-l+38,sz=b-t+34
  const w=Math.min(768,Math.ceil(sx*4)),h=Math.min(768,Math.ceil(sz*4))
  const data=storage??new Float32Array(w*h*4)
  if(storage)data.fill(0)
  if(!sources.length)return {w,h,data,ox,oz,sx,sz}
  const distance=new Float32Array(w*h).fill(Infinity)
  for(const p of sources){
    const u=p.x-dx*p.y-ox,v=p.z-dz*p.y-oz
    const power=.63+.39*Math.sin(7.29*p.x+2.535*p.z)
    const x0=Math.max(0,Math.floor((u-5)*w/sx)),x1=Math.min(w-1,Math.floor((u+5)*w/sx))
    const z0=Math.max(0,Math.floor((v-5)*h/sz)),z1=Math.min(h-1,Math.floor((v+5)*h/sz))
    for(let z=z0;z<=z1;z++)for(let x=x0;x<=x1;x++){
      const i=x+z*w
      const d=((x+.5)*sx/w-u)**2+((z+.5)*sz/h-v)**2
      if(d>25||distance[i]<=d)continue
      distance[i]=d
      data[4*i]=p.x
      data[4*i+1]=p.y
      data[4*i+2]=p.z
      data[4*i+3]=power
    }
  }
  return {w,h,data,ox,oz,sx,sz}
}

export function plumes(limits,noise,clock,controls,own,floor=2){
  const layout=hearthMap(limits,[])
  const {w,h,ox,oz,sx,sz}=layout
  const field=own(new T.DataTexture(layout.data,w,h,T.RGBAFormat,T.FloatType))
  field.needsUpdate=true
  const active=uniform(0)
  const wind=vec2(dx,dz)
  function setup(list){
    hearthMap(limits,list,field.image.data)
    field.needsUpdate=true
    active.value=+(list.length>0)
  }
  function inject(p,dir,length,light){
    return Fn(()=>{
      const result=vec4(0).toVar()
      If(controls.chimneySmoke.mul(controls.plumeDetail.oneMinus()).mul(active).greaterThan(0).and(p.y.greaterThan(floor)),()=>{
        const project=v=>v.xz.sub(wind.mul(v.y))
        const st=project(p).sub(vec2(ox,oz)).div(vec2(sx,sz))
        const src=textureLoad(field,ivec2(st.clamp().mul(vec2(w,h)).min(vec2(w-1,h-1)))).toVar()
        If(src.w.greaterThan(0),()=>{
          const delta=p.sub(src.xyz)
          const axis=project(dir)
          const weight=axis.dot(axis).max(.013)
          const half=length.mul(.5)
          const closest=project(delta).dot(axis).negate().div(weight).clamp(half.negate(),half)
          const sample=delta.add(dir.mul(closest)).toVar()
          const height=sample.y
          If(height.greaterThan(0).and(height.lessThan(9)),()=>{
            const offset=src.xz.mul(.23)
            const t=clock.mul(.71)
            const advection=height.sub(t)
            const q=project(sample)
            const eddy=texture(noise,offset.add(q.mul(.16)).add(advection.mul(vec2(.083,.037)))).level(0)
            const center=eddy.rg.sub(.5).mul(height.mul(.31).add(.054))
            const swirl=q.add(center).toVar()
            // A gust only takes hold above the pot. Evaluate at the
            // projected height so the bend stays attached to each
            // surveyed source when the camera moves along the street.
            if(controls.crosswind){
              const gust=src.x.mul(.39).sub(src.z.mul(.17)).add(advection.mul(1.24))
              const reach=smoothstep(.05,4.6,height)
              const bow=gust.sin().mul(.57).add(gust.mul(1.79).cos().mul(.21))
              swirl.addAssign(vec2(.39,.89).mul(bow).mul(reach))
            }
            const flecks=texture(noise,offset.add(swirl.mul(.27)).add(advection.mul(vec2(.04,.21)))).level(0)
            const shape=flecks.r.mul(.34).add(eddy.g.mul(.41)).add(flecks.b.mul(.25))
            const radius=height.mul(controls.crosswind?.318:.238).add(.32).mul(shape.mul(.85).add(.72))
            const core=swirl.dot(swirl).div(radius.mul(radius)).mul(-2.4).exp()
            const optical=core.mul(smoothstep(.036,.78,shape).mul(.78).add(.22)).mul(smoothstep(.1,8.9,height).oneMinus())
              .mul(radius.mul(1.22).div(weight.sqrt().mul(length).max(.005)).min(1))
              .mul(src.w).mul(2.9)
            const ember=vec3(.19,.052,.017).mul(height.mul(-2.9).exp()).mul(controls.lanterns)
            const albedo=mix(vec3(.065,.070,.089),vec3(.26,.27,.29),shape)
            result.assign(vec4(light.mul(albedo).add(ember),1).mul(optical))
          })
        })
      })
      return result
    })()
  }
  return {setup,inject}
}
