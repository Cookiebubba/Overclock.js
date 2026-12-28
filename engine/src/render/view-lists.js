import * as T from "../../node_modules/three/build/three.webgpu.js"
import {vec4} from "../../node_modules/three/build/three.tsl.js"
import {markRange} from './update-range.js'
import {drawList,instanceTable,shareStaticRows,stride,lanes} from './instances.js'

// Fill the eye's existing depth attachment before the expensive physical
// shaders. Reuse the exact transform, winding and index of each opaque
// surface. Alpha-tested trees and blended spray stay on their own path.
function depthFiller(){
  const variants=new Map()
  return surface=>{
    const {material,geometry}=surface
    if(!material||material.transparent||material.alphaTest>0||!material.depthWrite)return
    const key=material.side+'/'+(material.positionNode?.uuid??'world')
    if(!variants.has(key)){
      const depth=new T.NodeMaterial()
      depth.positionNode=material.positionNode
      depth.fragmentNode=vec4(0)
      depth.side=material.side
      depth.fog=false
      depth.colorWrite=false
      variants.set(key,depth)
    }
    const prepass=new T.Mesh(geometry,variants.get(key))
    prepass.name='depth/opaque'
    prepass.layers.set(1)
    prepass.renderOrder=-100
    prepass.frustumCulled=surface.frustumCulled
    if(surface.boundingSphere)prepass.boundingSphere=surface.boundingSphere
    prepass.raycast=()=>{}
    surface.add(prepass)
  }
}

// A sector can cover both sides of a valley. Subdivide each source
// into short contiguous ranges in local cells. Keep the source mesh as
// the owner of its district, distance, fitting and reflection rules.
function partitions(source,shape,span){
  const data=source.geometry.attributes.basis0.data.array
  const bins=new Map()
  const m=new T.Matrix4(),bounds=new T.Box3()
  for(let off=0;off<data.length;off+=stride){
    const a=off+9,b=a+4,c=b+4
    const x=data[a+3],y=data[b+3],z=data[c+3]
    const key=Math.floor(x/span)+','+Math.floor(y/span)+','+Math.floor(z/span)
    let bin=bins.get(key)
    if(!bin){
      bin={source,box:new T.Box3(),rows:[],size:0}
      bins.set(key,bin)
    }
    m.set(data[a],data[b],data[c],x,data[a+1],data[b+1],data[c+1],y,
      data[a+2],data[b+2],data[c+2],z,0,0,0,1)
    bin.box.union(bounds.copy(shape.boundingBox).applyMatrix4(m))
    bin.size=Math.max(bin.size,data[off],data[off+1],data[off+2])
    bin.rows.push(off)
  }
  // The source's instanced buffer is never sent to the GPU. Sort in
  // the original allocation so it doubles as the immutable backing store.
  const packed=new Float32Array(data.length)
  let head=0
  for(const bin of bins.values()){
    const start=head
    for(const off of bin.rows){
      for(let k=0;k<stride;k++)packed[head++]=data[off+k]
    }
    bin.rows=data.subarray(start,head)
  }
  data.set(packed)
  return bins.values()
}

function families(root,classify){
  const map=new Map(),animated=[]
  for(const source of root.children){
    const shape=source.userData.shape
    const entry=shape&&classify(source)
    if(!entry){
      animated.push(source)
      continue
    }
    const id=shape.id+'/'+source.material.id
    let set=map.get(id)
    if(!set){
      const slot=entry.slot??'surface'
      set={shape,material:source.material,slot,parts:[],count:0}
      map.set(id,set)
    }
    set.count+=source.geometry.instanceCount
    set.parts.push(...partitions(source,shape,entry.span??12))
    source.parent=null
  }
  root.children=animated
  return [...map.values()]
}

// A negative mask rejects the whole cell. Each remaining bit means
// that plane cuts the cell and could reject one of its members.
const padding=1e-4
function clipMask(planes,{min,max}){
  let mask=0
  for(let i=0;i<6;i++){
    const {normal:{x,y,z},constant}=planes[i]
    if(x*(x<0?min.x:max.x)+y*(y<0?min.y:max.y)+z*(z<0?min.z:max.z)+constant < -padding)return -1
    if(x*(x<0?max.x:min.x)+y*(y<0?max.y:min.y)+z*(z<0?max.z:min.z)+constant < 0)mask|=1<<i
  }
  return mask
}

