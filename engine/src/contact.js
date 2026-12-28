import * as T from "../node_modules/three/build/three.webgpu.js"
import { Fn,Loop,If,uniform,uv,texture,vec2,vec3,vec4,float,cos,sin,smoothstep } from "../node_modules/three/build/three.tsl.js"

function fullscreen(fragment){
  const m=new T.NodeMaterial()
  m.depthTest=m.depthWrite=false
  m.fragmentNode=Fn(fragment)()
  return new T.QuadMesh(m)
}

// Estimate near-field sky visibility from a screen-space horizon and
// test a short segment towards the sun. Keep depth alongside both terms
// so that upsampling respects thin railings and character silhouettes.
export function contactPass(source,depth,s){
  const viewLight=uniform(new T.Vector3()),lens=uniform(new T.Vector4())
  const size=uniform(new T.Vector2()),half=uniform(new T.Vector2())
  const contact=uniform(0),ambient=uniform(0),turn=uniform(0)
  const terms=new T.RenderTarget(1,1,{depthBuffer:false,type:T.HalfFloatType,
    minFilter:T.NearestFilter,magFilter:T.NearestFilter})
  const target=new T.RenderTarget(1,1,{depthBuffer:false,type:source.type})
  const sample=st=>texture(depth,st).level(0).z
  const position=st=>vec3(st.sub(.5).mul(vec2(2,-2)).add(lens.zw).div(lens.xy),-1).mul(sample(st))
  const pixel=st=>st.mul(size).floor().add(.5).div(size)

  const evaluate=fullscreen(()=>{
    const st=pixel(uv()).toVar()
    const p=position(st).toVar()
    const z=p.z.negate()
    const ao=float(0).toVar(),shadow=float(0).toVar()
    If(z.greaterThan(.06).and(z.lessThan(38)),()=>{
      const step=vec2(1).div(size)
      const axis=d=>{
        const a=position(st.add(d)).sub(p).toVar(),b=p.sub(position(st.sub(d))).toVar()
        return a.z.abs().lessThan(b.z.abs()).select(a,b)
      }
      const dx=axis(vec2(step.x,0)),dy=axis(vec2(0,step.y))
      const n=dy.cross(dx).add(vec3(0,0,1e-10)).normalize().toVar()
      const noise=st.mul(size).dot(vec2(.06711056,.00583715)).fract().mul(52.982).fract().toVar()
      If(ambient.greaterThan(0),()=>{
        const radius=size.y.mul(lens.y).mul(.47).div(z).clamp(5,92)
        const phase=noise.add(turn).mul(Math.PI/3)
        Loop(6,({i})=>{
          const angle=phase.add(i.toFloat().mul(Math.PI/3))
          const d=vec2(cos(angle),sin(angle)).mul(step)
          const horizon=float(0).toVar()
          Loop({start:1,end:5,type:'int',name:'j'},({j})=>{
            const t=j.toFloat().sub(noise.mul(.63)).mul(.25)
            const q=pixel(st.add(d.mul(radius.mul(t.mul(t)).add(1.2))))
            const delta=position(q).sub(p).toVar()
            const r2=delta.dot(delta).max(.000001)
            const slope=n.dot(delta).sub(.003).div(r2.sqrt()).sub(.073)
            const weighted=slope.mul(r2.mul(1.14).oneMinus().clamp())
            horizon.assign(horizon.max(weighted))
          })
          ao.addAssign(horizon)
        })
        ao.assign(ao.mul(.325).clamp(0,.74))
      })
      If(contact.greaterThan(0).and(n.dot(viewLight).greaterThan(.015)),()=>{
        const origin=p.add(n.mul(z.mul(.0014).add(.009)))
        Loop(12,({i})=>{
          const t=i.toFloat().add(noise).add(.22).div(12.22)
          const q=origin.add(viewLight.mul(t.mul(t).mul(.69).add(.012)))
          const d=q.z.negate()
          const xy=q.xy.div(d.max(.01)).mul(lens.xy).sub(lens.zw).mul(vec2(.5,-.5)).add(.5)
          const edge=xy.oneMinus().min(xy)
          const fade=smoothstep(0,.034,edge.x.min(edge.y))
          const gap=d.sub(sample(xy))
          const blocked=gap.greaterThan(.006).and(gap.lessThan(z.mul(.004).add(.067)))
          shadow.assign(shadow.max(blocked.toFloat().mul(t.mul(t).oneMinus()).mul(fade)))
        })
      })
    })
    return vec4(ao,shadow,0,z)
  })
  const combine=fullscreen(()=>{
    const st=uv()
    const light=texture(source,st).rgb.toVar()
    const z=sample(st)
    const projected=st.mul(half).sub(.5).toVar()
    const frac=projected.fract()
    const sum=vec3(0,0,.0001).toVar()
    for(const x of [0,1])for(const y of [0,1]){
      const q=projected.floor().add(vec2(x+.5,y+.5)).div(half)
      const v=texture(terms.texture,q)
      const diff=v.w.sub(z).div(z.mul(.007).add(.022))
      const w=(x?frac.x:frac.x.oneMinus()).mul(y?frac.y:frac.y.oneMinus())
      sum.addAssign(vec3(v.xy,1).mul(w.div(diff.mul(diff).add(1))))
    }
    const occlusion=sum.xy.div(sum.z)
    const peak=light.x.max(light.y).max(light.z)
    const protect=smoothstep(.32,1.4,peak).mul(.84).oneMinus()
    const fade=smoothstep(20,38,z).oneMinus().mul(protect).mul(z.greaterThan(.06).toFloat())
    const dark=occlusion.x.add(occlusion.y.mul(.32)).min(.78).mul(fade)
    return vec4(light.mul(dark.oneMinus()),1)
  })
  function resize(x,y){
    const w=Math.ceil(x/2),h=Math.ceil(y/2)
    size.value.set(x,y)
    half.value.set(w,h)
    terms.setSize(w,h)
    target.setSize(x,y)
  }
  function draw(r,camera,frame){
    const e=camera.projectionMatrix.elements
    lens.value.set(e[0],e[5],e[8],e[9])
    viewLight.value.set(-.56,.6,.57).transformDirection(camera.matrixWorldInverse)
    contact.value=+(s.contactShadows&&s.shadows&&s.sun&&camera.isPerspectiveCamera)
    ambient.value=+(s.ambientOcclusion&&camera.isPerspectiveCamera)
    turn.value=s.temporalAA?frame%8*.375:0
    r.setRenderTarget(terms)
    evaluate.render(r)
    r.setRenderTarget(target)
    combine.render(r)
    r.setRenderTarget(null)
  }
  return {target,draw,resize,dispose(){
    target.dispose()
    terms.dispose()
    evaluate.material.dispose()
    combine.material.dispose()
  }}
}
