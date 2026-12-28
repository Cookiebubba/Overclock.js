import {DataTexture,RGBAFormat,FloatType,PlaneGeometry,Mesh,MeshStandardNodeMaterial,Vector4} from "../../node_modules/three/build/three.webgpu.js"
import {Fn,cameraViewMatrix,ivec2,mix,positionGeometry,positionPrevious,positionWorld,
        smoothstep,texture,textureLoad,uniform,uv,varying,vec2,vec3,vec4} from "../../node_modules/three/build/three.tsl.js"
import {actorMesh} from '../scene/motion.js'
import {grains} from './grains.js'

// One real vertex per sample. The same mesh goes to depth, velocity and
// shadow passes. Use integer loads, also where float filtering is absent.
export function groundSurface(ground,{bedColour=[.105,.077,.051],castShadow=true}={}){
  const {grid:{nx,nz,cell,x0,z0,seed},material:m,snowMaterial:snow}=ground
  const width=(nx-1)*cell,length=(nz-1)*cell
  const geometry=new PlaneGeometry(width,length,nx-1,nz-1).rotateX(-Math.PI/2)
  const geometryMap=()=>Object.assign(new DataTexture(ground.data.slice(),nx,nz,RGBAFormat,FloatType),
    {name:'Loose ground field',needsUpdate:true})
  const field=geometryMap(),last=geometryMap(),grain=grains(seed)
  const material=new MeshStandardNodeMaterial()
  const moisture=uniform(new Vector4()),moving=uniform(0)
  const at=ivec2(uv().x.mul(nx-1).round(),uv().y.oneMinus().mul(nz-1).round())
  const data=textureLoad(field,at)
  const height=(i,j)=>textureLoad(field,at.add(ivec2(i,j)).clamp(ivec2(0),ivec2(nx-1,nz-1))).x
  const pos=y=>vec3(positionGeometry.x,y,positionGeometry.z)
  material.positionNode=Fn(builder=>{
    if(builder.needsPreviousData())positionPrevious.assign(pos(mix(data.x,textureLoad(last,at).x,moving)))
    return pos(data.x)
  })()
  const l=height(-1,0),r=height(1,0),t=height(0,-1),d=height(0,1)
  const broad=varying(vec3(l.sub(r),2*cell,t.sub(d)).normalize())
  const concave=l.add(r).add(t).add(d).sub(data.x.mul(4)).div(4*cell)
  const state=varying(vec4(data.yzw,concave))
  groundLook(material,m,snow,grain,broad,state,moisture,bedColour)
  const mesh=actorMesh(new Mesh(geometry,material),{castShadow})
  mesh.name='Loose ground'
  mesh.position.set(x0+width/2,0,z0+length/2)
  let version=ground.version
  function update(){
    const {wet,ice,snowWet,snowIce}=ground.moisture
    moisture.value.set(wet,ice,snowWet,snowIce)
    moving.value=+(ground.version!==version)
    if(!moving.value)return false
    version=ground.version
    // Keep the preceding picture, even if several simulation ticks passed.
    const prev=last.image.data
    last.image.data=field.image.data
    field.image.data=prev
    prev.set(ground.data)
    field.needsUpdate=last.needsUpdate=true
    return true
  }
  update()
  return {mesh,update,dispose(){
    mesh.removeFromParent()
    geometry.dispose();material.dispose();grain.dispose();field.dispose();last.dispose()
  }}
}

export function groundLook(material,m,snow,grain,broad,state,moisture,bedColour){
  const packed=state.x
  const p=positionWorld.xz
  const patches=texture(grain,p.mul(.16))
  const dust=texture(grain,p.mul(1.24).add(patches.xy.mul(.037)))
  const speck=texture(grain,p.div(32*Math.max(.0006,m.grain)))
  const flecks=texture(grain,p.div(32*Math.max(.002,m.grain*3.7)).add(p.yx.mul(vec2(.7,-.7))))
  const cover=smoothstep(.0001,.009,state.y.add(dust.z.sub(.5).mul(.004)).max(0)).mul(smoothstep(0,.0003,state.y))
  const white=m.snow?state.y.greaterThan(0).select(1,0):cover
  const wet=mix(moisture.x,moisture.z,white)
  const ice=mix(moisture.y,moisture.w,white)
  const coarse=Math.min(1,m.grain*72)
  const bed=smoothstep(0,.004,state.z)
  const compact=packed.sqrt().clamp()
  const variation=speck.z.sub(.5).mul(.96+coarse).add(flecks.z.sub(.5).mul(.47))
    .add(patches.z.sub(.5).mul(.24)).add(dust.z.sub(.5).mul(.17))
  const pit=state.w.max(0).mul(.87).min(.46)
  const stain=compact.mul(.14).add(pit).add(wet.mul(.49)).min(.74)
  const clear=vec3(...m.colour).mul(variation.add(1)).mul(stain.oneMinus())
    .mul(mix(1,speck.w.mul(.45).add(.61),coarse))
  const crystals=vec3(...snow.colour).mul(variation.mul(.23).add(1))
    .mul(mix(vec3(1),vec3(.44,.61,.78),compact.mul(.4).add(pit).add(wet.mul(.7)).min(.95)))
  const earth=vec3(...bedColour).mul(variation.add(1))
  material.colorNode=mix(earth,mix(clear,crystals,white),bed)
  const polish=wet.mul(.49).add(ice.mul(.31)).add(compact.mul(.12))
  material.roughnessNode=mix(m.roughness,snow.roughness,white).sub(polish)
    .add(dust.z.sub(.5).mul(.13)).clamp(.105,.98)
  const amount=mix(.92+coarse*1.25,.73,white).mul(wet.mul(.5).oneMinus()).mul(compact.mul(.57).oneMinus())
  const detail=speck.xy.sub(.5).add(flecks.xy.sub(.5).mul(.31)).add(dust.xy.sub(.5).mul(.13)).mul(amount)
  material.normalNode=cameraViewMatrix.transformDirection(broad.add(vec3(detail.x,0,detail.y)).normalize())
}
