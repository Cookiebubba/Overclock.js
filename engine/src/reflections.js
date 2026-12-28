import * as T from "../node_modules/three/build/three.webgpu.js"
import {riverField} from './river-field.js'
import { Fn, If, Loop, Break, vec2, vec3, vec4, ivec2, float, int, uniform, mix,
  smoothstep, texture, textureLoad, cubeTexture, uv, screenCoordinate } from "../node_modules/three/build/three.tsl.js"

// Signed roughness distinguishes water (+) from metal (-). Unmarked surfaces,
// the sky and ordinary actors remain receivers of no reflection pass.
export const reflectorOutput=()=>Fn(builder=>builder.material.reflectorNode??vec4(0))()

export function reflectionSizes(w,h){
  return Array.from({length:5},(_,i)=>[Math.ceil(w/(2<<i)),Math.ceil(h/(2<<i))])
}

function quad(fragmentNode){
  const material=new T.NodeMaterial()
  Object.assign(material,{fragmentNode,depthTest:false,depthWrite:false})
  return new T.QuadMesh(material)
}

// Each level stores the nearest and farthest linear view depth in a tile.
// Round up and repeat the outer texel at an odd edge rather than losing it.
export function depthRange(source,first,size){
  return Fn(()=>{
    const pixel=screenCoordinate.xy.floor().mul(2)
    const pair=(x,y)=>{
      const v=textureLoad(source,ivec2(pixel.add(vec2(x,y)).min(size.sub(1))))
      return first?v.zz:v.xy
    }
    const a=pair(0,0),b=pair(0,1),c=pair(1,0),d=pair(1,1)
    return vec4(a.min(b).min(c).min(d).x,a.max(b).max(c).max(d).y,0,1)
  })()
}

// Perspective-correct screen traversal. Advance to the next boundary of the
// current 32 to 1 pixel tile. Descend only when the ray's depth interval
// overlaps its contents, and climb on a miss. Bounded work on long grazing rays.
function trace(origin,dir,coord,rough,ctx){
  const {color,depth,surface,levels,size,lens}=ctx
  const range=float(45).min(origin.z.negate().sub(.12).div(dir.z.max(.001))).max(.01)
  const end=origin.add(dir.mul(range)).toVar()
  const dest=end.xy.div(end.z.negate()).mul(lens.xy).sub(lens.zw).mul(vec2(.5,-.5)).add(.5)
  const span=dest.sub(coord).mul(size).toVar()
  const length=span.length().max(.001).toVar()
  const step=span.div(length).toVar()
  const start=coord.mul(size).toVar()
  const r0=float(-1).div(origin.z).toVar()
  const slope=float(-1).div(end.z).sub(r0).div(length).toVar()
  const linear=t=>float(1).div(r0.add(slope.mul(t)))
  const t=float(2).toVar()
  const level=int(1).toVar()
  const result=vec4(0).toVar()
  Loop(54,()=>{
    const pos=start.add(step.mul(t)).toVar()
    If(t.greaterThanEqual(length).or(pos.x.lessThan(0)).or(pos.y.lessThan(0))
      .or(pos.x.greaterThanEqual(size.x)).or(pos.y.greaterThanEqual(size.y)),()=>{Break()})
    const tile=float(2).pow(float(level)).toVar()
    const cell=pos.div(tile).floor().toVar()
    const edge=cell.add(step.sign().max(0)).mul(tile)
    const gap=edge.sub(pos).abs().div(step.abs().max(.000001))
    const exit=t.add(gap.x.min(gap.y)).min(length).toVar()
    const z0=linear(t),z1=linear(exit)
    const interval=vec2(0).toVar()
    If(level.equal(0),()=>{
      interval.assign(textureLoad(depth,ivec2(cell)).zz)
    }).ElseIf(level.equal(1),()=>{
      interval.assign(textureLoad(levels[0].texture,ivec2(cell)).xy)
    }).ElseIf(level.equal(2),()=>{
      interval.assign(textureLoad(levels[1].texture,ivec2(cell)).xy)
    }).ElseIf(level.equal(3),()=>{
      interval.assign(textureLoad(levels[2].texture,ivec2(cell)).xy)
    }).ElseIf(level.equal(4),()=>{
      interval.assign(textureLoad(levels[3].texture,ivec2(cell)).xy)
    }).Else(()=>{
      interval.assign(textureLoad(levels[4].texture,ivec2(cell)).xy)
    })
    const thickness=z0.mul(.009).add(.105)
    const overlap=z0.max(z1).greaterThanEqual(interval.x.sub(.015))
      .and(z0.min(z1).lessThanEqual(interval.y.add(thickness)))
    If(overlap.and(level.greaterThan(0)),()=>{
      level.subAssign(1)
    }).Else(()=>{
      If(overlap.and(textureLoad(surface,ivec2(pos)).w.lessThanEqual(0)),()=>{
        const hit=pos.div(size)
        const border=hit.min(hit.oneMinus())
        const weight=smoothstep(.004,.045,border.x.min(border.y)).mul(smoothstep(2,10,t))
        const radius=rough.mul(t).mul(.053).clamp(.5,5)
        const tap=(x,y)=>texture(color,hit.add(vec2(x,y).mul(radius).div(size))).level(0).rgb
        const filtered=tap(1,0).add(tap(-1,0)).add(tap(0,1)).add(tap(0,-1)).mul(.25)
        result.assign(vec4(filtered,weight))
        Break()
      })
      t.assign(exit.add(.015))
      level.assign(level.add(1).min(5))
    })
  })
  return result
}

