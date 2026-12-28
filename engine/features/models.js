export {modelLoader,loadModel,fileType} from '../src/model-loader.js'
export {objOpacity} from '../src/scene/obj-opacity.js'
import {objOpacity} from '../src/scene/obj-opacity.js'
import * as T from "../node_modules/three/build/three.webgpu.js"

// Some models come with all of their faces wound against their normals. From
// the front one then sees the inside of everything, lit from behind. Turns the
// faces of such a mesh and says whether it did.
export function turnOutward(geometry,looks=256){
  const {index,attributes:{position,normal}}=geometry,n=index?.count/3
  if(!n||!normal)return false
  const [a,b,c,m,face]=Array.from({length:5},()=>new T.Vector3())
  let against=0,along=0
  for(let i=0;i<Math.min(n,looks);i++){
    const t=Math.floor(i*n/Math.min(n,looks))*3,[u,v,w]=[index.getX(t),index.getX(t+1),index.getX(t+2)]
    a.fromBufferAttribute(position,u);b.fromBufferAttribute(position,v).sub(a);c.fromBufferAttribute(position,w).sub(a)
    m.set(0,0,0);for(const k of[u,v,w])m.add(face.fromBufferAttribute(normal,k))
    const d=face.crossVectors(b,c).dot(m)
    if(d<0)against++;else if(d>0)along++
  }
  if(against<=.95*(against+along)||!against)return false
  for(let t=0;t<index.count;t+=3){const v=index.getX(t+1);index.setX(t+1,index.getX(t+2));index.setX(t+2,v)}
  index.needsUpdate=true
  return true
}

// Optional in-place preparation of loadModel's result. Enable cutouts only
// for known opaque sheets imported as blended materials. The game retains
// ownership of the model, including textures and geometry.
export async function prepareModel(g,{shadows=true,scale=1,orient=false,cutouts=false,opacityMaps=false,readLegacy}={}){
  const opacity=opacityMaps&&g.parser?await objOpacity(g,readLegacy):{disabled:true}
  const root=g.scene
  root.traverse(o=>{
    if(!o.isMesh)return
    o.castShadow=shadows;o.receiveShadow=true
    if(orient)turnOutward(o.geometry)
    if(!cutouts)return
    const ms=Array.isArray(o.material)?o.material:[o.material]
    for(const m of ms){
      // Alpha-tested foliage and fabric from OBJ arrive as blend: test instead.
      if(m.transparent&&m.map&&m.alphaTest===0&&m.opacity===1){m.transparent=false;m.alphaTest=.5}
      if(m.alphaTest>0)m.side=T.DoubleSide
    }
  })
  if(scale!==1)root.scale.setScalar(scale)
  root.updateMatrixWorld(true)
  const box=new T.Box3().setFromObject(root)
  let triangles=0,meshes=0
  root.traverse(o=>{if(o.isMesh){meshes++;triangles+=(o.geometry.index?o.geometry.index.count:o.geometry.attributes.position.count)/3*(o.count??1)}})
  return {root,box,opacity,triangles,meshes,animations:g.animations}
}

// A point in the box from fractions of its extent: f=[fx,fy,fz] in 0..1.
export function at(box,f){
  return [0,1,2].map(i=>box.min.getComponent(i)+(box.max.getComponent(i)-box.min.getComponent(i))*f[i])
}
export function pose(box,from,to,fov=60){return {position:at(box,from),target:at(box,to),fov}}

// Point lights where the model has emissive surfaces (lamps, lit windows,
// candles), merged within `merge` metres, brightest first, up to `max`.
// Returned as plain PointLights (no parent) for src/render/point-batch.js.
export function lightsFromEmissive(root,{max=256,merge=1.2,intensity=8,distance=9,names=/lamp|light|lantern|bulb|candle|sconce/i}={}){
  const found=[],box=new T.Box3(),c=new T.Vector3()
  root.traverse(o=>{
    if(!o.isMesh)return
    const ms=Array.isArray(o.material)?o.material:[o.material]
    const glow=ms.find(m=>m.emissive&&(m.emissive.r+m.emissive.g+m.emissive.b)*(m.emissiveIntensity??1)>.05||m.emissiveMap)
    const named=names.test(o.name)||ms.some(m=>names.test(m.name||''))
    if(!glow&&!named)return
    box.setFromObject(o)
    if(box.isEmpty())return
    const size=box.getSize(new T.Vector3()).length()
    const colour=glow?.emissive?.clone()??new T.Color(1,.75,.45)
    if(colour.r+colour.g+colour.b<.1)colour.setRGB(1,.75,.45)
    if(size<=8){box.getCenter(c);found.push({p:c.clone(),colour,size});return}
    // Converted scenes merge every copy of a lamp into one mesh: one light
    // per occupied 2 m cell of its vertices instead.
    const pos=o.geometry.attributes.position,cells=new Map(),v=new T.Vector3()
    const step=Math.max(1,Math.floor(pos.count/200000))
    for(let i=0;i<pos.count;i+=step){
      v.fromBufferAttribute(pos,i).applyMatrix4(o.matrixWorld)
      const k=Math.floor(v.x/2)+','+Math.floor(v.y/2)+','+Math.floor(v.z/2)
      const e=cells.get(k)??{s:new T.Vector3(),n:0}
      e.s.add(v);e.n++;cells.set(k,e)
    }
    for(const e of cells.values())found.push({p:e.s.multiplyScalar(1/e.n),colour,size:2})
  })
  const merged=[]
  for(const f of found){
    const near=merged.find(m=>m.p.distanceTo(f.p)<merge)
    if(near){near.n++;continue}
    merged.push({...f,n:1})
  }
  merged.sort((a,b)=>b.n-a.n)
  return merged.slice(0,max).map(m=>{
    const l=new T.PointLight(m.colour.clone().multiplyScalar(1/Math.max(m.colour.r,m.colour.g,m.colour.b)),intensity,distance,2)
    l.position.copy(m.p)
    return l
  })
}
// Static, embedded GLB geometry only. Use loadModel for complete models.
export {readGlb} from '../src/scene/glb.js'
