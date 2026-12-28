import {movingObject} from './scene/motion.js'
import * as T from "../node_modules/three/build/three.webgpu.js"
import { Fn, If, Loop, storage, vec3, vec4, texture3D, positionWorld, normalWorldGeometry, faceDirection, mix } from "../node_modules/three/build/three.tsl.js"
import { volumeGrid } from './volume-grid.js'

// The silver break in the cloud deck admits a second, low-angle sky key.
// Three nearby directions soften the projected edge of a roof in the mist.
export const opening=[.951,.302,-.157]
export function aperture(bounds,grid,cells){
  const [w,h,d]=bounds.size
  const data=new Uint8Array(grid.width*grid.height)
  const rays=[-.077,0,.077].map(offset=>{
    const offsets=[]
    for(let i=1;i<=36;i++) {
      const metres=i*bounds.extent[0]/w/opening[0]
      const y=Math.round((opening[1]+offset)*metres*h/bounds.extent[1])
      const z=Math.round((opening[2]+offset)*metres*d/bounds.extent[2])
      offsets.push([i,y,z])
    }
    return offsets
  })
  for(let y=0;y<h;y++)for(let z=0;z<d;z++)for(let x=0;x<w;x++) {
    let light=255
    for(const ray of rays)for(let i=0;i<ray.length;i++){
      const p=ray[i],a=x+p[0],b=y+p[1],c=z+p[2]
      if(a>=w||b>=h||c<0||c>=d) break
      if(cells[grid.index(a,c,b)*4+3]){light-=85;break}
    }
    data[grid.index(x,z,y)]=light
  }
  return data
}

// The immutable part of each lighting voxel stores diffuse colour and an
// emission class. Rasterise the loaded placement transforms, including kit
// meshes. Subdivide large triangles so the street, walls and roofs stay solid.
export function surfaceVoxels(root,bounds,grid,bytes,include){
  const [w,h,d]=bounds.size
  const origin=new T.Vector3().fromArray(bounds.min)
  const inverse=new T.Vector3(w,h,d).divide(new T.Vector3().fromArray(bounds.extent))
  const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3()
  const region=new T.Box3(origin,origin.clone().add(new T.Vector3().fromArray(bounds.extent)))
  const box=new T.Box3()
  const linear=Uint8Array.from({length:256},(_,i)=>Math.min(255,Math.round(255*(i/160)**2.16)))
  root.traverse(o=>{
    if(!o.isMesh||movingObject(o)||o.isInstancedMesh||o.userData.noField) return
    if(include){
      if(!include(o))return
      if(!o.geometry.boundingBox)o.geometry.computeBoundingBox()
      if(!box.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld).intersectsBox(region))return
    }
    const {attributes:{position,tone},index}=o.geometry
    if(!position) return
    const diffuse=o.material.color??new T.Color(.27,.23,.2)
    const at=i=>index?index.getX(i):i
    const read=(i,v)=>v.fromBufferAttribute(position,at(i)).applyMatrix4(o.matrixWorld).sub(origin).multiply(inverse)
    for(let k=0,n=index?.count??position.count;k+2<n;k+=3){
      read(k,a);read(k+1,b);read(k+2,c)
      if(include&&(Math.max(a.x,b.x,c.x)<0||Math.min(a.x,b.x,c.x)>=w||
        Math.max(a.y,b.y,c.y)<0||Math.min(a.y,b.y,c.y)>=h||
        Math.max(a.z,b.z,c.z)<0||Math.min(a.z,b.z,c.z)>=d))continue
      const i=at(k)*4
      const category=tone?Math.floor(tone.array[i+3]/10):0
      const room=o.material.userData?.engine?.room
      const home=category===7&&tone.array[i+3]>=74
      const type=category===3?255:o.userData.lightPane?254:room?(room.lit===false?85:156):
        home?144:category===7||category===5?170:85
      const red=tone?linear[tone.array[i]]:diffuse.r*255
      const green=tone?linear[tone.array[i+1]]:diffuse.g*255
      const blue=tone?linear[tone.array[i+2]]:diffuse.b*255
      const size=Math.max(a.distanceToSquared(b),b.distanceToSquared(c),c.distanceToSquared(a))
      const steps=Math.min(include?640:192,Math.floor(Math.sqrt(size)*1.65))
      for(let u=0;u<=steps;u++) for(let v=0;v<=steps-u;v++){
        const t=steps?u/steps:1/3,s=steps?v/steps:1/3,f=1-t-s
        const x=Math.floor(a.x*f+b.x*t+c.x*s),y=Math.floor(a.y*f+b.y*t+c.y*s),z=Math.floor(a.z*f+b.z*t+c.z*s)
        if(x<0||y<0||z<0||x>=w||y>=h||z>=d) continue
        const j=grid.index(x,z,y)*4
        if(bytes[j+3]>type) continue
        bytes[j]=red;bytes[j+1]=green;bytes[j+2]=blue;bytes[j+3]=type
      }
    }
  })
}

