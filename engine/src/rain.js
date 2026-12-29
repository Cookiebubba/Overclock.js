import {movingObject} from './scene/motion.js'
import { riverHeight } from './river.js'
import * as T from "../node_modules/three/build/three.webgpu.js"
import { positionGeometry, positionLocal, positionWorld, positionView, uv, uniform, cameraPosition, cameraWorldMatrix,
  texture, screenUV, vec2, vec3, vec4, attribute, smoothstep, sin, cos, mix, varying,time } from "../node_modules/three/build/three.tsl.js"

// Depth-tested alternative to the separate rainfall compositing pass.
// wind: horizontal [x,z] drift in m/s. Taper fades both ends of the streak.
export function rainStreaks(scene,count=9000,{wind=[1.4,.7],taper=false}={}){
  if(!Array.isArray(wind)||wind.length!==2||!Number.isFinite(wind[0])||!Number.isFinite(wind[1]))
    throw TypeError('Rain wind needs [x,z] in metres per second')
  const g=new T.InstancedBufferGeometry(),plane=new T.PlaneGeometry()
  g.index=plane.index
  g.setAttribute('position',plane.attributes.position)
  g.setAttribute('normal',plane.attributes.normal)
  const seeds=new Float32Array(count*3)
  let seed=19
  for(let i=0;i<seeds.length;i++)seeds[i]=(seed=Math.imul(seed,16807)>>>0)/4294967296
  g.setAttribute('drop',new T.InstancedBufferAttribute(seeds,3))
  const m=new T.MeshBasicNodeMaterial({transparent:true,depthWrite:false,fog:false,side:T.DoubleSide})
  const drift=vec3(wind[0],-11,wind[1]),extent=vec3(22,14,22)
  const p=attribute('drop','vec3').add(drift.mul(time).sub(cameraPosition).div(extent)).fract().sub(.5).mul(extent)
  const right=cameraWorldMatrix.mul(vec4(1,0,0,0)).xyz
  m.positionNode=cameraPosition.add(p).add(drift.mul(positionLocal.y.mul(.016))).add(right.mul(positionLocal.x.mul(.009)))
  m.colorNode=vec3(.63,.75,.87)
  m.opacityNode=smoothstep(1,4,positionWorld.distance(cameraPosition)).mul(.19)
  // In the fragment positionLocal already contains the drop's translation.
  if(taper)m.opacityNode=m.opacityNode.mul(positionGeometry.y.abs().mul(2).oneMinus())
  const mesh=new T.Mesh(g,m)
  mesh.frustumCulled=mesh.visible=false
  scene.add(mesh)
  return amount=>{g.instanceCount=Math.round(amount*count);mesh.visible=g.instanceCount>0}
}

// Rasterise static triangles from above once. The height grid clips drops
// beneath eaves, inside buildings and below both arches of a bridge.
export function rainCover(root,bounds,width=384,water=null,planes=false) {
  const [l,r,t,b]=bounds??[-50,50,-50,50]
  const height=Math.max(1,Math.ceil(width*(b-t)/(r-l)))
  const data=new Uint8Array(width*height)
  const field=planes?new Float32Array(width*height*4):null
  const sx=width/(r-l),sy=height/(b-t)
  const a=new T.Vector3(),q=new T.Vector3(),v=new T.Vector3()
  root.traverse(o=>{
    if(!o.isMesh||movingObject(o)||o.isInstancedMesh) return
    const {index,attributes:{position}}=o.geometry
    function projected(i,p){
      p.fromBufferAttribute(position,index?index.getX(i):i).applyMatrix4(o.matrixWorld)
      p.x=(p.x-l)*sx-.5
      p.z=(p.z-t)*sy-.5
    }
    for(let i=0,n=index?.count??position.count;i+2<n;i+=3){
      projected(i,a);projected(i+1,q);projected(i+2,v)
      const dx=q.x-a.x,dz=q.z-a.z,ex=v.x-a.x,ez=v.z-a.z
      const det=dx*ez-dz*ex
      if(Math.abs(det)<.15) continue
      const gx=((q.y-a.y)*ez-(v.y-a.y)*dz)*sx/det
      const gz=((v.y-a.y)*dx-(q.y-a.y)*ex)*sy/det
      const kind=o===water||o.userData.riverSurface?-1:1
      const x0=Math.max(0,Math.ceil(Math.min(a.x,q.x,v.x))),x1=Math.min(width-1,Math.max(a.x,q.x,v.x))
      const z0=Math.max(0,Math.ceil(Math.min(a.z,q.z,v.z))),z1=Math.min(height-1,Math.max(a.z,q.z,v.z))
      for(let z=z0;z<=z1;z++) for(let x=x0;x<=x1;x++){
        const u=((x-a.x)*ez-(z-a.z)*ex)/det,w=((z-a.z)*dx-(x-a.x)*dz)/det
        if(u<0||w<0||u+w>1) continue
        const top=a.y+(q.y-a.y)*u+(v.y-a.y)*w
        const at=x+z*width
        // Keep the upper plane even on steep faces. They block drops,
        // but will be rejected as launch sites by the vertex shader.
        if(field){
          const k=at*4
          if(field[k+3] && field[k]>=top)continue
          field[k]=top
          field[k+1]=Math.max(-4,Math.min(4,gx))
          field[k+2]=Math.max(-4,Math.min(4,gz))
          field[k+3]=kind
        }
        data[at]=Math.min(255,Math.max(data[at],Math.round((top+5)*7)))
      }
    }
  })
  const cover=new T.DataTexture(data,width,height,T.RedFormat)
  cover.needsUpdate=true
  let surface=null
  if(field){
    surface=new T.DataTexture(Uint16Array.from(field,T.DataUtils.toHalfFloat),width,height,T.RGBAFormat,T.HalfFloatType)
    surface.needsUpdate=true
  }
  return {cover,surface,origin:[l,t],extent:[r-l,b-t]}
}

