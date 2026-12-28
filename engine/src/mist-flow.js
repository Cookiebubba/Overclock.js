import * as T from "../node_modules/three/build/three.webgpu.js"
import {Fn,If,Loop,uniform,uniformArray,screenCoordinate,float,vec2,vec4,smoothstep,mix,texture} from "../node_modules/three/build/three.tsl.js"

const rate=30
export function gustInput({pos,radius=3.2,force=7,spin=.28}={}){
  const xyz=pos?.isVector3?pos.toArray():pos
  if(!Array.isArray(xyz)||xyz.length!==3||!xyz.every(Number.isFinite))
    throw TypeError('Expected finite gust position')
  if(!Number.isFinite(radius)||radius<.5||radius>14||!Number.isFinite(force)||force<0||force>20||
    !Number.isFinite(spin)||Math.abs(spin)>1)throw RangeError('Invalid gust')
  return {pos:[...xyz],radius,force,spin}
}

// The game clock drives both wind and impulses. Moving root objects leave
// wakes only while near the street. Ignore large corrections and teleports.
export function airSources(){
  const max=16,live=[]
  const centre=Array.from({length:max},()=>new T.Vector4())
  const speed=centre.map(()=>new T.Vector4())
  const origins=uniformArray(centre,'vec4'),velocity=uniformArray(speed,'vec4')
  const count=uniform(0,'int')
  let previous=new WeakMap()
  const p=new T.Vector3()
  function gust(options){
    const entry=gustInput(options)
    if(live.length>=8)live.shift()
    live.push(entry)
    return true
  }
  function tick(actors,dt){
    let n=0
    for(const {pos:[x,y,z],radius,force,spin} of live){
      centre[n].set(x,z,1/radius,y)
      speed[n++].set(0,0,force,spin)
    }
    live.length=0
    if(actors&&!actors.visible)previous=new WeakMap()
    if(actors?.visible&&dt>0)for(const actor of actors.children){
      if(!actor.visible){previous.delete(actor);continue}
      actor.getWorldPosition(p)
      const last=previous.get(actor)
      if(!last){previous.set(actor,p.clone());continue}
      const dx=(p.x-last.x)/dt,dz=(p.z-last.z)/dt
      last.copy(p)
      const v=Math.hypot(dx,dz)
      if(n===max||v<.28||v>18)continue
      centre[n].set(p.x,p.z,1/.83,p.y)
      speed[n++].set(dx*.34,dz*.34,Math.min(v*.31,2.8),.08)
    }
    count.value=n
    return n
  }
  return {tick,gust,count,centre,speed,origins,velocity,get pending(){return live.length},clear(){
    live.length=count.value=0
    previous=new WeakMap()
  }}
}

