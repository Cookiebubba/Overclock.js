import * as T from "../../node_modules/three/build/three.webgpu.js"
import {sectionIndices,compactShapeWGSL} from './shape-clusters.js'

// Share all vertex attributes and retain the narrowest original index.
// Three's computeBoundingBox sees every vertex even with a partial index.
export function shapeSections(shape){
  const p=shape.attributes.position,index=shape.index
  if(!index||index.count<=384||p.itemSize!==3||p.isInterleavedBufferAttribute||
     shape.groups.length||shape.drawRange.start||shape.drawRange.count!==Infinity)return [shape]
  return sectionIndices(p.array,index.array).map(ids=>{
    const g=new T.BufferGeometry(),v=new T.Vector3(),box=new T.Box3()
    for(const [name,attr] of Object.entries(shape.attributes))g.setAttribute(name,attr)
    for(const id of ids)box.expandByPoint(v.fromBufferAttribute(p,id))
    g.setIndex(new T.BufferAttribute(ids,1))
    g.boundingBox=box
    g.boundingSphere=box.getBoundingSphere(new T.Sphere())
    return g
  })
}

export async function shapeClusters(renderer,meter){
  const b=renderer.backend,d=b?.device,l=d?.limits
  if(!b?.isWebGPUBackend||!b.createStorageAttribute||!b.createIndirectStorageAttribute||
    !l||l.maxStorageBuffersPerShaderStage<4||l.maxComputeWorkgroupSizeX<64||
    l.maxComputeInvocationsPerWorkgroup<64)return null
  const pipeline=await d.createComputePipelineAsync({label:'Instance cluster selection',layout:'auto',
    compute:{module:d.createShaderModule({code:compactShapeWGSL}),entryPoint:'compact'}})
  const cache=new WeakMap(),jobs=[],pending=[]
  let dispatches=0
  function sections(shape,count,material){
    if(!shape.index||material.transparent||material.alphaTest>0||count<32||
       count*4>Math.min(l.maxStorageBufferBindingSize,l.maxBufferSize)||
       Math.ceil(count/64)>l.maxComputeWorkgroupsPerDimension)return null
    if(!cache.has(shape))cache.set(shape,shapeSections(shape))
    return cache.get(shape)
  }
  function attach(mesh,packed,table,outside){
    const g=mesh.geometry,box=mesh.userData.shape.boundingBox
    const rows=new T.StorageInstancedBufferAttribute(packed,1)
    const args=new T.IndirectStorageBufferAttribute(new Uint32Array([g.index.count,0,0,0,0]),1)
    const input=d.createBuffer({size:packed.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST})
    const data=new ArrayBuffer(144),uniform=new Float32Array(data),u32=new Uint32Array(data)
    const view=d.createBuffer({size:data.byteLength,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
    box.min.toArray(uniform,24);box.max.toArray(uniform,28)
    b.createStorageAttribute(table.node.value)
    b.createStorageAttribute(rows)
    b.createIndirectStorageAttribute(args)
    g.setAttribute('instanceRow',rows)
    g.setIndirect(args)
    const command=b.get(args).buffer
    const buffers=[view,b.get(table.node.value).buffer,input,b.get(rows).buffer,command]
    const group=d.createBindGroup({layout:pipeline.getBindGroupLayout(0),
      entries:buffers.map((buffer,binding)=>({binding,resource:{buffer}}))})
    const planes=Array.from({length:6},()=>new T.Plane())
    const job={group,command,args,rows,mesh,box,planes,packed,outside,table}
    jobs.push(job)
    meter?.geometry({attributes:{args,constants:{array:uniform}}})
    g.addEventListener('dispose',()=>{input.destroy();view.destroy()})
    return (frustum,first,end)=>{
      for(let i=0;i<6;i++){
        const plane=frustum[i]
        plane.normal.toArray(uniform,i*4)
        uniform[i*4+3]=plane.constant
        planes[i].normal.fromArray(uniform,i*4)
        planes[i].constant=uniform[i*4+3]
      }
      u32[32]=g.instanceCount
      if(end>first)d.queue.writeBuffer(input,4*first,packed,first,end-first)
      d.queue.writeBuffer(view,0,data)
      pending.push(job)
    }
  }
  function flush(){
    if(!pending.length)return
    const encoder=d.createCommandEncoder()
    for(const {command} of pending)encoder.clearBuffer(command,4,4)
    const pass=encoder.beginComputePass()
    pass.setPipeline(pipeline)
    for(const {group,mesh} of pending){
      pass.setBindGroup(0,group)
      pass.dispatchWorkgroups(Math.ceil(mesh.geometry.instanceCount/64))
    }
    pass.end()
    d.queue.submit([encoder.finish()])
    dispatches+=pending.length
    pending.length=0
  }
  // Outside the frame sample only. Check every active row ID as a set
  // since workgroups can retire in any order.
  async function audit(full=false){
    const result={sections:jobs.length,draws:0,candidates:0,accepted:0,total:0,triangles:0,dispatches}
    await Promise.all(jobs.filter(j=>j.mesh.visible).map(async job=>{
      const {args,rows,mesh,box,planes,packed,outside,table}=job
      const n=mesh.geometry.instanceCount,k=mesh.geometry.index.count
      const raw=await renderer.getArrayBufferAsync(args)
      const [indices,count,first,base,offset]=new Uint32Array(raw)
      if(indices!==k||count>n||first||base||offset)throw Error('Invalid instance command')
      const expected=new Set()
      for(let i=0;i<n;i++){
        const id=packed[i]
        if(!outside(planes,63,table.array,4*id+8,box))expected.add(id)
      }
      if(expected.size!==count)throw Error(mesh.name+' expected '+expected.size+' got '+count)
      if(full){
        const out=new Uint32Array(await renderer.getArrayBufferAsync(rows))
        for(let i=0;i<count;i++)if(!expected.delete(out[i]))throw Error('Unexpected instance '+out[i])
        if(expected.size)throw Error('Missing instance')
      }
      result.draws++
      result.candidates+=n
      result.accepted+=count
      result.total+=n*k/3
      result.triangles+=count*k/3
    }))
    if(result.dispatches!==dispatches)throw Error('Camera changed during cluster audit')
    return result
  }
  return {sections,attach,flush,audit}
}