function outside(planes,mask,rows,a,{min,max}){
  // Project a plane onto the actual affine columns consumed by the
  // vertex shader. No temporary Box3, corner expansion or allocation.
  const b=a+4,c=b+4
  while(mask){
    const i=31-Math.clz32(mask)
    mask^=1<<i
    const {normal:{x,y,z},constant}=planes[i]
    const u=x*rows[a]+y*rows[a+1]+z*rows[a+2]
    const v=x*rows[b]+y*rows[b+1]+z*rows[b+2]
    const w=x*rows[c]+y*rows[c+1]+z*rows[c+2]
    const d=x*rows[a+3]+y*rows[b+3]+z*rows[c+3]+constant
    if(d+u*(u<0?min.x:max.x)+v*(v<0?min.y:max.y)+w*(w<0?min.z:max.z) < -padding)return true
  }
  return false
}

// Maximize each change in signed distance over the scene AABB. A
// point rejected by the padded plane then remains outside this view.
function coveredBy(saved,current,{min,max}){
  for(let i=0;i<6;i++){
    const a=saved.planes[i],b=current.planes[i]
    const x=b.normal.x-a.normal.x,y=b.normal.y-a.normal.y,z=b.normal.z-a.normal.z
    if(x*(x<0?min.x:max.x)+y*(y<0?min.y:max.y)+z*(z<0?min.z:max.z)+b.constant>a.constant)return false
  }
  return true
}

// Each camera owns its own streams. A nested water render must not
// overwrite instance transforms already scheduled for the street.
function lists(root,sets,layer,pass,viewer,fill,prepareLayer,meter,table,guard,clusters){
  const shadow=pass==='shadow',mirror=pass==='mirror'
  const collect=prepareLayer?.(layer,pass)
  const saved=new T.Frustum()
  const world=new T.Box3(),buckets=[]
  let lastGather=-1
  for(const {parts,shape:source,material,slot,count} of sets){
    const eligible=shadow?parts.filter(p=>p.source.castShadow):parts
    if(!eligible.length)continue
    if(guard)for(const part of eligible)world.union(part.box)
    const sections=table&&pass==='eye'&&clusters?.sections?.(source,count,material)
    for(const shape of sections||[source]){
      const packed=table?new Uint32Array(count):new Float32Array(count*stride)
      const mesh=drawList(shape,material,packed,new T.Box3(),table)
      meter?.geometry(mesh.geometry)
      mesh.visible=false
      mesh.layers.set(layer)
      mesh.frustumCulled=false
      mesh.castShadow=shadow
      mesh.receiveShadow=!shadow
      mesh.name=pass+'/'+slot+'/'+shape.id
      if(pass==='eye'){
        fill(mesh)
        if(table)clusters?.watch?.(mesh,table)
      }
      root.add(mesh)
      const dispatch=sections?clusters.attach(mesh,packed,table,outside):null
      buckets.push({parts:eligible,mesh,packed,dispatch,active:[],masks:new Uint8Array(eligible.length),
        box:shape.boundingBox,savedEye:new T.Vector3(),savedViewer:new T.Vector3(),sizeGap:0,rangeGap:0})
    }
  }
  const clip=new T.Matrix4(),previous=new T.Matrix4(),frustum=new T.Frustum()
  const eye=new T.Vector3()
  let epoch=-1
  return (view,revision)=>{
    view.layers.enable(layer)
    clip.multiplyMatrices(view.projectionMatrix,view.matrixWorldInverse)
    const changed=epoch!==revision||!clip.equals(previous)
    if(pass==='eye')clusters?.tick?.(view,clip,changed)
    if(!changed)return
    epoch=revision
    previous.copy(clip)
    frustum.setFromProjectionMatrix(clip,view.coordinateSystem,view.reversedDepth)
    collect?.(frustum,viewer.position)
    eye.setFromMatrixPosition(view.matrixWorld)
    const reuse=guard&&lastGather===revision&&coveredBy(saved,frustum,world)
    if(guard&&!reuse){
      lastGather=revision
      saved.copy(frustum)
      for(const p of saved.planes)p.constant+=guard
    }
    const planes=guard?saved.planes:frustum.planes
    const footprint=mirror ? .0031 : 0
    for(const bucket of buckets){
      const {mesh,parts,packed,active,masks,box,savedViewer,savedEye}=bucket
      // Distance to a fixed box changes at most as fast as the viewer.
      // A threshold crossing invalidates only the affected family.
      if(reuse&&savedViewer.distanceTo(viewer.position)<bucket.rangeGap&&
         savedEye.distanceTo(eye)<bucket.sizeGap)continue
      if(guard){
        savedEye.copy(eye);savedViewer.copy(viewer.position)
        bucket.rangeGap=bucket.sizeGap=Infinity
      }
      let cursor=0,dirty=false
      for(const part of parts){
        if(!part.source.visible||(!part.source.layers.isEnabled(0)&&pass!=='eye')||part.omit?.has(pass))continue
        const mask=table?clipMask(planes,part.box):frustum.intersectsBox(part.box)?0:-1
        if(mask<0)continue
        // The planting radius follows the real viewer, including in
        // secondary cameras. Limit fine leaves by their own subcell.
        const range=part.source.userData.range
        if(range){
          const delta=part.box.distanceToPoint(viewer.position)-(range+4)
          if(guard)bucket.rangeGap=Math.min(bucket.rangeGap,Math.abs(delta))
          if(delta>0)continue
        }
        // Subpixel ironwork in the half-resolution mirrors. Use the
        // largest dimension in the cell to preserve long roof lines.
        if(mirror){
          const distance=part.box.distanceToPoint(eye)
          if(guard)bucket.sizeGap=Math.min(bucket.sizeGap,Math.abs(distance-part.size/footprint))
          if(part.size<footprint*distance)continue
        }
        // Crossing and leaving an edge both invalidate the packed IDs,
        // even if the active cells themselves have not changed.
        if(active[cursor]!==part||(!reuse&&(mask||masks[cursor])))dirty=true
        masks[cursor]=mask
        active[cursor++]=part
      }
      if(cursor===active.length&&!dirty)continue
      active.length=cursor
      mesh.visible=cursor!==0
      if(!cursor){mesh.geometry.instanceCount=0;continue}
      const bounds=mesh.boundingBox.makeEmpty()
      let size=0,first=Infinity,end=0
      for(let j=0;j<cursor;j++){
        const part=active[j]
        bounds.union(part.box)
        if(table){
          const count=part.count
          for(let i=0,id=part.firstLane;i<count;i++,id+=lanes){
            if(!bucket.dispatch&&masks[j]&&outside(planes,masks[j],table.array,id*4+8,box))continue
            if(packed[size]!==id){
              first=Math.min(first,size)
              end=size+1
              packed[size]=id
            }
            size++
          }
        }else{
          packed.set(part.rows,size)
          size+=part.rows.length
          first=0;end=size
        }
      }
      bounds.getBoundingSphere(mesh.boundingSphere)
      const g=mesh.geometry,stream=table?g.attributes.instanceRow:g.attributes.basis0.data
      g.instanceCount=table?size:size/stride
      mesh.visible=g.instanceCount>0
      if(bucket.dispatch){
        if(mesh.visible)bucket.dispatch(planes,first,end)
        continue
      }
      markRange(stream,first,end)
    }
    if(pass==='eye')clusters?.flush?.()
  }
}

