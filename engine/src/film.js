import * as T from "../node_modules/three/build/three.webgpu.js"
import {Fn,vec2,vec3,uniform,texture,texture3D,smoothstep,mix} from "../node_modules/three/build/three.tsl.js"

const n=33
// Uniform spacing in log(1+16*x) covers deep blue shade and HDR sources.
// Keep the result scene-linear for the final ACES output transform.
export function printStock(){
  const values=new Uint16Array(n*n*n*4)
  const decode=i=>(2**(i*8/(n-1))-1)/16
  const fade=(l,h,v)=>{
    const f=Math.min(1,Math.max(0,(v-l)/(h-l)))
    return f*f*(3-2*f)
  }
  const pack=x=>T.DataUtils.toHalfFloat(Math.max(0,x))
  let index=0
  for(let b=0;b<n;b++)for(let g=0;g<n;g++)for(let r=0;r<n;r++){
    const R=decode(r),G=decode(g),B=decode(b)
    const y=R*.2126+G*.7152+B*.0722
    const hot=fade(.18,1.32,y),cool=1-fade(.019,.16,y)
    const middle=fade(.01,.22,y)*(1-hot)
    const hue=1.08+.07*middle-.19*hot
    const toe=.81+.26*fade(.001,.078,y)
    const cast=(x,tint)=>pack((y+(x-y)*hue)*toe*tint)
    values[index++]=cast(R,1+.046*middle+.057*hot-.092*cool)
    values[index++]=cast(G,1+.038*cool-.018*hot)
    values[index++]=cast(B,1+.11*cool-.085*hot-.018*middle)
    values[index++]=pack(1)
  }
  const lut=new T.Data3DTexture(values,n,n,n)
  lut.type=T.HalfFloatType
  lut.magFilter=lut.minFilter=T.LinearFilter
  lut.needsUpdate=true
  return lut
}

export function lens(s){
  const lut=printStock()
  const strength=uniform(0),glare=uniform(0),fringe=uniform(0),corners=uniform(1)
  function stock(c){
    const coord=c.max(0).mul(16).add(1).log2().div(8).clamp().mul((n-1)/n).add(.5/n)
    const graded=texture3D(lut,coord).rgb
    return mix(c,graded,strength)
  }
  function scene(source,st,pixel){
    const d=st.sub(.5)
    const drift=d.mul(d.dot(d)).mul(pixel).mul(fringe).mul(1.8)
    const c=texture(source,st).rgb
    return vec3(texture(source,st.add(drift)).r,c.g,texture(source,st.sub(drift)).b)
  }
  // Short streaks are fed by the bright-pass pyramid. A very broad,
  // faint reflected image moves opposite the source about the lens axis.
  function ghost(st,levels){
    if(!levels.length)return vec3(0)
    return Fn(()=>{
      const light=levels[1].texture
      const offset=st.sub(.5)
      const sum=vec3(0).toVar()
      for(const sign of [-1,1])for(const step of [.006,.016,.033,.06]){
        const p=st.add(vec2(step*sign,0))
        const sample=texture(light,p).rgb
        const fade=smoothstep(0,.02,p.x.oneMinus().min(p.x))
        sum.addAssign(sample.mul(fade).mul(.015/(1+step*60)))
      }
      const opposite=texture(levels[3].texture,offset.mul(-.82).add(.5)).rgb
      const flare=opposite.mul(vec3(.008,.016,.022)).mul(smoothstep(.01,.13,offset.dot(offset)))
      return sum.add(flare).mul(glare)
    })()
  }
  return {stock,scene,ghost,corners,update(){
    strength.value=+s.colorLUT
    glare.value=+s.lensGlare
    fringe.value=+s.chromaticAberration
    corners.value=+s.vignette
  },dispose(){lut.dispose()}}
}