// Inject live light on the surface of the town. Transport the first visible
// radiance along each of six axes, attenuating for distance and blocked sky.
// The resulting volume stays in world space when the eye turns away.
export function indirectLight(bounds,local,lights,controls,own,dome,renderer){
  const [w,h,d]=bounds.size
  const grid=volumeGrid(w,d,h,own)
  const bytes=new Uint8Array(4*grid.width*grid.height)
  const cells=own(new T.DataTexture(bytes,grid.width,grid.height))
  const transmittance=own(new T.DataTexture(null,grid.width,grid.height,T.RedFormat))
  transmittance.magFilter=transmittance.minFilter=T.LinearFilter
  const size=vec3(w,h,d)
  const origin=vec3(...bounds.min),extent=vec3(...bounds.extent)
  // Keep the old voxel aperture available when the sharper projection
  // is disabled. A scalar field preserves all the sampled-texture slots
  // for surface maps and the two optional shadow cubes on ultra.
  const backend=renderer?.backend
  const attribute=backend?.isWebGPUBackend?new T.StorageBufferAttribute(w*h*d,1):null
  const coarse=attribute?storage(attribute,'float',attribute.count).toReadOnly():null
  if(attribute)own({dispose(){
    if(backend.has(attribute))backend.destroyAttribute(attribute)
  }})
  const limit=vec3(w-1,h-1,d-1)
  const surfaceOpening=Fn(([p])=>{
    if(!coarse)return sample(p,transmittance).r
    const at=p.sub(origin).div(extent).mul(size).sub(.5).clamp(vec3(0),limit).toVar()
    const a=at.floor().toVar(),b=a.add(1).min(limit).toVar()
    const f=at.fract().toVar()
    const row=(y,z)=>{
      const first=y.mul(d).add(z).mul(w)
      return mix(coarse.element(first.add(a.x).toInt()),coarse.element(first.add(b.x).toInt()),f.x)
    }
    const plane=y=>mix(row(y,a.z),row(y,b.z),f.z)
    return mix(plane(a.y),plane(b.y),f.y)
  })
  const inject=grid.stage(Fn(()=>{
    const cell=grid.cell().toVar()
    const info=grid.load(cells,cell).toVar()
    const value=vec3(0).toVar()
    If(info.a.greaterThan(.2),()=>{
      const st=cell.xzy.add(.5).div(size).toVar()
      const point=st.mul(extent).add(origin).toVar()
      const sky=texture3D(local.value,st).level(0)
      const direct=lights.scatter(point,controls.spellBounce)
      const daylight=vec3(.33,.48,.68).mul(sky.g).mul(controls.sun)
      // First-bounce sunlight from the low gap is warm. Cloud extinction
      // and static rooftop visibility both modulate the injected radiance.
      const gap=grid.load(transmittance,cell).r.mul(dome.through(point))
      const returnLight=vec3(.66,.33,.17).mul(gap).mul(controls.twilight)
        .mul(controls.sun).mul(controls.volumetricClouds)
      // Distinguish the original unlit panes from imported lit rooms.
      const intensity=info.a.greaterThan(.64).select(mix(.42,.68,controls.windowInteriors),info.a.greaterThan(.59)
        .select(controls.windowInteriors.mul(.68),controls.windowInteriors.oneMinus().mul(.42)))
      const glass=info.a.greaterThan(.85).select(1.38,info.a.greaterThan(.5).select(intensity,0))
      const glow=vec3(1,.33,.075).mul(glass).mul(controls.lanterns)
      value.assign(info.rgb.mul(direct.min(4).add(daylight).add(returnLight)).mul(.52).add(glow))
    })
    return vec4(value,info.a.greaterThan(.2).toFloat())
  })())
  const gather=grid.stage(Fn(()=>{
    const cell=grid.cell().toVar()
    const radiance=vec4(0).toVar()
    for(const dir of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]){
      const walk=vec4(0).toVar()
      Loop(4,({i})=>{
        const distance=i.toFloat().add(1)
        const hit=grid.load(inject.texture,cell.add(vec3(...dir).mul(distance))).toVar()
        const falloff=distance.mul(distance).mul(.23).add(.77)
        walk.addAssign(hit.mul(walk.a.oneMinus()).div(vec4(vec3(falloff),1)))
      })
      radiance.addAssign(walk)
    }
    const near=grid.load(inject.texture,cell)
    return vec4(radiance.rgb.mul(.193).add(near.rgb.mul(.115)),radiance.a.div(6))
  })())
  function sample(world,field=gather.texture){
    const p=world.sub(origin).div(extent).mul(size).sub(.5)
    return grid.sample(field,p.xzy)
  }
  const incoming=sample(positionWorld.add(normalWorldGeometry.mul(faceDirection).mul(.67)))
  let ready=false
  return {
    setup(root){
      surfaceVoxels(root,bounds,grid,bytes)
      transmittance.image.data=aperture(bounds,grid,bytes)
      if(attribute){
        let i=0
        for(let y=0;y<h;y++)for(let z=0;z<d;z++)for(let x=0;x<w;x++)
          attribute.array[i++]=transmittance.image.data[grid.index(x,z,y)]/255
        attribute.needsUpdate=true
      }
      transmittance.needsUpdate=true
      cells.needsUpdate=true
      ready=true
    },
    draw(r){if(ready){inject.draw(r);gather.draw(r)}},
    sample,surfaceOpening:p=>surfaceOpening(p),openingAt:p=>sample(p,transmittance).r,light:mix(vec3(0),incoming.rgb,controls.dynamicGI),
    visibility:incoming.a.mul(controls.dynamicGI).mul(.4).oneMinus()
  }
}
