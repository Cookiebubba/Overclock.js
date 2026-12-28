import * as T from "../node_modules/three/build/three.webgpu.js"
import { checkHook } from './authoring.js'
import {aperture} from './aperture.js'
import { lens } from './film.js'
import { exposureMeter } from './meter.js'
import { Fn, uniform, vec2, vec3, vec4, texture, uv, mix, smoothstep } from "../node_modules/three/build/three.tsl.js"

function quad(fragmentNode) {
  const m=new T.NodeMaterial()
  Object.assign(m,{fragmentNode,depthTest:false,depthWrite:false})
  return new T.QuadMesh(m)
}

function tent(source,stride) {
  const st=uv()
  const tap=(x,y)=>texture(source,st.add(stride.mul(vec2(x,y)))).rgb
  return tap(-1,-1).add(tap(-1,1)).add(tap(1,-1)).add(tap(1,1)).mul(.25)
}

// Downsample linear radiance before tone mapping. Every lower band widens the
// scattered halo. A soft threshold keeps diffuse stone out of the glow.
export function optics(inputs,s,post,feedback,depth){
  const iris=depth?aperture(inputs,depth,s,quad):null
  const scenes=iris?[...inputs,iris.out]:inputs
  const pixel=uniform(new T.Vector2())
  const film=lens(s),meter=exposureMeter(inputs,s)
  const enabled=uniform(+s.postEffects)
  const grading=uniform(+s.grading)
  const weights=s.bloom?[.029,.047,.073,.127,.19]:[]
  const levels=weights.map(()=>new T.RenderTarget(1,1,{type:T.HalfFloatType,depthBuffer:false}))
  const stride=levels.map(()=>uniform(new T.Vector2()))
  function down(source,index){
    return quad(Fn(()=>{
      const c=tent(source,stride[index]).toVar()
      if(index>0) return vec4(c,1)
      const peak=c.r.max(c.g).max(c.b)
      return vec4(c.mul(smoothstep(.46,1.55,peak)).min(6),1)
    })())
  }
  const start=levels.length?scenes.map(t=>down(t.texture,0)):[]
  const chain=levels.slice(1).map((_,i)=>down(levels[i].texture,i+1))
  const outputs=scenes.map(t=>quad(Fn(()=>{
    const hdr=film.scene(t.texture,uv(),pixel).toVar()
    levels.forEach((stage,i)=>{
      const band=tent(stage.texture,stride[i].mul(1.45))
      hdr.addAssign(band.mul(weights[i]))
    })
    hdr.addAssign(film.ghost(uv(),levels))
    hdr.mulAssign(meter.scale)
    const edge=uv().sub(.5)
    const vignette=smoothstep(.065,.50,edge.dot(edge)).mul(.43).mul(film.corners).oneMinus()
    const c=hdr.max(0).toVar()
    const luma=c.dot(vec3(.2126,.7152,.0722))
    const cool=vec3(.85,1.04,1.015),warm=vec3(1.08,1.01,.94)
    const tint=mix(cool,warm,smoothstep(.045,.44,luma))
    const grade=mix(vec3(luma),c,.93).mul(tint).mul(vignette).mul(1.11)
    let color=film.stock(mix(c,grade,grading))
    if(feedback)color=feedback.apply(color,t.texture,uv(),pixel)
    if(!post) return vec4(color,1)
    const result=checkHook(post({color,uv:uv(),source:t.texture}),['color'],'post')
    return vec4(mix(color,result.color??color,enabled),1)
  })()))
  return {
    resize(){
      let {width,height}=inputs[0]
      iris?.resize(width,height)
      pixel.value.set(1/width,1/height)
      levels.forEach((stage,i)=>{
        stride[i].value.set(.91/width,.91/height)
        width=Math.ceil(width/2)
        height=Math.ceil(height/2)
        stage.setSize(width,height)
      })
    },
    draw(r,next,dt,cut,camera){
      film.update()
      meter.draw(r,next,dt,cut)
      if(iris?.draw(r,camera,next))next=inputs.length
      grading.value=+s.grading
      enabled.value=+s.postEffects
      try {
        levels.forEach((level,i)=>{
          r.setRenderTarget(level)
          ;(i===0?start[next]:chain[i-1]).render(r)
        })
      } finally {r.setRenderTarget(null)}
      outputs[next].render(r)
    },
    dispose(){
      film.dispose()
      meter.dispose()
      iris?.dispose()
      for(const level of levels) level.dispose()
      for(const pass of [...outputs,...start,...chain]) pass.material.dispose()
    }
  }
}