export function createViewLists(root,eye,{occluders=[],classify=()=>({}),prepareLayer,meter,limits,guard=0,clusters=null}={}){
  const sets=families(root,classify),views=new WeakMap()
  const table=instanceTable(sets,limits,meter)
  shareStaticRows(sets,table,meter)
  const fill=depthFiller()
  // Unbatched solids keep their original hierarchy.
  const solids=[...occluders]
  root.traverse(o=>{if(o.isMesh)solids.push(o)})
  for(const mesh of solids)fill(mesh)
  let next=2,revision=0
  const focus=root.userData.focus
  root.userData.focus=p=>{focus(p);revision++}
  // sets: every static family ({shape, material, slot, parts}); a part is
  // {source, box, firstLane, count} over `table`'s rows (instances.js
  // rowLayout). A host that draws a part some other way adds the pass's
  // name ('eye', 'shadow', 'mirror') to part.omit (a Set) and calls
  // invalidate().
  return Object.assign(collect,{sets,table,root,invalidate(){revision++}})
  function collect(view){
    const main=view===eye
    // Three clones the eye's layers into the mirrors and shadow camera.
    // Restore shared geometry and add only the current pass's kit.
    view.layers.mask=main?3:1
    if(!views.has(view)){
      if(next>=32)throw Error('View layer capacity exceeded. Reuse cameras across frames.')
      const pass=main?'eye':view.isOrthographicCamera?'shadow':'mirror'
      views.set(view,lists(root,sets,next++,pass,eye,fill,prepareLayer,meter,table,
        table&&pass!=='shadow'&&Number.isFinite(guard)&&guard>0?guard:0,clusters))
    }
    views.get(view)(view,revision)
  }
}
