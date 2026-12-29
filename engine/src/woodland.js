import {bracken} from './bracken.js'
import * as T from "../node_modules/three/build/three.webgpu.js"
import {Fn,If,instanceIndex,atomicAdd,atomicStore,storage,uniform,uint,vec2,vec3,vec4,uv,attribute,texture,positionLocal,positionPrevious,positionWorld,normalWorldGeometry,normalMap,mix,smoothstep,varying,normalLocal,transformNormalToView} from "../node_modules/three/build/three.tsl.js"
import {spruce,sprayTexture} from './spruce.js'
import {trails,terrainRing,plant} from './valley.js'
import {roadField,roadSample} from './roads.js'
import {snapTarget} from './cascades.js'

const sunDirection=new T.Vector3(-.56,.6,.57).normalize()
export const lodLimits=[40,133,2380]
export function capacities(spacing,scale,count){
  // At most one tree per cell. Include all cells touching the distance
  // cylinder even at a cell corner, plus the per-tree transition jitter.
  return lodLimits.map((r,i)=>Math.min(count,(2*Math.ceil(r*(i===2?1:scale)*1.12/spacing)+4)**2))
}

export function canopyShadow(list,map){
  const {data,width:w}=map.image
  for(let i=0;i<list.length;i+=4){
    const x=list[i],z=list[i+2]-144
    if(Math.abs(x)>296||Math.abs(z)>296)continue
    const h=list[i+3]
    for(const t of [.36,.55,.74,.88]){
      const y=list[i+1]+t*h
      const u=(x+y*.56/.6+256)*w/512,v=(z-y*.57/.6+256)*w/512
      const r=(1.16-t)*h*.214*w/512
      for(let j=Math.max(0,Math.floor(v-r));j<=Math.min(w-1,v+r);j++){
        for(let k=Math.max(0,Math.floor(u-r));k<=Math.min(w-1,u+r);k++){
          const d=((k-u)**2+(j-v)**2)/(r*r)
          if(d>1)continue
          const a=k+w*j
          data[a]+=(255-data[a])*(1-d)*.92
        }
      }
    }
  }
  map.magFilter=map.minFilter=T.LinearFilter
  map.needsUpdate=true
}

function ground(root,own,kit,maps,paths,info){
  const field=roadField({bounds:[-330,330,-226,434],ground:{paths}},'ultra',2048)
  own(field.mask)
  const road=roadSample(field,kit.noise)
  const m=own(new T.MeshStandardNodeMaterial({roughness:.97}))
  const p=positionWorld.xz
  const macro=texture(kit.noise,p.mul(.039))
  const sample=texture(maps.floor,p.mul(.31))
  const rock=texture(maps.rock,p.mul(.137))
  const grain=texture(maps.stone,p.mul(.56))
  const track=road.lane
  const wear=smoothstep(.12,.94,track.r.mul(.58).add(track.a.mul(.55)).add(road.grit.g.sub(.5).mul(.63)))
    .mul(track.r.add(track.a).clamp()).mul(kit.controls.roadWear)
  const dark=sample.r.mul(.63).add(sample.g.mul(.37))
  const soil=mix(vec3(.088,.045,.021),vec3(.32,.224,.122),grain.r.mul(3.9).clamp())
    .mul(road.beds.b.mul(.56).add(.65))
  const turf=mix(vec3(.27,.19,.105),vec3(.24,.28,.108),smoothstep(.26,.69,macro.g.add(road.beds.r.mul(.14))))
  const bed=turf.mul(dark.mul(.63).add(.108)).mul(track.b.mul(.4).oneMinus())
  const snow=smoothstep(426,650,positionWorld.y.add(texture(kit.noise,p.mul(.0056)).r.mul(164)).sub(77))
    .mul(smoothstep(.54,.86,normalWorldGeometry.y.add(rock.r.mul(.24))))
  const crag=smoothstep(180,395,positionWorld.y).max(smoothstep(.57,.93,normalWorldGeometry.y).oneMinus())
  const wall=mix(rock.rgb.mul(vec3(.75,.81,.88)),vec3(.83,.89,.96),snow)
  const trailDirt=soil.mul(sample.r.mul(.82).add(.57)).mul(texture(maps.bark,p.mul(.23)).r.mul(1.8).add(.62))
  if(kit.shelter)m.aoNode=kit.shelter.skyAt(positionWorld,1).mul(.74).add(.26)
  m.colorNode=mix(mix(bed,trailDirt,wear),wall,crag)
  m.normalNode=mix(normalMap(texture(maps.normal,p.mul(.31)),vec2(.96)),transformNormalToView(normalWorldGeometry),crag).normalize()
  for(let i=0;i<7;i++){
    const g=own(terrainRing(i))
    info.terrainTriangles+=g.index.count/3
    info.bufferBytes+=size(g)
    const o=new T.Mesh(g,m)
    o.userData.terrain=true
    o.receiveShadow=true
    o.renderOrder=-10
    root.add(o)
  }
}
function size(g){
  return g.index.array.byteLength+Object.values(g.attributes).reduce((a,x)=>a+x.array.byteLength,0)
}

