import {movingObject} from './scene/motion.js'
import {opening} from './indirect.js'
import * as T from "../node_modules/three/build/three.webgpu.js"
import {Fn,vec2,vec3,vec4,uniform,texture,smoothstep,mix,Discard} from "../node_modules/three/build/three.tsl.js"

// Independent projections. A gap in the roof along the sun ray does not
// imply an unobstructed sky. Sample the crown/roof footprint around the
// receiver for diffuse light, but along the froxel segment for the key.
export const fogSpan=192
const range=512
export function visibilityFrame(direction){
  const axis=new T.Vector3(...direction).normalize()
  const upHint=Math.abs(axis.y)>.99?new T.Vector3(0,0,-1):new T.Vector3(0,1,0)
  const right=upHint.cross(axis).normalize(),up=axis.clone().cross(right)
  const r=fogSpan/2
  const camera=new T.OrthographicCamera(-r,r,r,-r,.1,range+.1)
  camera.coordinateSystem=T.WebGPUCoordinateSystem
  camera.up.copy(up)
  camera.updateProjectionMatrix()
  function aim(center){
    camera.position.copy(center).addScaledVector(axis,range*.5+.1)
    camera.lookAt(center)
    camera.updateMatrixWorld()
  }
  return {axis,right,up,camera,aim}
}

export function fogCaster(o,m){
  return !!(o.isMesh&&(o.castShadow||o.userData.terrain)&&!movingObject(o)&&
    !m.transparent&&!m.userData.engine?.glass&&!m.userData.lanternPane)
}

