import {computeCount,colourPass} from './render/three-adapter.js'
import * as T from "../node_modules/three/build/three.webgpu.js"
import { Fn, If, vec2, vec3, vec4, float, uniform, uniformArray, instanceIndex, instancedArray, sin, cos,
  positionView, cameraWorldMatrix, smoothstep, texture, texture3D, textureLoad, ivec2, screenUV, uv, mix } from "../node_modules/three/build/three.tsl.js"
import { weatherNoise } from './weather.js'
import { effectTiles } from './effect-tiles.js'
import { curlTexture,particlePlan,packet } from './particle-field.js'

const units=n=>Array.from({length:n},()=>new T.Vector4())

export function collect(fx,settings){
  const impacts=settings.effects?fx.motes.children.slice(-fx.budget.emitters):[]
  const marks=settings.decals && settings.projectedDecals?fx.stains.children.filter(o=>!o.userData.projector).slice(-fx.budget.marks):[]
  return {impacts,marks}
}

function layer(scene,segments,objects){
  const plane=new T.PlaneGeometry(1,1,segments,1)
  const geom=new T.InstancedBufferGeometry()
  geom.index=plane.index
  for(const [key,value] of Object.entries(plane.attributes)) geom.setAttribute(key,value)
  const m=new T.MeshBasicNodeMaterial({transparent:true,side:T.DoubleSide,fog:false,
    depthTest:false,depthWrite:false,blending:T.AdditiveBlending})
  m.forceSinglePass=true
  const mesh=new T.Mesh(geom,m)
  mesh.frustumCulled=false
  mesh.renderOrder=objects.length
  scene.add(mesh)
  objects.push(m,geom)
  return {m,geom,enable(n){mesh.visible=n>0;geom.instanceCount=n}}
}