export function treeMaterial(lod,out,clock,eye,bark,spray,shelter,cardLight=uniform(1)){
  const m=new T.MeshStandardNodeMaterial({side:T.DoubleSide,roughness:.94,alphaTest:.36})
  // The quarter compacts CPU-selected rows per camera. The woodland
  // compute path still addresses its original storage stream directly.
  const item=out?storage(out,'vec4',out.count).toReadOnly().element(instanceIndex):attribute('stem','vec4')
  const seed=item.x.mul(.5133).add(item.z.mul(.41))
  const angle=lod===2?eye.x.sub(item.x).atan(eye.z.sub(item.z)):seed
  const right=vec3(angle.cos(),0,angle.sin().negate())
  const back=vec3(angle.sin(),0,angle.cos())
  const rotate=v=>right.mul(v.x).add(back.mul(v.z)).add(vec3(0,v.y,0))
  m.positionNode=Fn(builder=>{
    const local=positionLocal.toVar()
    const gust=clock.mul(1.43).add(seed).sin().mul(.006)
      .add(clock.mul(.81).add(item.x.mul(.11)).sin().mul(.007))
    const lean=seed.mul(7.2).sin().mul(.047)
    const wind=local.y.mul(local.y).mul(gust.add(lean))
    const world=rotate(local).add(vec3(wind,0,wind.mul(.37))).mul(item.w).add(item.xyz).toVar()
    if(builder.renderer.getMRT()?.has('velocity'))positionPrevious.assign(world)
    return world
  })()
  const variation=varying(seed.sin().mul(.23).add(.98))
  const needle=attribute('needle','float')
  const height=attribute('position','vec3').y
  const crown=texture(spray,uv())
  const wood=texture(bark,uv()).rgb.mul(vec3(.43,.345,.291)).mul(smoothstep(-.014,.14,height).mul(.69).add(.31))
  const dapple=mix(vec3(.71,.7,.53),vec3(1.55,1.45,.88),smoothstep(.1,.94,height))
  const leaf=crown.rgb.pow(2.2).mul(dapple).mul(variation)
  if(lod<2&&shelter)m.aoNode=shelter.skyAt(positionWorld,1).mul(.74).add(.26)
  // A rotating card must not turn the entire crown toward the key.
  // Retain the side gradients but shorten the camera-facing component.
  const shape=lod===2?normalLocal.mul(vec3(1,1,cardLight.mul(-.61).add(1))):normalLocal
  const tint=lod===2?leaf.mul(cardLight.mul(-.28).add(1)):leaf
  m.colorNode=mix(wood,tint,needle)
  m.normalNode=transformNormalToView(varying(rotate(shape)).normalize())
  m.opacityNode=mix(1,crown.a,needle)
  // Opaque needles cut holes in the depth map. A coloured shadow output
  // would require transmission and a second attachment on every light.
  m.maskShadowNode=m.opacityNode.greaterThan(m.alphaTest)
  return m
}

