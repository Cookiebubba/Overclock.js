import * as T from "../node_modules/three/build/three.webgpu.js"
import {Fn,Loop,vec2,vec3,vec4,ivec2,float,uint,mix,uniform,instancedArray,instanceIndex,
  atomicLoad,atomicStore,atomicAdd,texture,textureLoad,textureStore} from "../node_modules/three/build/three.tsl.js"

const bins=128,width=128,height=72
const low=width*height*.12,high=width*height*.84

// A 16-stop log histogram trimmed at both ends. Discarding the upper
// tail prevents a small bright core from closing the iris on the player.
export function exposureMeter(inputs,s){
  const counts=instancedArray(bins,'uint').toAtomic()
  const last=instancedArray(1,'float')
  const value=new T.StorageTexture(1,1)
  value.type=T.HalfFloatType
  value.minFilter=value.magFilter=T.NearestFilter
  const active=uniform(0),dt=uniform(0),reset=uniform(1)
  const clear=Fn(()=>{
    atomicStore(counts.element(instanceIndex),uint(0))
  })().compute(bins)
  const gather=inputs.map(input=>Fn(()=>{
    const st=vec2(instanceIndex.mod(width).toFloat(),instanceIndex.div(width).toFloat())
      .add(.5).div(vec2(width,height))
    const c=texture(input.texture,st).level(0).rgb
    const logY=c.dot(vec3(.2126,.7152,.0722)).max(1/4096).log2()
    const bin=logY.add(12).mul(8).floor().clamp(0,bins-1).toUint()
    atomicAdd(counts.element(bin),uint(1))
  })().compute(width*height))
  const reduce=Fn(()=>{
    const total=float(0).toVar(),sum=float(0).toVar()
    Loop(bins,({i})=>{
      const n=atomicLoad(counts.element(i)).toFloat().toVar()
      const weight=total.add(n).min(high).sub(total.max(low)).max(0)
      sum.addAssign(weight.mul(i.toFloat().add(.5).mul(.125).sub(12)))
      total.addAssign(n)
    })
    const ev=sum.div(high-low).toVar()
    const goal=float(-4.06).sub(ev).mul(.64).clamp(-.82,.94).toVar()
    const prev=last.element(0).toVar()
    const rate=goal.lessThan(prev).select(3.7,1.34)
    const weight=dt.mul(rate).negate().exp().oneMinus().max(reset)
    const next=mix(prev,goal,weight).toVar()
    last.element(0).assign(next)
    textureStore(value,ivec2(0),vec4(next.exp2(),goal.exp2(),ev,1)).toWriteOnly()
  })().compute(1,[1])
  const scale=mix(1,textureLoad(value,ivec2(0)).x,active)
  let initialized=false
  function draw(r,index,delta,cut){
    const use=s.autoExposure&&s.hdr&&!!r.backend?.isWebGPUBackend&&!!r.backend.device
    active.value=+use
    if(!use){initialized=false;return}
    reset.value=+(!initialized||cut)
    dt.value=Math.max(0,Math.min(delta,.2))
    r.compute([clear,gather[index],reduce])
    initialized=true
  }
  return {scale,draw,value,dispose(){
    value.dispose()
    for(const o of [clear,...gather,reduce])o.dispose()
  }}
}