export function spellPass(fx,source,depth,s,{reserveDense=true,receiver:mask,writeMask=false,media}={}){
  const {emitters:limit,particles:count,denseParticles:maximum,marks:maxMarks}=fx.budget
  // A fixed layout can reserve only the packets the recipe can use.
  // The older map can change density at runtime and keeps its headroom.
  const stride=Math.ceil((reserveDense?maximum:count)/packet)*packet
  const plan=particlePlan(limit,stride)
  const blocks=units(limit*stride/packet),forces=units(limit)
  const pages=uniformArray(blocks,'vec4'),force=uniformArray(forces,'vec4')
  const curl=curlTexture()
  const physics=units(limit),weights=units(limit),patterns=units(maxMarks)
  const profile=uniformArray(physics,'vec4'),amount=uniformArray(weights,'vec4'),shape=uniformArray(patterns,'vec4')
  const objects=[],field=new T.Scene()
  const result=new T.RenderTarget(1,1,{depthBuffer:false,type:T.HalfFloatType})
  const noise=weatherNoise()
  objects.push(noise,result,curl)
  const origins=units(limit),colours=units(limit),paths=units(limit),timings=units(limit)
  const directions=units(limit),axes=uniformArray(directions,'vec4')
  const O=uniformArray(origins,'vec4'),C=uniformArray(colours,'vec4')
  const P=uniformArray(paths,'vec4'),T0=uniformArray(timings,'vec4')
  const centres=units(maxMarks),normals=units(maxMarks),inks=units(maxMarks)
  const mark=uniformArray(centres,'vec4'),normal=uniformArray(normals,'vec4'),ink=uniformArray(inks,'vec4')
  const tiles=effectTiles()
  const nImpacts=uniform(0,'int')
  const eye=uniform(new T.Matrix4()),view=uniform(new T.Matrix4())
  const lens=uniform(new T.Vector4()),extent=uniform(new T.Vector2())
  const distortion=uniform(0),collide=uniform(0)

  // Reproject the world under each pixel to its mark plane. The lines are
  // thin annuli, broken radial ticks, two woven orbits and eight compass rays.
  const back=new T.NodeMaterial()
  back.depthTest=back.depthWrite=false
  back.fragmentNode=Fn(()=>{
    const st=uv()
    const z=texture(depth,st).z
    const ray=vec3(st.sub(.5).mul(vec2(2,-2)).add(lens.zw).div(lens.xy),-1)
    const world=eye.mul(vec4(ray.mul(z),1)).xyz.toVar()
    // Take derivatives before the tile and surface tests diverge.
    const dx=world.dFdx().toVar(),dy=world.dFdy().toVar()
    const receiver=dx.cross(dy).normalize().toVar()
    const diffuse=vec3(0).toVar()
    const impulse=writeMask?float(0).toVar():null
    const offset=vec2(0).toVar()
    const tile=tiles.lookup(st)
    const receive=mask?texture(mask,st).r:float(1)
    tiles.each(tile.x,i=>{
      const entry=mark.element(i)
      const delta=world.sub(entry.xyz).div(entry.w).toVar()
      const n=normal.element(i).xyz
      const gap=delta.dot(n)
      If(receive.greaterThan(.5).and(delta.dot(delta).lessThan(1.05)).and(gap.abs().lessThan(.27)),()=>{
        const radial=delta.sub(n.mul(gap))
        const r=radial.length()
        const axis=n.y.abs().lessThan(.9).select(vec3(0,1,0),vec3(0,0,1)).cross(n).normalize()
        const u=radial.dot(axis),v=radial.dot(n.cross(axis))
        const a=v.atan(u).add(normal.element(i).w)
        // The gradient of distance to the line sets its footprint on
        // the raster. Add the pixel box variance (1/12) to that of the
        // smoothstep stroke (2/15), keeping its integrated light.
        const unit=radial.div(r.max(.0001)).div(entry.w).toVar()
        const across=n.cross(unit).div(r.max(.1))
        const spread=direction=>dx.dot(direction).pow2().add(dy.dot(direction).pow2()).mul(.625).min(.0625)
        const band=spread(unit).toVar()
        const line=(radius,width,slope)=>{
          const variance=slope?spread(unit.sub(across.mul(slope))):band
          const extent=variance.add(width*width).sqrt().toVar()
          return smoothstep(0,extent,r.sub(radius).abs()).oneMinus().mul(width).div(extent)
        }
        const border=line(.956,.016).add(line(.895,.008)).add(line(.732,.014))
        const ticks=line(.814,.058).mul(cos(a.mul(64)).max(0).pow(3))
        const s=sin(a.mul(4)),c=cos(a.mul(4))
        const knot=line(s.mul(.175).add(.525),.014,c.mul(.7))
          .add(line(c.mul(.175).add(.525),.014,s.mul(-.7)))
        const rays=cos(a.mul(8)).max(0).pow(32).mul(line(.47,.25))
        const sigil=border.add(ticks).add(knot).add(rays).add(line(.235,.009))
        const alignment=smoothstep(.23,.75,n.dot(receiver).abs())
        const fade=smoothstep(.036,.18,gap.abs()).oneMinus().mul(ink.element(i).w).mul(alignment)
        const style=shape.element(i)
        const coverage=mix(mix(sigil.add(.025),border,style.x),smoothstep(.7,.98,r).oneMinus(),style.y)
          .mul(smoothstep(0,.018,style.z.sub(r).add(.018)))
        const add=ink.element(i).rgb.mul(coverage.mul(fade))
        diffuse.addAssign(add)
        if(writeMask)impulse.addAssign(add.r.max(add.g).max(add.b).mul(style.w))
      })
    })
    If(distortion.greaterThan(0),()=>{
      tiles.each(tile.y,i=>{
        const e=O.element(i)
        const centre=view.mul(vec4(e.xyz,1)).xyz
        const range=centre.z.negate()
        If(range.greaterThan(.35).and(range.lessThan(z.add(.35))),()=>{
          const p=ray.xy.mul(range).sub(centre.xy).div(e.w)
          const r=p.length()
          const t=T0.element(i)
          const shell=r.sub(t.x.mul(2.12).add(.18)).abs()
          const wave=smoothstep(.012,.127,shell).oneMinus().mul(.007)
          const billow=smoothstep(0,.68,r).oneMinus().mul(.018)
          const drift=texture(noise,p.mul(.49).add(t.x)).level(0).rg.sub(.5)
          offset.addAssign(p.mul(wave).add(drift.mul(billow)).mul(t.y).mul(amount.element(i).z))
        })
      })
    })
    const base=texture(source,st.add(offset).clamp()).rgb
    // Alpha carries the amount of new light. Sparks add opacity later.
    // Distortion can be toggled at runtime on the older map.
    if(writeMask)If(distortion.greaterThan(0),()=>{
      const change=base.sub(texture(source,st).level(0).rgb).abs()
      impulse.addAssign(change.r.max(change.g).max(change.b))
    })
    if(media){
      // Keep the HDR image available to caller shaders. Only the
      // change from the world will be composed over the local air.
      const light=base.add(diffuse).toVar()
      If(diffuse.dot(diffuse).greaterThan(0).or(distortion.greaterThan(0)),()=>{
        const pass=media.atRange(ray.length().mul(z),st).a.toVar()
        const input=texture(source,st).level(0).rgb
        light.assign(mix(input,light,pass))
        if(impulse)impulse.mulAssign(pass)
      })
      return vec4(light,impulse??1)
    }
    return vec4(base.add(diffuse),impulse??1)
  })()
  const copy=new T.QuadMesh(back)
  objects.push(back)

  const right=cameraWorldMatrix.mul(vec4(1,0,0,0)).xyz
  const up=cameraWorldMatrix.mul(vec4(0,1,0,0)).xyz
  const edge=uv().sub(.5).mul(2)
  const fadeAtDepth=()=>{
    const z=texture(depth,screenUV).z
    const fade=z.lessThan(.001).select(1,smoothstep(-.01,.096,z.add(positionView.z)))
    return media?fade.mul(media.atRange(positionView.length()).a):fade
  }

  // Narrow cores, corkscrew filaments and a fragmented sheath share the
  // same swept centre line, from a world-space casting point to the hit.
  const trail=layer(field,112,objects)
  const strands=9
  const slot=instanceIndex.div(strands).toInt()
  const lane=instanceIndex.mod(strands).toFloat()
  const time=T0.element(slot)
  const t=uv().x
  const p=O.element(slot),start=P.element(slot)
  const arc=sin(t.mul(Math.PI)).max(0)
  const axis=p.xyz.sub(start.xyz).normalize()
  const across=axis.cross(vec3(.01,1,0)).normalize()
  const lift=across.cross(axis)
  const phase=t.mul(9).sub(time.x.mul(7.3)).add(time.w)
  const angle=phase.add(lane.mul(2.4))
  const radius=lane.mul(.031).mul(arc).mul(p.w)
  const wobble=sin(t.mul(47).sub(time.x.mul(22)).add(lane)).mul(.037)
    .add(sin(t.mul(133).add(lane)).mul(.012)).mul(arc)
  const sweep=sin(t.mul(4.1).add(time.w)).mul(.39).mul(arc).mul(p.w)
  const track=mix(start.xyz,p.xyz,t)
    .add(across.mul(cos(angle).mul(radius).add(wobble).add(sweep)))
    .add(lift.mul(sin(angle).mul(radius).add(arc.mul(sin(time.w).mul(.34).add(.14))).add(wobble)))
  const width=lane.lessThan(1).select(.038,lane.lessThan(3).select(.089,.018))
  trail.m.positionNode=track.add(up.mul(edge.y.mul(width).mul(p.w).mul(t.add(.4))))
  const grain=texture(noise,vec2(t.mul(2.7).sub(time.x.mul(1.2)),uv().y.mul(.23).add(lane.mul(.149))))
  const band=edge.y.abs().oneMinus().max(0)
  const breakUp=smoothstep(.26,.66,grain.g.mul(.55).add(grain.r.mul(.45)))
  const power=band.pow(2).mul(breakUp.mul(1.07).add(.08))
  const line=lane.lessThan(1).select(3.4,lane.lessThan(3).select(.41,1.37))
  trail.m.colorNode=C.element(slot).rgb.mul(2.25).add(vec3(.4).mul(band.pow(13)))
  trail.m.opacityNode=power.mul(line).mul(time.y).mul(start.w).mul(fadeAtDepth()).mul(amount.element(slot).y)

  // GPU ballistic trajectories. An intersection with current linear depth
  // clips the proposed segment, then spends its remaining travel in a rebound.
  const capacity=limit*stride
  const states=instancedArray(capacity,'vec4')
  const motion=instancedArray(capacity,'vec4')
  const contacts=instancedArray(capacity,'vec4')
  const positions=instancedArray(capacity,'vec4'),speeds=instancedArray(capacity,'vec4')
  const compute=Fn(()=>{
    const page=pages.element(instanceIndex.div(packet).toInt()).toVar()
    const id=page.x.toInt(),lane=instanceIndex.mod(packet)
    const state=page.y.toUint().add(lane)
    const serial=page.z.add(lane.toFloat())
    const dynamic=force.element(id)
    positions.element(instanceIndex).assign(vec4(0))
    speeds.element(instanceIndex).assign(vec4(0))
    If(id.lessThan(nImpacts).and(lane.toFloat().lessThan(page.w)),()=>{
      const src=O.element(id),params=T0.element(id)
      const seed=serial.add(params.w.mul(23))
      const hash=x=>sin(seed.mul(x)).mul(43758.547).fract()
      const phi=hash(12.812).mul(6.283185)
      const emitter=axes.element(id)
      const physics=profile.element(id)
      const g=vec3(0,physics.z,0)
      const velocity=vec3(cos(phi),hash(43.57).mul(2).sub(1),sin(phi))
        .add(emitter.xyz.mul(.53)).mul(hash(78.123).mul(5.6).add(1.25)).mul(src.w).mul(physics.y).toVar()
      const elapsed=params.x.sub(hash(8.1).mul(.235)).max(0)
      const age=P.element(id).w.greaterThan(0).select(elapsed.mod(.72),elapsed).toVar()
      const pos=src.xyz.add(velocity.mul(age)).sub(g.mul(.5).mul(age.mul(age))).toVar()
      velocity.y.subAssign(age.mul(physics.z))
      const previous=contacts.element(state).toVar()
      const elapsedStep=age.sub(previous.x)
      const bounced=float(0).toVar()
      const affected=collide.greaterThan(0).and(previous.z.greaterThan(0))
        .or(dynamic.x.greaterThan(0)).or(dynamic.y.greaterThan(0))
      If(affected.and(previous.y.equal(emitter.w))
        .and(elapsedStep.greaterThanEqual(0)).and(elapsedStep.lessThan(.2)),()=>{
        const oldVelocity=motion.element(state).xyz
        const lastPoint=states.element(state).xyz
        const flow=texture3D(curl,lastPoint.mul(.32).add(vec3(.013,-.09,.07).mul(params.x))).level(0).rgb
        const wind=flow.mul(2).sub(1).mul(dynamic.x)
        const impulse=wind.sub(g).mul(elapsedStep)
        const after=oldVelocity.add(impulse).mul(dynamic.y.mul(elapsedStep).negate().exp())
        pos.assign(lastPoint.add(after.add(oldVelocity).mul(elapsedStep.mul(.5))))
        velocity.assign(after)
        bounced.assign(previous.z)
      })
      const point=view.mul(vec4(pos,1)).xyz.toVar()
      const dist=point.z.negate()
      const st=point.xy.div(dist.max(.01)).mul(lens.xy).sub(lens.zw).mul(vec2(.5,-.5)).add(.5)
      If(collide.greaterThan(0).and(dist.greaterThan(.05)).and(st.x.greaterThan(0)).and(st.y.greaterThan(0))
        .and(st.x.lessThan(1)).and(st.y.lessThan(1)),()=>{
        const hit=textureLoad(depth,ivec2(st.mul(extent))).z
        const gap=dist.sub(hit)
        const travel=velocity.length().mul(elapsedStep.clamp(.014,.04))
        If(hit.greaterThan(.05).and(gap.greaterThan(0)).and(gap.lessThan(travel)),()=>{
          const neighbor=(x,y)=>{
            const uv2=st.add(vec2(x,y).div(extent)).clamp(0,.9999)
            const z=textureLoad(depth,ivec2(uv2.mul(extent))).z
            const viewRay=vec3(uv2.sub(.5).mul(vec2(2,-2)).add(lens.zw).div(lens.xy),-1)
            return viewRay.mul(z.sub(hit).abs().lessThan(.18).select(z,hit))
          }
          const hitPoint=point.mul(hit.div(dist))
          const dx=neighbor(1,0).sub(hitPoint)
          const dy=neighbor(0,1).sub(hitPoint)
          const norm=dy.cross(dx).add(vec3(0,0,1e-8)).normalize()
          const n=eye.mul(vec4(norm,0)).xyz
          pos.assign(eye.mul(vec4(hitPoint.add(norm.mul(.026)),1)).xyz)
          If(velocity.dot(n).lessThan(0),()=>{velocity.assign(velocity.reflect(n).mul(.43))})
          bounced.assign(1)
        })
      })
      const fade=params.y.mul(age.mul(1.25).oneMinus().clamp()).mul(age.greaterThan(0).toFloat())
      states.element(state).assign(vec4(pos,1))
      motion.element(state).assign(vec4(velocity,1))
      contacts.element(state).assign(vec4(age,emitter.w,bounced,0))
      positions.element(instanceIndex).assign(vec4(pos,fade.mul(dynamic.w)))
      speeds.element(instanceIndex).assign(vec4(velocity.mul(dynamic.z),hash(14.12)))
    })
  })().compute(capacity)
  objects.push(compute)
  const sparks=layer(field,1,objects)
  const last=positions.toAttribute(),speed=speeds.toAttribute()
  const emitter=pages.element(instanceIndex.div(packet).toInt()).x.toInt()
  const thick=speed.w.mul(.011).add(.0047).mul(O.element(emitter).w).mul(profile.element(emitter).w)
  sparks.m.positionNode=last.xyz.add(right.mul(edge.x.mul(thick))).add(up.mul(edge.y.mul(thick)))
    .add(speed.xyz.mul(uv().y.sub(1)).mul(.013))
  sparks.m.colorNode=C.element(emitter).rgb.mul(6).add(vec3(1.1,.67,.42))
  sparks.m.opacityNode=last.w.mul(smoothstep(.08,1,edge.length()).oneMinus()).mul(fadeAtDepth())

  // Wisps advect upwards and spread from the impact. A second, smaller
  // billboard gives the launch and arrival a hot centre.
  const smoke=layer(field,1,objects)
  const cloudID=instanceIndex.div(8).toInt()
  const j=instanceIndex.mod(8).toFloat()
  const anchor=O.element(cloudID),arg=T0.element(cloudID)
  const core=j.lessThan(2)
  const sourcePoint=j.equal(0).and(P.element(cloudID).w.greaterThan(0))
  const base=sourcePoint.select(P.element(cloudID).xyz,anchor.xyz)
  const swirl=j.mul(2.4).add(arg.x.mul(1.24))
  const plume=vec3(cos(swirl),j.mul(.34),sin(swirl)).mul(arg.x.min(.56).add(.06)).mul(anchor.w)
  const radius2=core.select(sourcePoint.select(.125,.52),arg.x.min(.79).mul(.69).add(.31)).mul(anchor.w)
  smoke.m.positionNode=base.add(core.select(vec3(0),plume)).add(right.mul(edge.x.mul(radius2))).add(up.mul(edge.y.mul(radius2)))
  const distance=edge.length()
  const eddy=texture(noise,uv().mul(.4).sub(vec2(.08,.3).mul(arg.x)).add(j.mul(.123))).rg
  const veil=texture(noise,uv().mul(.46).add(eddy.mul(.18)).add(j.mul(.26))).r
  const density=smoothstep(.24,.68,veil).mul(smoothstep(.04,1,distance).oneMinus())
  const centre=distance.mul(-6.2).exp().mul(1.82).add(distance.mul(-21).exp().mul(8))
    .mul(smoothstep(.42,.98,distance).oneMinus())
  const smokeOn=uniform(1),fireOn=uniform(1)
  smoke.m.colorNode=C.element(cloudID).rgb.add(vec3(.22).mul(core.toFloat()))
  // r180 can generate the shared UV temporary inside only one select
  // branch. An arithmetic mix keeps the radial falloff live for every wisp.
  smoke.m.opacityNode=mix(density.mul(.148).mul(smokeOn).mul(amount.element(cloudID).x),
    centre.mul(fireOn).mul(amount.element(cloudID).y),core.toFloat())
    .mul(arg.y).mul(fadeAtDepth())

  const reactive=uniform(0)
  const markIds=new Float64Array(maxMarks),ages=new Float64Array(maxMarks)
  let visibleMarks=0,cold=true
  function draw(r,camera){
    const {impacts,marks}=collect(fx,s)
    reactive.value=+(s.reactiveEffects&&!!(impacts.length||marks.length))
    for(const [i,o] of impacts.entries()){
      const {time,life,scale,from,seed,def}=o.userData
      physics[i].set(def.count,def.speed,def.gravity,def.size)
      forces[i].set(s.curlNoise?def.curl:0,def.drag,def.stretch,def.brightness)
      weights[i].set(def.smoke,def.ribbon,def.distortion,0)
      const c=o.material.color
      origins[i].set(o.position.x,o.position.y,o.position.z,scale)
      const {axis,replayId}=o.userData
      directions[i].set(axis.x,axis.y,axis.z,replayId??o.id)
      colours[i].set(c.r,c.g,c.b,1)
      const direction=from??o.position
      paths[i].set(direction.x,direction.y,direction.z+(from?0:.05),from?1:0)
      timings[i].set(time,Math.min(1,(1-time/life)*2.3),life,seed)
    }
    const prior=visibleMarks
    visibleMarks=0
    for(const [i,o] of marks.entries()){
      const {time,axis,shape,rotation,progress}=o.userData
      const {position:p,material:{color:c,opacity}}=o
      const m=centres[i],n=normals[i],ink=inks[i],radius=Math.max(.001,o.scale.x)
      // Held marks should accumulate subpixel samples like the surface
      // underneath. A new, moved or replayed mark needs a fresh picture.
      const fresh=i>=prior||markIds[i]!==o.id||time<ages[i]||time-ages[i]>=.2||
        m.x!==p.x||m.y!==p.y||m.z!==p.z||m.w!==radius||
        n.x!==axis.x||n.y!==axis.y||n.z!==axis.z||Math.abs(n.w-(time*.33+rotation))>.03||
        progress!==patterns[i].z||Math.abs(ink.w-opacity*2.1)>.1||
        Math.abs(ink.x-c.r)+Math.abs(ink.y-c.g)+Math.abs(ink.z-c.b)>.1
      markIds[i]=o.id
      ages[i]=time
      patterns[i].set(+(shape==='ring'),+(shape==='disc'),progress,+fresh)
      m.set(p.x,p.y,p.z,radius)
      n.set(axis.x,axis.y,axis.z,time*.33+rotation)
      ink.set(c.r,c.g,c.b,opacity*2.1)
    }
    tiles.update(camera,marks,impacts,s.distortion,s.effectTiles)
    nImpacts.value=impacts.length
    distortion.value=+s.distortion
    collide.value=+s.particleCollision
    smokeOn.value=+s.spellSmoke
    fireOn.value=+s.ribbons
    const e=camera.projectionMatrix.elements
    lens.value.set(e[0],e[5],e[8],e[9])
    eye.value.copy(camera.matrixWorld)
    view.value.copy(camera.matrixWorldInverse)
    extent.value.set(result.width,result.height)
    // Build the three pipelines and the compute kernel during the first
    // world draw. An empty slot has zero brightness and does not simulate.
    const n=impacts.length || (cold?1:0)
    if(!impacts.length && cold){
      paths[0].set(0,0,0,0)
      origins[0].set(0,0,-1,0)
      timings[0].set(0,0,1,0)
    }
    const gpu=s.gpuParticles && r.backend.isWebGPUBackend
    const active=n && (s.ribbons || gpu || s.spellSmoke)
    trail.enable(s.ribbons?n*strands:0)
    const perEmitter=reserveDense&&s.denseParticles?maximum:count
    const jobs=plan(impacts,blocks,perEmitter)
    const dispatch=gpu?(jobs||+cold)*packet:0
    const submitted=gpu?impacts.reduce((sum,o)=>sum+Math.min(o.userData.def.count,perEmitter),0):0
    sparks.enable(dispatch)
    smoke.enable((s.spellSmoke||s.ribbons)?n*8:0)
    colourPass(r,()=>{
      if(dispatch)computeCount(r,compute,dispatch)
      r.setRenderTarget(result)
      copy.render(r)
      if(active){
        r.autoClear=false
        r.render(field,camera)
      }
      fx.submitted=submitted
      visibleMarks=fx.projected=marks.length
      cold=false
    })
  }
  // Internal hardware verification reads back the exact attributes used by the draw.
  async function readParticles(r){
    return new Float32Array(await r.getArrayBufferAsync(positions.value))
  }
  return {target:result,original:source,media:!!media,reactive,readParticles,draw,capacity,dispose(){for(const o of objects)o.dispose()}}
}
