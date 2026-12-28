import * as T from "../node_modules/three/build/three.webgpu.js"
import {attribute,uniform,vec3,sin,uv,positionLocal,cameraWorldMatrix,vec4} from "../node_modules/three/build/three.tsl.js"

export function spray(w,level,own,lights) {
  const clock=uniform(0),aerated=uniform(0)
  const g=own(new T.InstancedBufferGeometry())
  const card=new T.PlaneGeometry()
  g.index=card.index
  g.setAttribute('position',card.attributes.position)
  g.setAttribute('normal',card.attributes.normal)
  g.setAttribute('uv',card.attributes.uv)
  g.instanceCount=1536
  const random=new Float32Array(g.instanceCount*4)
  let seed=61001
  for(let i=0;i<random.length;i++) random[i]=((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296)
  g.setAttribute('spray',new T.InstancedBufferAttribute(random,4))
  const m=own(new T.MeshBasicNodeMaterial({side:T.DoubleSide}))
  const s=attribute('spray','vec4')
  const age=clock.mul(s.w.mul(.7).add(1.31)).add(s.z).fract()
  const kick=s.y.pow(2).mul(2.1).add(.31)
  const flight=age.mul(.68)
  const lift=sin(age.mul(Math.PI)).mul(s.w.mul(.4).add(.083)).mul(kick)
  const fall=s.y.mul(1.17).mul(age.oneMinus()).sub(flight.pow(2).mul(3.7))
  const exiting=s.x.lessThan(w.blades?.528:.79)
  const cross=Math.sqrt(Math.max(0,w.radius**2-(w.y-level)**2))
  const x=s.z.sub(.5).mul(w.width*.84)
  const y=exiting.select(lift,fall)
  const z=exiting.select(s.x.mul(1.58).sub(.31).sub(flight.mul(kick)).sub(cross),
    s.y.sqrt().mul(-1.09).sub(cross).sub(flight.mul(.51)).add(s.w.mul(.29)))
  const right=cameraWorldMatrix.mul(vec4(1,0,0,0)).xyz
  let origin=vec3(x,y,z),fallStretch=positionLocal.y
  if(w.blades&&w.spin>0){
    // Find the blade at release. The angle starts at the downward
    // vertical, measured towards the tailrace. A deep paddle carries
    // some of its water through several pitches before it drains.
    const separation=2*Math.PI/w.blades
    const immersion=w.y-level
    const emerge=Math.acos(Math.min(1,Math.max(-1,immersion/w.radius)))
    const pitch=w.carry?s.x.sub(.528).div(.472).clamp().pow(2.34).mul(w.carry).floor():s.x.greaterThan(.845).select(1,0)
    const t=age.mul(w.carry?pitch.mul(.109).add(.562):.58)
    const arc=clock.sub(t).mul(w.spin).sub(emerge).div(separation)
    const theta=arc.fract().add(pitch).mul(separation).add(emerge)
    const radius=s.y.mul(.157).add(w.radius-.072)
    const forward=theta.sin().mul(radius),below=theta.cos().mul(radius)
    const height=below.negate().add(immersion).add(forward.mul(w.spin).mul(t)).sub(t.mul(t).mul(4.905))
    const offset=forward.negate().sub(below.mul(w.spin).mul(t))
    const falling=vec3(s.z.sub(.5).mul(w.width),height,offset)
    origin=exiting.select(origin,falling)
    fallStretch=positionLocal.y.mul(exiting.select(1,t.mul(4.193).add(.526)))
  }
  const size=s.w.mul(.016).add(.006).mul(aerated.mul(.36).oneMinus()).mul(w.carry?1.73:1)
  const length=exiting.select(.048,.113).mul(s.y.add(.21)).mul(aerated.mul(.48).oneMinus())
  m.positionNode=origin.add(right.mul(positionLocal.x.mul(size)))
    .add(vec3(0,fallStretch.mul(length),positionLocal.y.mul(length).mul(.24)))
  const bead=uv().sub(.5).length()
  m.opacityNode=bead.mul(2).oneMinus()
  m.alphaTest=.19
  const mist=sin(age.mul(Math.PI)).mul(s.z.add(.54)).mul(aerated)
  const glint=vec3(.53,.743,.82).mul(mist).mul(uv().y.mul(.81).add(.48))
  m.colorNode=vec3(.061,.125,.152).add(lights.scatter().mul(.066)).mul(s.y.mul(.81).add(.38)).add(glint)
  const mesh=new T.Mesh(g,m)
  mesh.position.set(w.x,level,w.z)
  mesh.rotation.y=w.angle
  mesh.frustumCulled=false
  mesh.raycast=()=>{}
  return {mesh,update(time,active,s){clock.value=time;mesh.visible=active;aerated.value=+(s.breakers&&s.riverFlow)}}
}
