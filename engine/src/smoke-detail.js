import * as T from "../node_modules/three/build/three.webgpu.js"
import {Fn,If,Loop,Break,modelWorldMatrix,texture,texture3D,positionWorld,positionView,cameraPosition,
  screenUV,screenCoordinate,vec2,vec3,vec4,float,mix,smoothstep,sin,cos} from "../node_modules/three/build/three.tsl.js"
import {opening} from './indirect.js'

// A flue has one closed, tapered hull. Its sheared coordinates follow
// the prevailing wind. A back-face fragment gives the exit from the hull
// even when the eye is inside. Intersect the ray with all six entry planes.
const height=10.5,foot=.48,slope=.32
const wx=.56,wz=-.28
export function chimneyHull(){
  const box=new T.BoxGeometry(2,1,2)
  const p=box.attributes.position
  for(let i=0;i<p.count;i++){
    const y=(p.getY(i)+.5)*height,r=foot+slope*y
    p.setXYZ(i,p.getX(i)*r+wx*y,y,p.getZ(i)*r+wz*y)
  }
  box.computeBoundingSphere()
  return box
}

// Planes are signed distances up to a scale, positive inside.
export const planes=[
  [0,1,0,0],[0,-1,0,height],[1,slope-wx,0,foot],[-1,slope+wx,0,foot],
  [0,slope-wz,1,foot],[0,slope+wz,-1,foot]
]
function enter(eye,dir){
  const start=float(0).toVar()
  for(const [x,y,z,w] of planes){
    const n=vec3(x,y,z),speed=dir.dot(n)
    const distance=eye.dot(n).add(w).negate().div(speed.max(.000001))
    start.assign(start.max(speed.greaterThan(0).select(distance,0)))
  }
  return start
}

