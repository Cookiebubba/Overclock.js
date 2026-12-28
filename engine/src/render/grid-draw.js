import * as T from "../../node_modules/three/build/three.webgpu.js"
import {gridClusters,gridReference,compactGridWGSL} from './grid-clusters.js'

// The caller retains the source on secondary layers. Only the primary
// view consumes the output and its opaque prepass shares the geometry.
export async function clusteredGrid(renderer,mesh,meter){
  const b=renderer.backend,d=b?.device,limits=d?.limits
  const g=mesh.geometry,p=g.attributes.position,index=g.index?.array
  if(!b?.isWebGPUBackend||!b.createIndexAttribute||!b.createIndirectStorageAttribute||
    !limits||limits.maxStorageBuffersPerShaderStage<4||limits.maxComputeWorkgroupSizeX<64||
    limits.maxComputeInvocationsPerWorkgroup<64||!(index instanceof Uint32Array)||
    index.length%6||!index.length||!p||p.itemSize!==3||p.isInterleavedBufferAttribute||
    g.groups.length||g.drawRange.start||g.drawRange.count!==Infinity||
    mesh.material.positionNode||mesh.castShadow||mesh.isInstancedMesh)return null
  const max=Math.min(limits.maxStorageBufferBindingSize,limits.maxBufferSize)
  if(index.byteLength>max)return null
  const grid=gridClusters(p.array,index)
  if(grid.count>limits.maxComputeWorkgroupsPerDimension||grid.bounds.byteLength>max)return null
  const pipeline=await d.createComputePipelineAsync({
    label:'Grid cluster selection',layout:'auto',compute:{
      module:d.createShaderModule({code:compactGridWGSL}),entryPoint:'compact',
      constants:{columns:grid.columns}
    }
  })
  const src=new T.StorageBufferAttribute(index,1)
  const dst=new T.StorageBufferAttribute(index,1)
  const args=new T.IndirectStorageBufferAttribute(new Uint32Array([0,1,0,0,0]),1)
  // Register indices before Three sees any of these as shader buffers.
  b.createIndexAttribute(src);b.createIndexAttribute(dst);b.createIndirectStorageAttribute(args)
  const tiles=d.createBuffer({label:'Tile bounds',size:grid.bounds.byteLength,
    usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST})
  d.queue.writeBuffer(tiles,0,grid.bounds)
  const planes=new Float32Array(24)
  const clip=d.createBuffer({label:'View planes',size:planes.byteLength,
    usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
  const command=b.get(args).buffer
  const resources=[tiles,b.get(src).buffer,b.get(dst).buffer,command,clip]
  const group=d.createBindGroup({layout:pipeline.getBindGroupLayout(0),
    entries:resources.map((buffer,binding)=>({binding,resource:{buffer}}))})
  g.setIndex(src)
  const geometry=new T.BufferGeometry()
  for(const [name,a] of Object.entries(g.attributes))geometry.setAttribute(name,a)
  geometry.setIndex(dst)
  geometry.setIndirect(args)
  if(!g.boundingSphere)g.computeBoundingSphere()
  geometry.boundingSphere=g.boundingSphere.clone()
  const main=new T.Mesh(geometry,mesh.material)
  main.name='cluster/grid'
  main.receiveShadow=mesh.receiveShadow
  main.renderOrder=mesh.renderOrder
  main.layers.set(1)
  mesh.layers.disableAll()
  mesh.add(main)
  meter?.geometry({attributes:{tiles:{array:grid.bounds},planes:{array:planes},args}})
  const matrix=new T.Matrix4(),last=new T.Matrix4(),frustum=new T.Frustum()
  let valid=false,dispatches=0
  function update(camera){
    matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(mesh.matrixWorld)
    if(valid&&matrix.equals(last))return
    last.copy(matrix)
    valid=true
    frustum.setFromProjectionMatrix(matrix,camera.coordinateSystem,camera.reversedDepth)
    for(let i=0;i<6;i++){
      const plane=frustum.planes[i]
      plane.normal.toArray(planes,i*4)
      planes[i*4+3]=plane.constant
    }
    d.queue.writeBuffer(clip,0,planes)
    const encoder=d.createCommandEncoder()
    encoder.clearBuffer(command,0,4)
    const pass=encoder.beginComputePass()
    pass.setPipeline(pipeline)
    pass.setBindGroup(0,group)
    pass.dispatchWorkgroups(grid.count)
    pass.end()
    d.queue.submit([encoder.finish()])
    dispatches++
  }
  // Diagnostics call this outside the timed interval. The full readback
  // additionally checks that each expected quad survived exactly once.
  async function audit(full=false){
    if(!valid)throw Error('No terrain dispatch')
    const expected=full?new Set():null
    const triangles=gridReference(grid,planes,full?i=>expected.add(index.subarray(i,i+6).join(',')):null)
    const count=dispatches
    const raw=await renderer.getArrayBufferAsync(args)
    const actual=new Uint32Array(raw)[0]/3
    if(actual!==triangles)throw Error('Terrain index mismatch '+actual+' / '+triangles)
    if(full){
      const out=new Uint32Array(await renderer.getArrayBufferAsync(dst))
      for(let i=0;i<actual*3;i+=6){
        if(!expected.delete(out.subarray(i,i+6).join(',')))throw Error('Unexpected terrain cell')
      }
      if(expected.size)throw Error('Missing terrain cells')
    }
    if(count!==dispatches)throw Error('Camera changed during terrain audit')
    return {total:index.length/3,triangles,tiles:grid.count,dispatches}
  }
  geometry.addEventListener('dispose',()=>{tiles.destroy();clip.destroy()})
  return {main,update,audit}
}