export function rainfall(root,bounds,lights,own,shelter,noise,channel,flow,breakers) {
  const {cover,origin,extent}=shelter??rainCover(root,bounds)
  if(!shelter) own(cover)
  const snow=uniform(0)
  const g=own(new T.InstancedBufferGeometry())
  const strip=new T.PlaneGeometry()
  g.index=strip.index
  g.setAttribute('position',strip.attributes.position)
  g.setAttribute('uv',strip.attributes.uv)
  const count=46000
  const offsets=new Float32Array(count*4)
  let seed=923
  for(let i=0;i<offsets.length;i++) offsets[i]=((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
  g.setAttribute('seed',new T.InstancedBufferAttribute(offsets,4))
  g.instanceCount=count
  const field=new T.Scene()
  const clock=uniform(0)
  const seed4=attribute('seed','vec4')
  const size=vec3(31,19,31)
  const speed=seed4.w.mul(3).add(7)
  const drift=vec3(1.36,-9.7,2.51).mul(speed.div(9.7))
  const gust=sin(clock.mul(1.73).add(seed4.x.mul(4))).mul(.17)
  const flutter=sin(seed4.z.mul(17).add(clock.mul(seed4.y.add(.74))))
  const curl=sin(seed4.x.mul(23).add(clock.mul(1.7)))
  const trajectory=vec3(.64,seed4.w.mul(-1.26).sub(.79),.27).mul(clock)
    .add(vec3(flutter.mul(.48),gust,curl.mul(.35)))
  const travel=mix(drift.mul(clock).add(vec3(0,0,gust)),trajectory,snow)
  const world=seed4.xyz.add(travel.sub(cameraPosition).div(size)).fract().sub(.5).mul(size).add(cameraPosition)
  const blur=positionLocal.y.mul(.011).mul(seed4.w.add(.62))
  const distance=world.sub(cameraPosition).length()
  const width=distance.mul(.0011).add(.0028).mul(positionLocal.x)
  const right=cameraWorldMatrix.mul(vec4(1,0,0,0)).xyz
  const up=cameraWorldMatrix.mul(vec4(0,1,0,0)).xyz
  const flake=right.mul(positionLocal.x).add(up.mul(positionLocal.y))
    .mul(seed4.w.pow(3).mul(.031).add(.011)).mul(distance.mul(.068).add(1))
  const position=world.add(mix(right.mul(width).add(drift.mul(blur)),flake,snow))
  const st=positionWorld.xz.sub(vec2(...origin)).div(vec2(...extent))
  const roof=texture(cover,st).r.mul(255/7).sub(5)
  const visible=smoothstep(-.015,.065,positionWorld.y.sub(roof))
  const edge=uv().sub(.5).abs().mul(2)
  const profile=mix(edge.x.oneMinus().mul(edge.y.mul(edge.y).oneMinus()),
    smoothstep(.09,1,edge.length()).oneMinus().mul(.74),snow)
  const range=cameraPosition.sub(positionWorld).length()
  const fade=smoothstep(.75,2.8,range).mul(smoothstep(7.5,15,range).oneMinus())
  const radiance=lights.scatter()
  const energy=radiance.r.max(radiance.g).max(radiance.b)
  const sparkle=mix(.17,.32,smoothstep(.08,1.3,energy))
  const sceneDepth=texture(new T.Texture(),screenUV)
  const gap=sceneDepth.z.add(positionView.z)
  const coverage=sceneDepth.z.lessThan(.001).select(1,smoothstep(0,.13,gap))
  const m=own(new T.MeshBasicNodeMaterial({depthTest:false,depthWrite:false,transparent:true,
    side:T.DoubleSide,blending:T.AdditiveBlending,fog:false}))
  m.forceSinglePass=true
  m.positionNode=position
  m.colorNode=vec3(.13,.22,.34).add(radiance.min(2).mul(vec3(.47,.38,.34))).mul(mix(1,2.6,snow))
  m.opacityNode=profile.mul(fade).mul(sparkle).mul(visible).mul(coverage)
  const mesh=new T.Mesh(g,m)
  mesh.frustumCulled=false
  field.add(mesh)
  let contacts
  return {
    draw(r,camera,depth,time,flakes=false,preset='high',impacts=false,water=true) {
      const active=impacts && !flakes && !!shelter?.surface && !!noise
      if(active && !contacts){
        contacts=spray(shelter,noise,clock,sceneDepth,lights,own,channel,flow,breakers)
        field.add(contacts.mesh)
      }
      if(contacts){
        contacts.mesh.visible=active
        contacts.water.value=+water
      }
      snow.value=+flakes
      g.instanceCount=preset==='low'?8200:preset==='medium'?21600:count
      clock.value=time
      sceneDepth.value=depth
      const clear=r.autoClearColor
      r.autoClearColor=false
      try{r.render(field,camera)}finally{r.autoClearColor=clear}
    }
  }
}

// Two staggered cells make expanding rings on puddles and water without
// per-drop CPU simulation. Keep the small ripples out of the distance.
const density=2.2, rateA=1.47, rateB=1.83
function drop(cell,time,noise) {
  const salt=texture(noise,cell.mul(.301).add(.031)).level(0).rgb
  const age=time.add(salt.b.mul(15)).fract()
  const center=salt.xy.sub(.5).mul(-.37).add(.5)
  return {salt,age,center}
}

export function ripples(world,clock,noise) {
  const p=world.xz.mul(density)
  const wave=(st,time)=>{
    const {age,center}=drop(st.floor(),time,noise)
    const at=st.fract().sub(center)
    const d=at.length()
    const r=d.sub(age.mul(.296))
    const amp=smoothstep(.002,.056,r.abs()).oneMinus().mul(age.oneMinus())
    return at.div(d.max(.001)).mul(amp).mul(sin(r.mul(97)))
  }
  const fade=smoothstep(3,16,positionWorld.sub(cameraPosition).length()).oneMinus()
  return wave(p,clock.mul(rateA)).add(wave(p.add(.5),clock.mul(rateB))).mul(fade)
}

// Six secondary droplets, an incoming streak and a short-lived spray core.
// Moving the window by whole cells keeps each splash fixed in world space.
function spray({surface,origin,extent},noise,clock,depth,lights,own,channel,flow,breakers) {
  const water=uniform(1), side=38, pieces=8
  const g=own(new T.InstancedBufferGeometry().copy(new T.PlaneGeometry()))
  const count=side*side*2*pieces
  const sites=new Float32Array(count*4)
  let k=0
  for(let z=-side/2;z<side/2;z++)for(let x=-side/2;x<side/2;x++){
    for(let row=0;row<2;row++)for(let j=0;j<pieces;j++){
      sites[k++]=x
      sites[k++]=z
      sites[k++]=row
      sites[k++]=j
    }
  }
  g.setAttribute('site',new T.InstancedBufferAttribute(sites,4))
  g.instanceCount=count
  const site=attribute('site','vec4')
  const cell=cameraPosition.xz.mul(density).floor().add(site.xy)
  const rate=mix(rateA,rateB,site.z)
  const {salt,age,center}=drop(cell,clock.mul(rate),noise)
  const xz=cell.add(center).sub(site.z.mul(.5)).div(density)
  const st=xz.sub(vec2(...origin)).div(vec2(...extent))
  const pixel=vec2(surface.image.width,surface.image.height)
  const offset=st.mul(pixel).fract().sub(.5).div(pixel).mul(vec2(...extent))
  const ground=texture(surface,st).level(0)
  const y=ground.r.add(offset.dot(ground.gb))
  const rise=channel?riverHeight(xz.x.sub((channel.left+channel.right)*.5),
    xz.y.negate().add((channel.start+channel.end)*.5),clock,channel,breakers).mul(flow).mul(ground.a.lessThan(0).toFloat()):0
  const base=vec3(xz.x,y.add(.002).add(rise),xz.y)
  const inside=st.sub(.5).abs()
  const enabled=inside.x.max(inside.y).lessThan(.5).and(ground.gb.dot(ground.gb).lessThan(1.22))
    .and(ground.a.greaterThan(.5).or(ground.a.lessThan(-.5).and(water.greaterThan(0))))
  const range=base.sub(cameraPosition).length()
  const fade=smoothstep(.16,.56,range).mul(smoothstep(3.3,7.6,range).oneMinus())
  const time=age.div(rate)
  const phase=site.w.mul(2.39996).add(salt.r.mul(23)).add(salt.b.mul(15))
  const rand=salt.mul(vec3(13.15,8.79,12.71)).add(site.w.mul(vec3(.617,.401,.719))).fract()
  const size=salt.g.mul(7.27).fract().mul(.57).add(.56)
  const launch=rand.x.mul(.65).add(.59).mul(size)
  const speed=rand.y.mul(.34).add(.15)
  const spread=vec2(cos(phase),sin(phase)).mul(speed).add(vec2(.033,.071))
  const dy=launch.sub(time.mul(4.905)).mul(time)
  const distance=spread.mul(time)
  const delta=vec3(distance.x,dy.add(distance.dot(ground.gb)),distance.y)
  const velocity=vec3(spread.x,launch.sub(time.mul(9.81)),spread.y)
  const right=cameraWorldMatrix.mul(vec4(1,0,0,0)).xyz
  const up=cameraWorldMatrix.mul(vec4(0,1,0,0)).xyz
  const width=rand.z.mul(.0039).add(.0024).mul(size).add(range.mul(.00069))
  const quad=right.mul(positionLocal.x).add(up.mul(positionLocal.y))
  const bubble=delta.add(quad.mul(width)).add(velocity.mul(positionLocal.y.mul(.006)))
  const flight=smoothstep(0,.007,dy).mul(smoothstep(.12,.29,time).oneMinus())
  const jet=time.mul(10).clamp()
  const core=right.mul(positionLocal.x).mul(jet.mul(.071).add(.012))
    .add(up.mul(uv().y).mul(jet.mul(.049).add(.005))).mul(size)
  const incoming=age.oneMinus().div(rate)
  const streak=vec3(-1.36,9.7,-2.51).mul(incoming.add(positionLocal.y.mul(.008)))
    .add(right.mul(positionLocal.x).mul(width))
  // The part number reaches the fragment shader through a floating
  // varying. Ranges tolerate tiny perspective interpolation errors.
  const approach=site.w.greaterThan(6.5)
  const burst=site.w.greaterThan(5.5).and(site.w.lessThan(6.5))
  const gain=approach.select(smoothstep(.042,.112,incoming).oneMinus().mul(.32),
    burst.select(jet.oneMinus().mul(.73),flight.mul(rand.z.mul(.44).add(.31))))
  const opacity=enabled.select(gain.mul(fade),0)
  const part=approach.select(streak,burst.select(core,bubble))
  const m=own(new T.MeshBasicNodeMaterial({depthTest:false,depthWrite:false,transparent:true,
    side:T.DoubleSide,blending:T.AdditiveBlending,fog:false}))
  m.forceSinglePass=true
  m.positionNode=base.add(part.mul(opacity.greaterThan(.001).toFloat()))
  const d=uv().mul(2).sub(1)
  const mask=smoothstep(.08,1,d.dot(d)).oneMinus()
  const spreadAtHeight=uv().y.mul(.52).add(.17)
  const rim=d.x.abs().sub(spreadAtHeight).abs()
  const lip=sin(d.x.mul(21).add(uv().y.mul(3))).mul(.18).add(.82)
  const shape=smoothstep(.016,.29,rim).oneMinus().mul(smoothstep(.05,lip,uv().y).oneMinus())
    .add(smoothstep(0,.38,uv().y).oneMinus().mul(mask).mul(.21))
  const gap=depth.z.add(positionView.z)
  const lit=lights.scatter().min(2)
  m.colorNode=vec3(.24,.36,.47).add(lit.mul(vec3(.58,.51,.43)))
  m.opacityNode=varying(opacity).mul(burst.select(shape,mask)).mul(smoothstep(0,.024,gap))
  const mesh=new T.Mesh(g,m)
  mesh.frustumCulled=false
  return {mesh,water}
}