export function smokeDetail({clock,own,gi,sunbeam,dome,lights,controls,aerial,ultra}){
  const scene=new T.Scene()
  const depth=texture(new T.Texture(),screenUV)
  const wind=vec2(wx,wz)
  const centre=modelWorldMatrix.element(3).xyz
  let geometry,material,locations=[]
  function setup(sources){
    locations=sources
  }
  function build(){
    geometry=own(chimneyHull())
    material=own(new T.NodeMaterial())
    material.transparent=true
    material.side=T.BackSide
    material.depthTest=material.depthWrite=material.fog=false
    const field=dome.turbulence()
    const steps=ultra?36:24
    const axis=vec3(...opening).normalize()
    const noise=p=>texture3D(field,p).level(0).rg
    material.fragmentNode=Fn(()=>{
      const toExit=positionWorld.sub(cameraPosition).toVar()
      const dir=toExit.normalize().toVar()
      const eye=cameraPosition.sub(centre).toVar()
      const from=enter(eye,dir)
      const distance=toExit.length().toVar()
      const scale=positionView.z.negate().div(distance).max(.001)
      const opaque=depth.b.div(scale)
      const to=opaque.greaterThan(0).select(opaque.min(distance),distance).toVar()
      const result=vec4(0).toVar()
      If(to.greaterThan(from),()=>{
        // A single incident field per segment. Internal density samples
        // estimate extinction from the lit edge to the core of the plume.
        const mid=from.add(to).mul(.5)
        const at=cameraPosition.add(dir.mul(mid)).toVar()
        const ambient=mix(vec3(.49,.55,.64),vec3(.052,.073,.11),controls.twilight)
        const visible=sunbeam.scatter(at,dir,to.sub(from),gi.openingAt(at))
        const phase=dir.dot(axis).max(0).pow(7).mul(.59).add(.213)
        const key=vec3(1.0,.59,.36).mul(visible).mul(phase).mul(controls.sun).mul(controls.twilight)
          .mul(dome.through(at).mul(1.12).add(.133)).toVar()
        const fill=ambient.add(gi.sample(at).rgb.mul(.36).mul(controls.dynamicGI))
          .add(lights.scatter(at,controls.spellScattering).min(5).mul(.19)).toVar()
        const dt=to.sub(from).div(steps).toVar()
        const pixel=screenCoordinate.xy.floor()
        const jitter=pixel.dot(vec2(.06711056,.00583715)).fract().mul(52.982).fract().mul(.77).add(.115)
        const offset=centre.mul(vec3(.348,.073,.176)).toVar()
        const strength=sin(offset.x.add(offset.z).mul(2.13)).mul(.27).add(.836)
        const source=vec3(.175,.049,.015).mul(controls.lanterns)
        const t=clock.mul(.91)
        const running=vec4(0).toVar()
        Loop(steps,({i})=>{
          If(running.a.greaterThan(.989),()=>{Break()})
          const ray=from.add(dt.mul(i.toFloat().add(jitter)))
          const p=eye.add(dir.mul(ray)).toVar()
          const y=p.y.max(0).toVar()
          const heightPhase=y.sub(t)
          const q=p.xz.sub(wind.mul(y)).toVar()
          // The plume leaves almost vertically. It bends into the wind
          // above the brick cap. Twist a second frequency into the edges.
          const scale=y.mul(.158).add(.142)
          const broad=noise(offset.add(vec3(q.x,heightPhase,q.y).mul(.16))).sub(.5).toVar()
          const twist=heightPhase.mul(1.83).add(offset.z).add(broad.x)
          const bend=wind.mul(y.mul(-1.4).exp().oneMinus()).mul(.41)
          const side=q.add(bend).add(broad.mul(y.mul(.38).add(.041)))
            .add(vec2(sin(twist),cos(twist)).mul(scale).mul(.53)).toVar()
          const radial=side.dot(side).div(scale.mul(scale)).toVar()
          If(radial.lessThan(4),()=>{
            const st=vec3(side.x,heightPhase,side.y).mul(vec3(.37,.26,.37)).add(broad.x.mul(.26)).add(offset)
            const curls=noise(st).toVar()
            const small=noise(st.mul(3.63).add(curls.x.mul(.195))).toVar()
            const vapour=curls.x.mul(.52).add(curls.y.mul(.21)).add(small.x.mul(.21)).add(small.y.mul(.13))
              .add(broad.x.mul(.32)).sub(radial.mul(.172))
            const body=smoothstep(.156,.684,vapour)
            const density=body.add(radial.mul(-3.55).exp().mul(.536))
              .mul(smoothstep(1.05,4.,radial).oneMinus()).mul(smoothstep(.18,height,y).oneMinus())
              .mul(smoothstep(0,.14,y)).mul(strength).mul(3.26).div(y.mul(1.09).add(1))
              .mul(broad.y.mul(.87).add(.966)).mul(sin(twist.mul(1.96)).mul(.225).add(.874)).toVar()
            const opacity=density.mul(dt).negate().exp().oneMinus().mul(running.a.oneMinus())
            const toward=side.dot(axis.xz).div(scale).clamp(-1,1)
            const path=toward.oneMinus().mul(scale).mul(.93)
            const outer=noise(st.add(axis.mul(scale.mul(.24)))).x
            const lit=outer.mul(density).mul(path).mul(-3.14).exp()
            const albedo=curls.x.mul(.463).add(.447)
            const rgb=fill.add(key.mul(lit)).mul(albedo).add(source.mul(y.mul(-4).exp()))
            running.addAssign(vec4(rgb,1).mul(opacity))
          })
        })
        const fog=aerial(mid.mul(scale))
        const lit=running.rgb.div(running.a.max(.00001)).mul(fog.a.oneMinus()).add(fog.rgb)
        result.assign(vec4(lit,running.a))
      })
      return result
    })()
    for(const p of locations){
      const item=new T.Mesh(geometry,material)
      item.position.copy(p)
      scene.add(item)
    }
  }
  function draw(r,camera,s,target,motion){
    if(!s.plumeDetail||!s.chimneySmoke||!s.volumetrics||!s.froxelFog||!locations.length||
       !camera.isPerspectiveCamera||!motion)return
    if(!geometry)build()
    depth.value=motion
    const prev=r.getRenderTarget(),clear=r.autoClear
    try{
      r.autoClear=false
      r.setRenderTarget(target)
      r.render(scene,camera)
    }finally{r.autoClear=clear;r.setRenderTarget(prev)}
  }
  return {draw,setup}
}
