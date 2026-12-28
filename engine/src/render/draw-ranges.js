import {Frustum,Matrix4,Sphere,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {expectDraw,drawMore,inAnyPicture} from './three-adapter.js'

// Many pages, one object.
//
// Three pays for each object it draws whatever is in it: it is sorted, each of
// its nodes and bindings is asked what has changed since the last draw, its
// buffers are bound. That is 30 to 50 µs a draw on a desktop, where the draw
// itself takes one, and a landscape that streams in as pages of rock, moss and
// trees has two hundred of them in view, and again in each map of the sun.
//
// Here all pages of one material are one object. Their triangles lie in the
// same buffers (geometry-pool.js), and each view draws the parts it can see,
// nearest first, one draw call after the other with nothing in between.
//
// A part has
//   box: its bounds in the space of the object, from the least x, y, z to the most
//   first, count: its indices
//   instances, instance: how often they are drawn, and the first instance (1, 0)
//   base: what is added to each index (0)
//   sees(frustum): a closer look for when its box is in view, optional
//   hidden: true while it is not to be drawn
// Call changed() after a change to any of them.
//
// The object is drawn in the place of its nearest part in view.
const SEEN=12
const view=new Frustum(),clip=new Matrix4(),planes=new Float64Array(24)

// The planes of a frustum for points in the space of an object.
function planesIn({planes:all},{elements:e}){
  for(let i=0;i<6;i++){
    const {normal:{x,y,z},constant}=all[i]
    planes[4*i]=e[0]*x+e[1]*y+e[2]*z
    planes[4*i+1]=e[4]*x+e[5]*y+e[6]*z
    planes[4*i+2]=e[8]*x+e[9]*y+e[10]*z
    planes[4*i+3]=e[12]*x+e[13]*y+e[14]*z+constant
  }
}
const same=a=>{for(let i=0;i<24;i++)if(a[i]!==planes[i])return false;return true}

// Pages are drawn together wherever there is a WebGPU device. To compare, a
// renderer can be told to draw each of them as an object of its own.
const apart=new WeakSet()
export const drawPagesApart=renderer=>{apart.add(renderer)}
export const drawsTogether=renderer=>!!(renderer?.backend?.isWebGPUBackend&&renderer.backend.device)&&!apart.has(renderer)

export function drawRanges(){
  const parts=new Set()
  let list=[],boxes=new Float64Array(0),stale=false,edition=0
  let near=new Float64Array(0),order=[]
  function refresh(){
    if(!stale)return
    stale=false
    edition++
    list=[]
    for(const p of parts)if(!p.hidden)list.push(p)
    if(boxes.length<6*list.length){
      boxes=new Float64Array(9*list.length)
      near=new Float64Array(boxes.length/6)
    }
    for(let i=0;i<list.length;i++)boxes.set(list[i].box,6*i)
  }
  function outside(o){
    for(let p=0;p<24;p+=4){
      const a=planes[p],b=planes[p+1],c=planes[p+2]
      if(a*boxes[a>0?o+3:o]+b*boxes[b>0?o+4:o+1]+c*boxes[c>0?o+5:o+2]+planes[p+3]<0)return true
    }
    return false
  }
  function pick(v,frustum,only,every){
    v.planes.set(planes)
    v.edition=edition
    order.length=0
    const a=planes[20],b=planes[21],c=planes[22]
    for(let i=0;i<list.length;i++){
      const o=6*i,part=list[i]
      if(only&&!only(part)||!every&&(outside(o)||part.sees&&!part.sees(frustum)))continue
      // How far behind the near plane its nearest corner lies.
      near[i]=Math.max(0,a*boxes[a>0?o:o+3]+b*boxes[b>0?o+1:o+4]+c*boxes[c>0?o+2:o+5]+planes[23])
      order.push(i)
    }
    order.sort((i,j)=>near[i]-near[j]||i-j)
    v.draws.length=0
    for(const i of order){
      const {count,instances=1,first,base=0,instance=0}=list[i]
      v.draws.push(count,instances,first,base,instance)
    }
    v.n=order.length
    if(v.n){
      const o=6*order[0]
      v.centre.set(boxes[o]+boxes[o+3],boxes[o+1]+boxes[o+4],boxes[o+2]+boxes[o+5]).multiplyScalar(.5)
    }
  }
  // Makes `mesh` draw the parts. Any number of meshes can, a twin that lays
  // down depth or a picture of the same things from somewhere else.
  // only(part): which of them this mesh draws. Call changed() here too.
  // every: true if its material puts them somewhere else than their boxes say.
  // whole(on): for a view that cannot choose, several cameras at once or a
  // recorded bundle. It makes the geometry draw everything as a single range
  // (geometryPool.whole), or nothing by itself again.
  // Returns what gives the mesh back to Three.
  function drive(mesh,{only=null,every=false,whole=null}={}){
    const seen=[],during=new WeakMap(),{geometry}=mesh
    const sphere=geometry.boundingSphere??=new Sphere()
    // The eye and each map of the sun ask twice a frame, once for the list of
    // what to draw and once before the draw.
    function choose(frustum){
      refresh()
      planesIn(frustum,mesh.matrixWorld)
      let i=seen.findIndex(v=>v.edition===edition&&same(v.planes))
      if(i<0){
        i=seen.length<SEEN?-1:seen.findLastIndex(v=>!v.busy)
        const v=i<0?{planes:new Float64Array(24),centre:new Vector3(),draws:[],n:0,edition,busy:0}:seen[i]
        pick(v,frustum,only,every)
        if(i<0){seen.unshift(v);return v}
      }
      const [v]=seen.splice(i,1)
      seen.unshift(v)
      return v
    }
    function together(camera){
      if(camera.isArrayCamera)return true
      for(let p=mesh.parent;p;p=p.parent)if(p.isBundleGroup)return true
      return false
    }
    mesh.intersectsFrustum=frustum=>{
      if(!frustum.planes)return true
      const v=choose(frustum)
      if(v.n)sphere.center.copy(v.centre)
      return v.n>0
    }
    mesh.onBeforeRender=(renderer,scene,camera)=>{
      const all=together(camera)
      whole?.(all)
      if(all)return
      clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
      view.setFromProjectionMatrix(clip,camera.coordinateSystem,camera.reversedDepth)
      const v=choose(view)
      // A map of the sun can be drawn in between, with this object in it.
      v.busy++
      during.set(camera,v)
      expectDraw(renderer)
    }
    mesh.onAfterRender=(renderer,scene,camera)=>{
      const v=during.get(camera)
      if(!v)return
      during.delete(camera)
      v.busy--
      drawMore(renderer,mesh,v.draws)
    }
    inAnyPicture.add(mesh.onBeforeRender);inAnyPicture.add(mesh.onAfterRender)
    return ()=>{
      for(const k of ['intersectsFrustum','onBeforeRender','onAfterRender'])delete mesh[k]
    }
  }
  return {parts,drive,
    add(part){parts.add(part);stale=true;return part},
    remove(part){if(parts.delete(part))stale=true},
    changed(){stale=true}}
}