export async function woodland(def,renderer,root,own,kit,settings){
  if(!renderer.backend.isWebGPUBackend)throw Error('Woodland requires WebGPU')
  const maps={},loader=new T.TextureLoader()
  await Promise.all(Object.entries({bark:'13c',floor:'6c',normal:'6n',rock:'7c',stone:'3c'}).map(async([id,key])=>{
    const tex=maps[id]=own(await loader.loadAsync(def.media+key+'.webp'))
    tex.wrapS=tex.wrapT=T.RepeatWrapping
    if(id!=='normal')tex.colorSpace=T.SRGBColorSpace
    tex.anisotropy=4
  }))
  const info={trees:0,terrainTriangles:0,bufferBytes:0,instances:[0,0,0],triangles:[0,0,0],sample:0}
  const paths=trails()
  ground(root,own,kit,maps,paths,info)
  const floor=bracken(paths[0],own,root,kit,info)
  const list=plant(def,paths)
  canopyShadow(list,kit.forestCover.map)
  info.trees=list.length/4
  const attrs=[]
  function keep(a){
    attrs.push(a)
    info.bufferBytes+=a.array.byteLength
    return a
  }
  const input=keep(new T.StorageBufferAttribute(list,4))
  const all=storage(input,'vec4',input.count).toReadOnly()
  const limits=capacities(def.spacing??4,1.5,info.trees)
  const eye=uniform(new T.Vector3()),clock=uniform(0),scale=uniform(1)
  const planes=Array.from({length:6},()=>uniform(new T.Vector4()))
  const cardLight=uniform(1)
  const sprays=[own(sprayTexture()),own(sprayTexture(true))]
  const draws=limits.map((n,i)=>{
    const g=own(spruce(i))
    info.triangles[i]=g.index.count/3
    info.bufferBytes+=size(g)
    const indirect=keep(new T.IndirectStorageBufferAttribute(new Uint32Array([g.index.count,0,0,0,0]),1))
    g.setIndirect(indirect)
    const out=keep(new T.StorageBufferAttribute(n,4))
    const m=own(treeMaterial(i,out,clock,eye,maps.bark,sprays[+(i===2)],kit.shelter,cardLight))
    const o=new T.Mesh(g,m)
    o.frustumCulled=false
    o.castShadow=i<2
    o.receiveShadow=i<2
    o.renderOrder=i+1
    o.onBeforeRender=()=>{info.passes[i]++}
    root.add(o)
    return {o,indirect,counter:storage(indirect,'uint',5).toAtomic().element(1),stream:storage(out,'vec4',n)}
  })
  const reset=own(Fn(()=>{
    for(const d of draws)atomicStore(d.counter,uint(0))
  })().compute(1))
  const cull=own(Fn(()=>{
    const tree=all.element(instanceIndex).toVar()
    const delta=tree.xyz.sub(eye)
    const dist=delta.dot(delta).toVar()
    If(dist.lessThan(lodLimits[2]**2),()=>{
      const p=vec4(tree.xyz.add(vec3(0,tree.w.mul(.49),0)),1)
      let clip=planes[0].dot(p)
      for(let i=1;i<6;i++)clip=clip.min(planes[i].dot(p))
      // Include trees behind the eye that can shade the local cascade.
      If(clip.greaterThan(tree.w.mul(-.62)).or(dist.lessThan(81**2)),()=>{
        const d=dist.sqrt().div(scale).mul(tree.x.mul(7.123).fract().mul(.18).add(.91))
        function emit(i){
          const {counter,stream}=draws[i]
          const k=atomicAdd(counter,uint(1)).toVar()
          stream.element(k).assign(tree)
        }
        If(d.lessThan(lodLimits[0]),()=>emit(0))
          .ElseIf(d.lessThan(lodLimits[1]),()=>emit(1))
          .Else(()=>emit(2))
      })
    })
  })().compute(input.count,[128]))
  const frustum=new T.Frustum(),vp=new T.Matrix4()
  let reading=false,frames=0,dead=false
  const target=new T.Vector3()
  function prepare(camera,point,dt,s,sun){
    info.passes=[0,0,0]
    floor(point.z,s.wind?dt:0,s)
    const enabled=!!s.vegetation
    for(const d of draws)d.o.visible=enabled
    kit.forestCover.enabled.value=+enabled
    if(!enabled){info.instances=[0,0,0];sun.shadow.needsUpdate=true;return}
    const r=78
    target.copy(point)
    snapTarget(target,r*2/s.shadowSize)
    sun.target.position.copy(target)
    sun.position.copy(target).addScaledVector(sunDirection,194)
    const sc=sun.shadow.camera
    if(sc.right!==r){
      Object.assign(sc,{left:-r,right:r,top:r,bottom:-r,near:1,far:409})
      sc.updateProjectionMatrix()
    }
    sun.shadow.needsUpdate=s.shadows
    eye.value.copy(point)
    cardLight.value=+s.cardLighting
    scale.value=T.MathUtils.clamp(s.detailRange,.45,1.5)
    if(s.wind)clock.value+=dt*(s.storm?1.75:1)
    camera.updateWorldMatrix(true,false)
    vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
    frustum.setFromProjectionMatrix(vp,camera.coordinateSystem)
    frustum.planes.forEach(({normal:{x,y,z},constant},i)=>planes[i].value.set(x,y,z,constant))
    renderer.compute([reset,cull])
    if(!reading&&frames++%6===0){
      reading=true
      Promise.all(draws.map(d=>renderer.getArrayBufferAsync(d.indirect))).then(raw=>{
        if(dead)return
        info.instances=raw.map(b=>new Uint32Array(b)[1])
        info.sample++
      }).finally(()=>{reading=false})
    }
  }
  own({dispose(){
    dead=true
    for(const a of attrs)if(renderer.backend.has(a))renderer._attributes.delete(a)
  }})
  return {info,prepare}
}
