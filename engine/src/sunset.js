import {movingObject} from './scene/motion.js'
import * as T from "../node_modules/three/build/three.webgpu.js"
import {Fn,If,float,vec2,vec3,vec4,uniform,texture,smoothstep,mix} from "../node_modules/three/build/three.tsl.js"
import {opening} from './indirect.js'

// The low sun stays at a fixed elevation relative to the street. Fit a
// second orthographic projection to the map, including the tallest roof.
// This is independent of the view-centred cascades of the cool sky light.
export function lightFrame({min,extent}){
  const centre=new T.Vector3(...extent).multiplyScalar(.5).add(new T.Vector3(...min))
  const forward=new T.Vector3(...opening).normalize()
  const right=new T.Vector3(0,1,0).cross(forward).normalize()
  const up=forward.clone().cross(right)
  const span=axis=>Math.ceil(Math.abs(axis.x)*extent[0]+Math.abs(axis.y)*extent[1]+Math.abs(axis.z)*extent[2]+6)
  const w=span(right),h=span(up),d=span(forward)
  const camera=new T.OrthographicCamera(-w*.5,w*.5,h*.5,-h*.5,.1,d+.1)
  camera.coordinateSystem=T.WebGPUCoordinateSystem
  camera.position.copy(centre).addScaledVector(forward,d*.5+.1)
  camera.lookAt(centre)
  camera.updateMatrixWorld()
  camera.updateProjectionMatrix()
  return {right,up,forward,centre,w,h,d,camera}
}

export function sunset(bounds,own,settings){
  const {right,up,forward,centre,w,h,d,camera}=lightFrame(bounds)
  const width={low:768,medium:1280,high:2304,ultra:3328}[settings.preset]
  const height=Math.max(512,Math.min(width,Math.ceil(width*h/w/16)*16))
  const depth=new T.DepthTexture(width,height)
  depth.compareFunction=T.LessEqualCompare
  depth.magFilter=depth.minFilter=T.LinearFilter
  depth.name='Sunset visibility'
  const target=own(new T.RenderTarget(width,height,{format:T.RedFormat,depthTexture:depth}))
  const matte=own(new T.NodeMaterial()),skip=own(new T.NodeMaterial())
  skip.visible=false
  matte.side=T.DoubleSide
  matte.fragmentNode=vec4(0)
  matte.fog=false
  let source,done=false
  const available=uniform(0)
  function setup(root,distant=new Set()){
    source=new T.Scene()
    const add=o=>{
      if(distant.has(o)||movingObject(o)||o.isInstancedMesh)return
      if(o.isMesh&&(o.castShadow||o.geometry.attributes.tone)){
        const mats=[o.material].flat().map(m=>m.visible&&!m.transparent&&
          !m.userData.engine?.glass&&!m.userData.lanternPane?matte:skip)
        if(mats.includes(matte)){
          const copy=new T.Mesh(o.geometry,Array.isArray(o.material)?mats:matte)
          copy.matrixAutoUpdate=false
          copy.matrix.copy(o.matrixWorld)
          source.add(copy)
        }
      }
      for(const child of o.children)add(child)
    }
    add(root)
  }
  function draw(r,s){
    const enabled=s.sunsetShadows&&s.lightShafts&&s.twilight&&s.sun
    if(source&&enabled&&!done){
      const previous=r.getRenderTarget()
      try{
        r.setRenderTarget(target)
        r.render(source,camera)
        done=true
        source.clear()
        source=null
      }finally{r.setRenderTarget(previous)}
    }
    available.value=+(enabled&&done)
  }
  const axis=vec3(...forward.toArray())
  const point=p=>{
    const q=p.sub(vec3(...centre.toArray()))
    return vec3(q.dot(vec3(...right.toArray())).div(w),q.dot(vec3(...up.toArray())).div(-h),q.dot(axis).div(-d)).add(.5)
  }
  function edge(q){
    const a=q.min(q.oneMinus())
    return smoothstep(.004,.046,a.x.min(a.y).min(a.z))
  }
  const read=(q,dx,dy)=>texture(depth,q.xy.add(vec2(dx/width,dy/height))).compare(q.z)
  function surface(p,n,fallback){
    return Fn(()=>{
      const v=float(0).toVar()
      const coord=point(p.add(n.mul(.055)).add(axis.mul(.043))).toVar()
      const weight=edge(coord).mul(available).toVar()
      If(weight.lessThan(1),()=>{v.assign(fallback)})
      If(weight.greaterThan(0),()=>{
        const shade=read(coord,.29,1.09).add(read(coord,-1.09,.29))
          .add(read(coord,-.29,-1.09)).add(read(coord,1.09,-.29)).mul(.25)
        v.assign(mix(v,shade,weight))
      })
      return v
    })()
  }
  function scatter(p,dir,length,fallback){
    return Fn(()=>{
      const v=float(fallback).toVar()
      If(available.greaterThan(0),()=>{
        const coord=point(p).toVar()
        const step=point(p.add(dir.mul(length.mul(.125)))).sub(coord).toVar()
        const visible=read(coord.sub(step.mul(3)),.62,-.41).add(read(coord.sub(step),-.41,-.62))
          .add(read(coord.add(step),-.62,.41)).add(read(coord.add(step.mul(3)),.41,.62)).mul(.25)
        v.assign(mix(v,visible,edge(coord)))
      })
      return v
    })()
  }
  return {setup,draw,available,surface,scatter}
}
