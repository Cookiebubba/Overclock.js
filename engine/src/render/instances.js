import * as T from "../../node_modules/three/build/three.webgpu.js"
import {staticPlacement} from './static-placement.js'
import {mergeVertices} from "../../node_modules/three/examples/jsm/utils/BufferGeometryUtils.js"
import {Fn,storage,varying,uint,attribute,mat3,normalLocal,positionLocal,transformNormal,vec3} from "../../node_modules/three/build/three.tsl.js"

// RenderObject r180 keys an InstancedMesh by uuid, even with the same
// material. Use named attributes on InstancedBufferGeometry so a builder
// state contains neither a batch-specific uniform nor a transform buffer.
// Renderer carries positionNode into shadow passes as well.
const tables=new WeakMap()
export const lanes=6
// A row of the shared table as floats, for hosts that read it themselves.
export const rowFloats=lanes*4
export const rowLayout={dims:{offset:0,size:4},tint:{offset:4,size:4},basis0:{offset:8,size:4},basis1:{offset:12,size:4},basis2:{offset:16,size:4},grade:{offset:20,size:1}}
const readLane=(table,lane)=>table.node.element(attribute('instanceRow','uint').add(uint(lane)))

// Keep fragment material fields interpolated from the same vertices as
// the ordinary attribute path. No fragment-stage storage access.
export function instanceAttribute(name){
  const slot={dims:0,tint:1,grade:5}[name]
  if(slot===undefined)throw Error('Unknown instance field '+name)
  return varying(Fn(builder=>{
    const table=tables.get(builder.geometry)
    if(!table)return attribute(name,name==='grade'?'float':'vec4')
    const lane=readLane(table,slot)
    return name==='grade'?lane.x:lane
  })())
}

export const instancePosition=staticPlacement(Fn(builder=>{
  const table=tables.get(builder.geometry)
  if(!table&&!builder.geometry.hasAttribute('basis0'))return positionLocal
  const row=i=>table?readLane(table,i+2):attribute('basis'+i,'vec4')
  const a=row(0),b=row(1),c=row(2)
  const basis=mat3(a.xyz,b.xyz,c.xyz)
  normalLocal.assign(transformNormal(normalLocal,basis))
  return basis.mul(positionLocal).add(vec3(a.w,b.w,c.w))
})())

const indexed=new WeakMap()
export const stride=21

export function instances(source,material,items,visitBounds){
  // Keep the unrolled authoring mesh for surface sockets. Index the
  // finished shape once, preserving UV, chart, bend and normal seams.
  if(!indexed.has(source))indexed.set(source,source.index?source:mergeVertices(source,1e-6))
  const shape=indexed.get(source)
  // Three affine columns, translation in their free w components.
  const packed=new Float32Array(items.length*stride)
  if(!shape.boundingBox)shape.computeBoundingBox()
  const box=new T.Box3(),part=new T.Box3()
  items.forEach(({dims,tint,grade,m},i)=>{
    const off=i*stride,e=m.elements
    packed.set(dims,off)
    packed.set(tint,off+4)
    packed[off+8]=grade
    for(let j=0;j<3;j++){
      const to=off+9+4*j
      for(let k=0;k<3;k++)packed[to+k]=e[j*4+k]
      packed[to+3]=e[12+j]
    }
    box.union(part.copy(shape.boundingBox).applyMatrix4(m))
    visitBounds?.(part,i)
  })
  return drawList(shape,material,packed,box)
}

export function instanceTable(sets,limits,meter){
  const count=sets.reduce((sum,set)=>sum+set.count,0)
  const floats=count*lanes*4
  if(!count||!(limits?.maxStorageBuffersInVertexStage??limits?.maxStorageBuffersPerShaderStage)||
     !(floats*4<=Math.min(limits.maxStorageBufferBindingSize,limits.maxBufferSize)))return null
  const array=new Float32Array(floats)
  let head=0
  for(const {parts} of sets)for(const part of parts){
    const src=part.rows
    part.firstLane=head/4
    for(let i=0;i<src.length;i+=stride){
      for(let j=0;j<8;j++)array[head+j]=src[i+j]
      for(let j=0;j<12;j++)array[head+j+8]=src[i+9+j]
      array[head+20]=src[i+8]
      head+=lanes*4
    }
  }
  if(head!==floats)throw Error('Incorrect static instance count')
  const buffer=new T.StorageBufferAttribute(array,4)
  meter?.geometry({attributes:{buffer}})
  return {array,node:storage(buffer,'vec4',buffer.count).toReadOnly()}
}

// Called only for static source groups, before any renderer has seen
// their attributes. A source's cells were packed consecutively. Preserve
// its attribute accessors, picking and per-district visibility handles.
export function shareStaticRows(sets,table,meter){
  let staging=0
  for(const {parts} of sets){
    let previous
    for(const part of parts){
      const g=part.source.geometry
      if(table){
        part.count=part.rows.length/stride
        part.rows=null
        if(g!==previous){
          const a=g.attributes,stream=a.basis0.data,offset=part.firstLane*4
          staging+=stream.array.byteLength
          stream.stride=lanes*4
          stream.array=table.array.subarray(offset,offset+stream.count*stream.stride)
          if(stream.array.length!==stream.count*stream.stride)throw Error('Incomplete static rows')
          a.basis0.offset=8;a.basis1.offset=12;a.basis2.offset=16;a.grade.offset=20
        }
      }
      if(g!==previous)meter?.geometry(g)
      previous=g
    }
  }
  meter?.instanceStaging?.(staging)
}

export function drawList(shape,material,packed,box,table=null){
  const g=new T.InstancedBufferGeometry()
  g.setIndex(shape.index)
  for(const [k,attr] of Object.entries(shape.attributes))g.setAttribute(k,attr)
  g.instanceCount=table?packed.length:packed.length/stride
  if(table){
    tables.set(g,table)
    g.setAttribute('instanceRow',new T.InstancedBufferAttribute(packed,1))
  }else{
    const stream=new T.InstancedInterleavedBuffer(packed,stride)
    for(const [name,size,offset] of [['dims',4,0],['tint',4,4],['grade',1,8],['basis0',4,9],['basis1',4,13],['basis2',4,17]]){
      g.setAttribute(name,new T.InterleavedBufferAttribute(stream,size,offset))
    }
  }
  const mesh=new T.Mesh(g,material)
  mesh.userData.shape=shape
  mesh.boundingBox=box
  mesh.boundingSphere=box.getBoundingSphere(new T.Sphere())
  // A material picker needs the transformed part under the pointer,
  // including the rotating mill axle. Only allocate a probe on a hit.
  mesh.raycast=function(ray,hits){
    const bounds=this.boundingSphere.clone().applyMatrix4(this.matrixWorld)
    if(!ray.ray.intersectsSphere(bounds))return
    const probe=new T.Mesh(shape,this.material),local=new T.Matrix4(),temp=[]
    const {basis0,instanceRow}=g.attributes
    const data=table?.array??basis0.data.array
    for(let i=0;i<g.instanceCount;i++){
      const a=table?instanceRow.array[i]*4+8:i*basis0.data.stride+basis0.offset,b=a+4,c=b+4
      local.set(data[a],data[b],data[c],data[a+3],
        data[a+1],data[b+1],data[c+1],data[b+3],
        data[a+2],data[b+2],data[c+2],data[c+3],0,0,0,1)
      probe.matrixWorld.multiplyMatrices(this.matrixWorld,local)
      probe.raycast(ray,temp)
      for(const hit of temp){hit.object=this;hit.instanceId=i;hits.push(hit)}
      temp.length=0
    }
  }
  return mesh
}