// Reflect a local patch of wet stone. Direct each ray with the patch's
// mean normal and reduce its weight where neighbouring slopes disagree.
// Skip dry edges, grazing discontinuities and non-film attachments.
function patchNormal(surface,pixel,normal,size){
  const far=ivec2(size).sub(1)
  const tap=(x,y)=>{
    const at=pixel.add(ivec2(x,y)).clamp(ivec2(0),far)
    const data=textureLoad(surface,at).toVar()
    const n=data.xyz.div(data.xyz.length().max(.001)).toVar()
    const agree=smoothstep(.966,.997,n.dot(normal))
    const mask=data.w.lessThan(-1).and(data.w.greaterThan(-3)).toFloat().mul(agree)
    return n.sub(normal).mul(mask)
  }
  const dx=tap(1,0).add(tap(-1,0))
  const dy=tap(0,1).add(tap(0,-1))
  const mean=normal.add(dx.add(dy).mul(.17)).toVar()
  const variance=mean.dot(mean).oneMinus().max(0)
  return {normal:mean.normalize(),weight:smoothstep(.00016,.005,variance).mul(.72).oneMinus()}
}

export function composite(ctx){
  const {color,depth,surface,size,lens,orient,probe,probeOffset,levels}=ctx
  return Fn(()=>{
    const coord=uv()
    const original=texture(color,coord).rgb.toVar()
    const pixel=ivec2(coord.mul(size))
    const data=textureLoad(surface,pixel).toVar()
    const glass=data.w.lessThan(-3)
    const film=data.w.lessThan(-1).and(glass.not())
    const rough=data.w.abs().sub(film.toFloat()).sub(glass.toFloat().mul(3))
    const allowFilm=film.and((ctx.paving?.active??float(0)).greaterThan(0))
    const eligible=levels.length||probe?rough:allowFilm.select(rough,data.w)
    If(eligible.greaterThan(.001).and(rough.lessThan(.58)),()=>{
      const normal=data.xyz.normalize().toVar()
      const z=textureLoad(depth,pixel).z
      const view=vec3(coord.sub(.5).mul(vec2(2,-2)).add(lens.zw).div(lens.xy),-1)
      const origin=view.mul(z).toVar()
      const eye=view.normalize()
      const dir=eye.reflect(normal).toVar()
      const water=data.w.greaterThan(0)
      const world=orient.mul(vec4(dir,0)).xyz
      const sky=mix(vec3(.035,.055,.08),vec3(.35,.47,.64),world.y.clamp())
      // Adjust the static probe for the offset between capture and hit point.
      // Approximate distant scenery with an enclosing shell, softening misses.
      const offset=orient.mul(vec4(origin,0)).xyz.add(probeOffset)
      const lookup=world.mul(14).add(offset.mul(.72)).normalize()
      const fallback=probe?cubeTexture(probe.texture,lookup).level(rough.mul(6).add(1)).rgb:sky
      const screen=levels.length?trace(origin,dir,coord,rough,ctx):vec4(0)
      const fill=fallback.toVar()
      if(ctx.field)If(water.and(screen.w.lessThan(.999)).and(ctx.field.active.greaterThan(0)),()=>{
        const start=orient.mul(vec4(origin,1)).xyz
        const hit=ctx.field.sample(start,world)
        // A camera grazing the water sees dense fog near the horizon.
        // Limit sky leakage on rays that leave the field through gaps.
        const haze=smoothstep(.01,.37,world.y).oneMinus().mul(.61).add(.19)
        const far=mix(fill,vec3(.041,.077,.122),haze.mul(ctx.field.fog))
        fill.assign(mix(far,hit.rgb,hit.a.mul(.94)))
      })
      const cover=data.xyz.length().sub(1).clamp()
      if(ctx.paving){
        const street=allowFilm.and(cover.greaterThan(.48)).and(rough.lessThan(.4))
          .and(world.y.greaterThan(.07)).and(screen.w.lessThan(.98))
        If(street,()=>{
          const start=orient.mul(vec4(origin,1)).xyz
          const patch=patchNormal(surface,pixel,normal,size)
          const ray=orient.mul(vec4(eye.reflect(patch.normal),0)).xyz
          const hit=ctx.paving.sample(start,ray,rough)
          const confidence=smoothstep(.15,.4,rough).oneMinus()
            .mul(smoothstep(.48,.85,cover)).mul(smoothstep(.07,.25,world.y))
          fill.assign(mix(fill,hit.rgb,hit.a.mul(confidence).mul(patch.weight).mul(.92)))
        })
      }
      const localRiver=water.and(data.xyz.length().greaterThan(1.5))
      const light=mix(fill,screen.rgb,screen.w)
      const grazing=normal.dot(eye).abs().oneMinus().pow(4)
      const energy=ctx.field?.active??float(0)
      const veil=ctx.field?smoothstep(4,27,z).mul(ctx.field.fog).mul(.39).oneMinus():float(1)
      const river=mix(grazing.mul(.62).add(.21),grazing.mul(.52).add(.442).mul(veil),energy)
      const dielectric=grazing.mul(.87).add(.099).mul(cover)
      const substrate=water.select(river,film.select(dielectric,grazing.mul(.42).add(.36)))
      const fresnel=glass.select(grazing.mul(.76).add(.078),substrate)
      const amount=fresnel.mul(smoothstep(.18,.58,rough).oneMinus())
      const under=water.select(mix(vec3(.43,.60,.68),vec3(.83,.91,.93),energy),film.select(vec3(.93,.971,1),vec3(.8,.76,.69)))
      const tint=glass.select(vec3(.87,.95,1),under)
      const reflected=mix(original,light.min(energy.mul(water.toFloat()).mul(3).add(4)).mul(tint),amount)
      // Surveyed rivers carry their own bank and sky fallback. Only blend
      // a real screen hit here. A remote cube belongs to another bend.
      const local=mix(original,screen.rgb.min(4),amount.mul(screen.w).mul(.84))
      original.assign(localRiver.select(local,reflected))
    })
    return vec4(original,1)
  })()
}

