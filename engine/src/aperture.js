import * as T from "../node_modules/three/build/three.webgpu.js"
import {Fn,If,Loop,uniform,uniformArray,vec2,vec3,vec4,float,uv,texture,mix,smoothstep} from "../node_modules/three/build/three.tsl.js"

// Radius in output pixels at infinity. z and focus in metres. A pinhole
// or orthographic projection returns zero when no lens can be fitted.
export function focusScale(camera,height,fStop){
  if(!camera?.isPerspectiveCamera||!(height>0&&fStop>0))return 0
  const film=camera.getFilmHeight()
  const mm=.5*film/Math.tan(T.MathUtils.degToRad(camera.getEffectiveFOV())*.5)
  const range=camera.focus*1000-mm
  const radius=.5*height*mm*mm/(film*fStop*range)
  return Number.isFinite(radius)&&radius>0?radius:0
}

export function apertureSamples(n){
  // Equal-area sunflower disk, with each point clipped to a gently rounded
  // nine-blade aperture. The same points are used on every frame.
  return Array.from({length:n},(_,i)=>{
    const a=i*Math.PI*(3-Math.sqrt(5))
    const edge=Math.cos(Math.PI/9)/Math.cos(a%(2*Math.PI/9)-Math.PI/9)
    const r=Math.sqrt((i+.5)/n)*(.29+.71*edge)
    return new T.Vector3(r*Math.cos(a),r*Math.sin(a),r)
  })
}

const target=()=>new T.RenderTarget(1,1,{type:T.HalfFloatType,depthBuffer:false})

export function aperture(inputs,depth,settings,quad){
  const [budget,count]=({low:[5,16],medium:[9,24],high:[16,44],ultra:[24,72]})[settings.preset]
  const lens=uniform(new T.Vector3())
  const pixel=uniform(new T.Vector2())
  const disk=uniformArray(apertureSamples(count),'vec3')
  const field=target(),image=target(),out=target()
  function blur(st){
    // Zero in the velocity attachment marks the far sky.
    const z=texture(depth,st).level(0).z
    const ratio=z.greaterThan(0).select(lens.y.div(z.max(.001)),float(0))
    return ratio.oneMinus().mul(lens.x).clamp(lens.z.negate(),lens.z)
  }
  const taps=[[-.5,-.5],[.5,-.5],[-.5,.5],[.5,.5]]
  const prepare=inputs.map(input=>quad(Fn(()=>{
    // Keep the front surface through the 2x reduction, without averaging
    // bright background radiance into the silhouette.
    const group=taps.map(([x,y])=>{
      const st=uv().add(pixel.mul(vec2(x,y)))
      return {st,c:blur(st).toVar()}
    })
    const near=group.reduce((x,t)=>x.min(t.c),lens.z).toVar()
    const sum=vec4(0).toVar()
    for(const {st,c} of group){
      const weight=smoothstep(.3,1.6,c.sub(near)).oneMinus()
      sum.addAssign(vec4(texture(input.texture,st).level(0).rgb,1).mul(weight))
    }
    return vec4(sum.rgb.div(sum.a.max(.01)),near)
  })()))
  const gather=quad(Fn(()=>{
    const read=q=>texture(field.texture,q).level(0)
    const st=uv()
    const center=read(st).toVar()
    const maxRadius=center.w.abs().toVar()
    // Dilate near coverage into adjacent in-focus pixels. A far source
    // cannot contribute across a sharp foreground edge.
    for(const [x,y] of [[1,0],[0,1],[-1,0],[0,-1],[.6,.6],[-.6,.6],[.6,-.6],[-.6,-.6]]){
      const q=st.add(pixel.mul(vec2(x,y)).mul(lens.z).mul(.69))
      maxRadius.assign(maxRadius.max(read(q).a.negate()))
    }
    const color=vec4(0).toVar()
    If(maxRadius.greaterThan(.55),()=>{
      const bg=vec4(center.rgb,1).toVar(),fg=vec4(0).toVar()
      const behind=vec4(0).toVar()
      Loop(count,({i})=>{
        const seed=disk.element(i)
        const r=seed.z.mul(maxRadius)
        const p=read(st.add(seed.xy.mul(pixel).mul(maxRadius))).toVar()
        const far=p.a.min(center.a).sub(r).add(1.25).mul(.64).clamp()
        const near=p.a.negate()
        const area=maxRadius.div(near.max(1)).pow(2).min(6)
        const weight=near.sub(r).add(1.25).mul(.64).clamp().mul(smoothstep(.4,1.55,near)).mul(area)
        bg.addAssign(vec4(p.rgb,1).mul(far))
        // Continue visible background colours under defocused silhouettes.
        // Otherwise the sharp center survives at a partially covered edge.
        behind.addAssign(vec4(p.rgb,1).mul(smoothstep(-1.65,-.05,p.a)))
        fg.addAssign(vec4(p.rgb,1).mul(weight))
      })
      const coverage=fg.a.div(count).clamp()
      const fill=smoothstep(.5,3,behind.a).mul(smoothstep(.65,2,center.w.negate()))
      const base=mix(bg.rgb.div(bg.a),behind.rgb.div(behind.a.max(.001)),fill)
      const baseWeight=smoothstep(.72,2.16,center.w.abs()).mul(coverage.oneMinus())
      const premul=base.mul(baseWeight).add(fg.rgb.div(fg.a.max(.001)).mul(coverage))
      color.assign(vec4(premul,baseWeight.add(coverage)))
    })
    return color
  })())
  const finish=inputs.map(input=>quad(Fn(()=>{
    const st=uv()
    const sharp=texture(input.texture,st).rgb
    const sum=vec4(0).toVar()
    for(const [x,y] of taps)sum.addAssign(texture(image.texture,st.add(pixel.mul(vec2(x,y)))).mul(.25))
    return vec4(sharp.mul(sum.a.oneMinus()).add(sum.rgb),1)
  })()))
  return {out,
    resize(width,height){
      pixel.value.set(1/width,1/height)
      for(const t of [field,image])t.setSize(Math.ceil(width/2),Math.ceil(height/2))
      out.setSize(width,height)
    },
    draw(r,camera,next){
      if(!settings.depthOfField)return false
      const strength=focusScale(camera,out.height,settings.fStop)
      if(!strength)return false
      lens.value.set(Math.min(strength,budget*4),camera.focus,budget)
      try{
        r.setRenderTarget(field)
        prepare[next].render(r)
        r.setRenderTarget(image)
        gather.render(r)
        r.setRenderTarget(out)
        finish[next].render(r)
      }finally{r.setRenderTarget(null)}
      return true
    },
    dispose(){
      for(const q of [...prepare,gather,...finish])q.material.dispose()
      for(const t of [field,image,out])t.dispose()
    }
  }
}
