// Draws the list of gpu-particles.js in a Three scene: one indirect draw of
// as many camera-facing quads as particles are alive, each read from the
// list by its instance. Colours arrive lit and multiplied by their opacity,
// so one blend serves smoke (which covers) and fire (which only adds), and
// the order they are drawn in matters only where smoke crosses smoke.
import * as T from "../../node_modules/three/build/three.webgpu.js"
import {storage,instanceIndex,positionGeometry,cameraPosition,cameraWorldMatrix,varying,vec4,float,select,mrt} from "../../node_modules/three/build/three.tsl.js"
import {particleSystem} from '../particles.js'
import {gpuParticles} from './gpu-particles.js'
import {SHOWN_FLOATS} from './particle-wgsl.js'

// particles: a gpuParticles. zero: outputs of the scene pass besides its
// colour that the quads must leave as they are (their blend adds to a
// target whose alpha is nought). soft: how sharply a puff's edge falls off.
export function particleMesh(renderer,particles,{zero=[],soft=1.5,order=50}={}){
  const backend=renderer.backend
  const attribute=new T.StorageBufferAttribute(new Float32Array(4),4)
  backend.get(attribute).buffer=particles.shown
  const list=storage(attribute,'vec4',particles.capacity*SHOWN_FLOATS/4).toReadOnly()
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.BufferAttribute(new Float32Array([-1,-1,0,1,-1,0,1,1,0,-1,-1,0,1,1,0,-1,1,0]),3))
  // Passes that write normals ask every geometry for one.
  geometry.setAttribute('normal',new T.BufferAttribute(new Float32Array(18).map((_,i)=>i%3===1?1:0),3))
  const args=new T.IndirectStorageBufferAttribute(new Uint32Array(4),1)
  backend.get(args).buffer=particles.args
  geometry.setIndirect(args)
  geometry.boundingSphere=new T.Sphere(new T.Vector3(),Infinity)

  const at=instanceIndex.mul(3)
  const placed=list.element(at),tint=list.element(at.add(1)),streak=list.element(at.add(2))
  const corner=positionGeometry.xy,radius=placed.w
  const length=streak.xyz.length()
  const along=streak.xyz.div(length.max(1e-5))
  const toEye=cameraPosition.sub(placed.xyz).normalize()
  const across=along.cross(toEye)
  const side=across.div(across.length().max(1e-5))
  const right=cameraWorldMatrix.mul(vec4(1,0,0,0)).xyz,up=cameraWorldMatrix.mul(vec4(0,1,0,0)).xyz
  // A streak lies along its flight once that is longer than it is wide.
  const drawn=length.greaterThan(radius.mul(.25))
  const x=select(drawn,side,right).mul(radius),y=select(drawn,along.mul(radius.add(length.mul(.5))),up.mul(radius))
  const material=new T.MeshBasicNodeMaterial({transparent:true,depthWrite:false,fog:false,side:T.DoubleSide})
  material.positionNode=placed.xyz.add(x.mul(corner.x)).add(y.mul(corner.y))
  const colour=varying(tint),where=varying(corner)
  const fall=float(1).sub(where.dot(where)).max(0).pow(soft)
  material.outputNode=vec4(colour.rgb.mul(fall),colour.a.mul(fall))
  // Only where the pass has such outputs: a pass without them would be left with none.
  const zeroed=zero.length?mrt(Object.fromEntries(zero.map(name=>[name,vec4(0)]))):null
  material.blending=T.CustomBlending
  material.blendSrc=material.blendSrcAlpha=T.OneFactor
  material.blendDst=material.blendDstAlpha=T.OneMinusSrcAlphaFactor
  const mesh=new T.Mesh(geometry,material)
  mesh.name='particles'
  mesh.frustumCulled=false
  mesh.matrixAutoUpdate=false
  mesh.castShadow=mesh.receiveShadow=false
  mesh.renderOrder=order
  if(zeroed)mesh.onBeforeRender=r=>{material.mrtNode=r.getMRT()?zeroed:null}
  return mesh
}

// One layer owns an emitter timeline, GPU simulation and indirect draw.
// Effects are plain particleLook recipes keyed by name. The caller owns
// time and the scene, including any emitter lights it wants to publish.
export async function particleLayer(renderer,{effects,rate=20,light=null,capacity=65536,...draw}){
  const device=renderer.backend.device
  const system=particleSystem({effects:Object.keys(effects),rate})
  const particles=await gpuParticles(device,{light,capacity,rate,looks:Object.values(effects)})
  const mesh=particleMesh(renderer,particles,draw)
  const towards=new T.Vector3()
  let previous=null
  function step(time,{camera,sun,fill,wind=[0,0,0],floor=-1e9,emitters}){
    if(!Number.isFinite(time)||time<0||time<previous)throw RangeError('Particle time must not go backwards')
    const dt=Math.min(.1,time-(previous??time))
    previous=time
    system.step(time)
    emitters?.(system)
    if(sun)towards.copy(sun.position).sub(sun.target?.position??new T.Vector3()).normalize()
    else towards.set(.4,.8,.3).normalize()
    const k=fill?fill.intensity/Math.PI:.2,up=fill?.color??{r:1,g:1,b:1},down=fill?.groundColor??up
    const view={time,dt,eye:camera.position.toArray(),wind,floor,
      sun:{direction:towards.toArray(),colour:sun?[sun.color.r*sun.intensity,sun.color.g*sun.intensity,sun.color.b*sun.intensity]:[0,0,0]},
      ambient:[(up.r+down.r)*k/2,(up.g+down.g)*k/2,(up.b+down.b)*k/2]}
    const encoder=device.createCommandEncoder()
    particles.render(encoder,{...view,records:system.take()})
    device.queue.submit([encoder.finish()])
    return view
  }
  function dispose(){
    mesh.removeFromParent()
    mesh.geometry.dispose()
    mesh.material.dispose()
    particles.destroy()
  }
  return {mesh,system,particles,step,dispose,
    stats:()=>({made:particles.made,waiting:particles.waiting,capacity:particles.capacity,bytes:particles.bytes})}
}