export function fogVisibility(own,settings){
  const center=uniform(new T.Vector3())
  const direct=uniform(0),ambient=uniform(0)
  const size=settings.preset==='ultra'?1536:1024
  // A single depth atlas keeps even the smoke + cloud variant inside
  // WebGPU's guaranteed per-stage texture limit. Coordinates use the
  // WebGPU render target's upper-left origin.
  function atlas(){
    const map=new T.DepthTexture(2*size,size)
    map.compareFunction=T.LessEqualCompare
    map.magFilter=map.minFilter=T.LinearFilter
    return own(new T.RenderTarget(2*size,size,{format:T.RedFormat,depthTexture:map}))
  }
  let front=atlas(),back
  const depthAtlas=texture(front.depthTexture)
  function projection(direction,width,x,y){
    const frame=visibilityFrame(direction)
    const {right,up,axis}=frame
    const rect=new T.Vector4(x,y,width,width)
    const vec=v=>vec3(...v.toArray())
    function project(p){
      const q=p.sub(center)
      return vec3(q.dot(vec(right)).div(fogSpan),q.dot(vec(up)).div(-fogSpan),q.dot(vec(axis)).div(-range)).add(.5)
    }
    function weight(q){
      const e=q.min(q.oneMinus())
      return smoothstep(.008,.081,e.x.min(e.y).min(e.z))
    }
    const sample=(q,u,v)=>depthAtlas.sample(q.xy.add(vec2(u/fogSpan,v/fogSpan)).clamp(1/width,1-1/width)
      .mul(vec2(width/(2*size),width/size)).add(vec2(x/(2*size),y/size))).compare(q.z)
    return {...frame,rect,project,sample,weight}
  }
  const key=projection([-.56,.6,.57],size,0,0)
  const sky=projection([0,1,0],size/2,size,0)

  // The zenith alone sees straight through a street or a gap between
  // branches. Two lower elevations estimate the solid angle of the open
  // hemisphere. Partition it with the key as the third oblique direction.
  const east=projection([.93,.6,.25],size/2,size*1.5,0)
  const south=projection([-.25,.6,-.93],size/2,size,size/2)
  const evening=projection(opening,size/2,size*1.5,size/2)
  function sunAt(p,dir,length,fallback,keyLight=key){
    const key=keyLight
    const q=key.project(p).toVar()
    const step=key.project(p.add(dir.mul(length.mul(.125)))).sub(q)
    const visibility=key.sample(q.sub(step.mul(3)),.04,-.09).add(key.sample(q.sub(step),.09,.04))
      .add(key.sample(q.add(step),-.09,-.04)).add(key.sample(q.add(step.mul(3)),-.04,.09)).mul(.25)
    return mix(fallback,visibility,key.weight(q).mul(direct))
  }

  function skyAt(p,coarse){
    const q=sky.project(p.add(vec3(0,.23,0))).toVar()
    const disk=sky.sample(q,.24,.65).add(sky.sample(q,-.65,.24))
      .add(sky.sample(q,-.24,-.65)).add(sky.sample(q,.65,-.24))
      .add(sky.sample(q,2.72,1.36)).add(sky.sample(q,-1.36,2.72))
      .add(sky.sample(q,-2.72,-1.36)).add(sky.sample(q,1.36,-2.72))
    const open=sky.sample(q,0,0).mul(2).add(disk).mul(.1)
    function horizon(light){
      const coord=light.project(p.add(vec3(0,.18,0))).toVar()
      const gap=light.sample(coord,.48,.34).add(light.sample(coord,-.48,-.34))
      return mix(open,gap.mul(.5),light.weight(coord))
    }
    const side=horizon(key).add(horizon(east)).add(horizon(south)).div(3)
    const exposure=open.mul(.32).add(side.mul(.68))
    return mix(1,exposure.mul(.947).add(.053).mul(coarse),sky.weight(q).mul(ambient))
  }

  // Use the source's vertex deformation and coverage for indirect crowns.
  // A plain replacement material would render one opaque tree at the origin.
  const depth=own(new T.NodeMaterial()),custom=new WeakMap()
  depth.side=T.DoubleSide
  depth.fragmentNode=vec4(0)
  depth.fog=false
  function material(m){
    if(!m.positionNode&&!(m.alphaTest>0))return depth
    if(!custom.has(m)){
      const d=own(new T.NodeMaterial())
      d.side=T.DoubleSide
      d.fog=false
      d.positionNode=m.positionNode??null
      d.fragmentNode=Fn(()=>{
        if(m.alphaTest>0&&(m.opacityNode||m.map)){
          const a=m.opacityNode??texture(m.map).a
          Discard(a.lessThan(m.alphaTest))
        }
        return vec4(0)
      })()
      custom.set(m,d)
    }
    return custom.get(m)
  }
  const eye=new T.Vector3()
  const nextCenter=new T.Vector3()
  const all=[key,sky,east,south,evening]
  let revision,cursor=0
  function draw(r,root,camera,s,dt=0){
    const enabled=s.fogOcclusion&&s.froxelFog&&s.volumetrics
    direct.value=+(enabled&&s.fogSunShadows)
    ambient.value=+(enabled&&s.fogSkyOcclusion)
    if(!direct.value&&!ambient.value)return
    camera.getWorldPosition(eye)
    const keyId=+s.vegetation|s.details<<1|s.instancing<<2|s.firGrove<<3|s.twilight<<4
    const offset=center.value.distanceToSquared(eye)
    const dirty=revision!==keyId
    if(!dirty&&!cursor&&offset<14**2)return
    // The five directions must agree on the origin. Fill an inactive
    // atlas one projection per moving frame, then publish the complete
    // map in a single step. Flush immediately on cuts and paused seeks.
    const stagger=s.staggerFog&&dt>0&&dt<.2&&!dirty&&offset<32**2
    if(!stagger)cursor=0
    if(!cursor)nextCenter.copy(eye).divideScalar(6).round().multiplyScalar(6)
    const target=stagger?(back??=atlas()):front
    const count=s.twilight?5:4
    const clear=r.autoClear,previous=r.getRenderTarget(),prior=r.getRenderObjectFunction()
    const face=r.getActiveCubeFace(),level=r.getActiveMipmapLevel()
    try{
      r.setRenderObjectFunction((o,scene,cam,g,m,group,lights,clip)=>{
        if(fogCaster(o,m))r.renderObject(o,scene,cam,g,material(m),group,lights,clip,'fog visibility')
      })
      const end=stagger?cursor+1:count
      for(;cursor<end;cursor++){
        const f=all[cursor]
        f.aim(nextCenter)
        r.autoClear=f===key
        target.viewport.copy(f.rect)
        r.setRenderTarget(target)
        r.render(root,f.camera)
      }
      if(cursor===count){
        cursor=0
        if(stagger){
          back=front
          front=target
          depthAtlas.value=front.depthTexture
        }
        center.value.copy(nextCenter)
        revision=keyId
      }
    }catch(error){
      revision=undefined
      cursor=0
      throw error
    }finally{
      r.autoClear=clear
      r.setRenderObjectFunction(prior)
      r.setRenderTarget(previous,face,level)
    }
  }
  function duskAt(p,dir,length,prior,twilight){
    const v=sunAt(p,dir,length,prior,evening)
    return mix(prior,v.min(prior),twilight)
  }
  return {draw,sunAt,duskAt,skyAt,direct,ambient}
}