// An XZ velocity and vapour layer under the 3D lighting grid. Transport
// velocity, pressure and suspended droplets, then apply a local pressure
// gradient and retain compression at the advancing fronts.
export function mistFlow({limits,noise,roof,own,ultra,channel}){
  const [left,right,z0,z1]=limits??[-50,50,-50,50]
  const span=vec2(right-left,z1-z0)
  const width=ultra?512:384
  const height=Math.max(128,Math.min(width*2,Math.round(width*(z1-z0)/(right-left))))
  const step=vec2(1/width,1/height)
  const dx=vec2(1/width,0),dz=vec2(0,1/height)
  const scale=Math.max(.01,(right-left)/width)
  const inputs=airSources(),init=uniform(1),time=uniform(0),active=uniform(0)
  const target=()=>own(new T.RenderTarget(width,height,{type:T.HalfFloatType,depthBuffer:false}))
  const field=target(),work=target()
  const at=(buffer,point)=>texture(buffer.texture,point).level(0)
  function stage(program){
    const material=own(new T.NodeMaterial())
    material.fragmentNode=program
    material.depthTest=material.depthWrite=false
    return new T.QuadMesh(material)
  }
  const uv=screenCoordinate.xy.mul(step)
  const advect=stage(Fn(()=>{
    const world=uv.mul(span).add(vec2(left,z0)).toVar()
    const seed=world.mul(.064).add(time.mul(vec2(-.019,.006)))
    const back=texture(noise,seed).level(0)
    const ripple=texture(noise,world.mul(.21).add(back.rg.mul(.28)).add(time.mul(.018))).level(0)
    const wind=vec2(.53,-.14).add(back.rg.sub(.5).mul(1.25)).add(ripple.rg.sub(.5).mul(.47))
    const cloud=back.r.mul(.72).add(ripple.r.mul(.25)).add(ripple.g.mul(.21))
    const ambient=smoothstep(.46,.698,cloud).mul(.9).add(.12)
    const motion=wind.toVar(),mass=ambient.toVar(),pressure=float(0).toVar()
    If(init.lessThan(.5),()=>{
      const sample=at(field,uv)
      const q=uv.sub(sample.rg.div(span).div(rate))
      const prior=at(field,q).toVar()
      motion.assign(mix(prior.rg,wind,.044))
      pressure.assign(prior.b.mul(.92))
      mass.assign(mix(prior.a,ambient,.017))
      const top=roof.sample(uv).level(0).r.mul(255/7).sub(5)
      let river=float(0)
      if(channel)river=smoothstep(0,.43,world.x.sub(channel.left).min(float(channel.right).sub(world.x))
        .min(world.y.sub(channel.start)).min(float(channel.end).sub(world.y)))
      Loop({start:0,end:inputs.count,type:'int'},({i})=>{
        const src=inputs.origins.element(i),impulse=inputs.velocity.element(i)
        const offset=world.sub(src.xy).mul(src.z)
        const distance=offset.length()
        const landGap=src.w.sub(top).abs()
        const waterGap=src.w.sub(channel?.level??0).abs()
        const reach=smoothstep(.18,1,distance).oneMinus()
          .mul(smoothstep(.72,2.3,mix(landGap,waterGap.min(landGap),river)).oneMinus())
        const radial=offset.div(distance.max(.026))
        const swirl=vec2(radial.y.negate(),radial.x).mul(impulse.w)
        const force=radial.add(swirl).mul(impulse.z).add(impulse.xy)
        motion.addAssign(force.mul(reach))
        mass.mulAssign(reach.mul(impulse.z.mul(.104).min(.88)).oneMinus())
      })
    })
    return vec4(motion.clamp(-12,12),pressure,mass)
  })())
  const resolve=stage(Fn(()=>{
    const v=at(work,uv).toVar()
    const l=at(work,uv.sub(dx)),r=at(work,uv.add(dx)),b=at(work,uv.sub(dz)),t=at(work,uv.add(dz))
    const spread=r.r.sub(l.r).add(t.g.sub(b.g)).mul(.5)
    const average=l.add(r).add(b).add(t).mul(.25)
    const pressure=average.b.sub(spread.mul(.55))
    const gradient=vec2(r.b.sub(l.b),t.b.sub(b.b)).mul(.27)
    const speed=mix(v.rg,average.rg,.087).sub(gradient)
    const mass=v.a.sub(spread.mul(1/(rate*scale)).mul(v.a.max(.34))).clamp(0,2.75)
    return vec4(speed.clamp(-12,12),pressure.clamp(-5,5),mass)
  })())
  let ticks=0,elapsed=0
  const run=(renderer,first)=>{
    init.value=+first
    renderer.setRenderTarget(work)
    advect.render(renderer)
    renderer.setRenderTarget(field)
    resolve.render(renderer)
  }
  function advance(r,dt,s,actors){
    if(!(s.fogFlow&&s.froxelFog&&s.volumetrics&&s.groundMist)){
      if(active.value||inputs.pending)inputs.clear()
      active.value=ticks=elapsed=0
      return
    }
    const prior=r.getRenderTarget()
    try{
      if(!active.value){
        time.value=0
        run(r,true)
        active.value=1
      }
      // Carry fractional ticks between renders. Bound catch-up on long stalls.
      elapsed+=Math.min(.2,dt)
      let n=Math.floor(elapsed*rate+1e-7)
      if(n>0){
        elapsed-=n/rate
        const m=n
        while(n>0){
          time.value=++ticks/rate
          inputs.tick(n===m?actors:null,m/rate)
          run(r,false)
          n--
        }
      }
    }finally{r.setRenderTarget(prior)}
  }
  function vapor(q,gap,shape,eddy,river,water,inside,density,top,y){
    const value=density.toVar()
    // A bridge deck and the water below it occupy the same XZ column.
    const deck=river.mul(smoothstep(-.94,-.45,top)).mul(smoothstep(1.,1.8,top).oneMinus())
      .mul(smoothstep(-.31,.04,y.sub(top)))
    const level=mix(gap,y.sub(top),deck)
    const onWater=river.mul(deck.oneMinus())
    If(active.greaterThan(0).and(level.greaterThan(-.2)).and(level.lessThan(2)),()=>{
      const location=q.add(eddy.rg.sub(.5).mul(.61).add(shape.rg.sub(.5).mul(.24)).div(span))
      const cell=at(field,location).toVar()
      const wind=cell.rg.length()
      const cloud=cell.a.mul(eddy.r.mul(1.37).add(.286)).add(cell.b.max(0).mul(.17)).toVar()
      const drift=smoothstep(.21,.94,cloud)
      const front=smoothstep(.65,4.8,wind).mul(smoothstep(.38,1.3,cloud))
      const height=drift.mul(.81).add(.21).add(wind.min(3).mul(.13)).add(front.mul(.58)).mul(onWater.mul(.32).oneMinus())
      const fall=smoothstep(.05,1.14,level.div(height)).oneMinus().mul(smoothstep(-.16,.07,level))
      const billow=fall.mul(inside).mul(water).mul(drift).mul(cloud.min(1.6)).mul(front.mul(.97).add(1))
      value.assign(density.mul(cell.a.mul(.92).clamp(.025,1)).add(billow.mul(onWater.mul(.83).oneMinus()).mul(.4)))
    })
    return value
  }
  return {advance,active,vapor,gust:inputs.gust,field,get ticks(){return ticks}}
}