export function reflections(target,settings,lights){
  const field=settings.worldReflections||settings.preset==='high'||settings.preset==='ultra'?riverField(settings,lights):null
  const paving=field?riverField(settings,lights,true):null
  const size=uniform(new T.Vector2()),lens=uniform(new T.Vector4()),orient=uniform(new T.Matrix4())
  const probeOffset=uniform(new T.Vector3())
  const levels=settings.screenReflections?Array.from({length:5},()=>new T.RenderTarget(1,1,{
    type:T.HalfFloatType,format:T.RGFormat,depthBuffer:false,minFilter:T.NearestFilter,magFilter:T.NearestFilter
  })):[]
  const sources=levels.map(()=>uniform(new T.Vector2()))
  const reduce=levels.map((_,i)=>quad(depthRange(i?levels[i-1].texture:target.textures[1],!i,sources[i])))
  const probe=settings.reflectionProbes?new T.CubeRenderTarget(192,{
    type:T.HalfFloatType,generateMipmaps:true,minFilter:T.LinearMipmapLinearFilter
  }):null
  const output=new T.RenderTarget(1,1,{type:T.HalfFloatType,depthBuffer:false})
  const pass=quad(composite({color:target.texture,depth:target.textures[1],surface:target.textures[2],
    size,lens,orient,probe,probeOffset,levels,field,paving}))
  let captured=null,stamp

  function capture(r,scene,town){
    field?.capture(town)
    paving?.capture(town)
    if(!probe||!town)return
    const useShell=!!(settings.compactProbes&&town.probeScene&&!town.forest)
    const revision=+useShell|settings.twilight<<1|settings.lanterns<<2|settings.sun<<3|settings.sky<<4|
      settings.clouds<<5|settings.volumetricClouds<<6|settings.storm<<7|settings.fog<<8|
      settings.cloudBanks<<9|settings.atmosphericSky<<10|settings.snowfall<<11
    if(captured===town&&stamp===revision)return
    const camera=new T.CubeCamera(.075,220,probe)
    camera.position.copy(town.probePosition)
    const hidden=[town.water,...scene.children.filter(o=>o!==town.root && !o.isLight)]
      .filter(o=>o.visible)
    const previous=r.getRenderTarget()
    try{
      for(const o of hidden) o.visible=false
      function draw(){
        camera.update(r,useShell?town.probeScene(scene):scene)
      }
      if(town.stream)town.stream.coarse(draw)
      else draw()
      captured=town
      stamp=revision
    } finally {
      for(const o of hidden) o.visible=true
      r.setRenderTarget(previous)
    }
  }
  function resize(w,h){
    size.value.set(w,h)
    output.setSize(w,h)
    const sizes=reflectionSizes(w,h)
    levels.forEach((level,i)=>{
      sources[i].value.set(...(i?sizes[i-1]:[w,h]))
      level.setSize(...sizes[i])
    })
  }
  function draw(r,camera){
    const e=camera.projectionMatrix.elements
    lens.value.set(e[0],e[5],e[8],e[9])
    orient.value.copy(camera.matrixWorld)
    if(captured) probeOffset.value.setFromMatrixPosition(camera.matrixWorld).sub(captured.probePosition)
    try{
      levels.forEach((level,i)=>{r.setRenderTarget(level);reduce[i].render(r)})
      r.setRenderTarget(output)
      pass.render(r)
    } finally {r.setRenderTarget(null)}
  }
  function dispose(){
    field?.dispose()
    paving?.dispose()
    for(const t of [output,...levels,probe]) t?.dispose()
    for(const q of [pass,...reduce]) q.material.dispose()
  }
  return {resize,capture,draw,dispose,output}
}
