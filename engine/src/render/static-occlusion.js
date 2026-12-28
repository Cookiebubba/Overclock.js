import * as T from "../../node_modules/three/build/three.webgpu.js"
import {instancePosition} from './instances.js'
import {shapeSections} from './shape-draw.js'
import {blockerWGSL,reduceWGSL,rejectWGSL} from './occlusion-kernel.js'

// Good-219 paired measurements. Explicit modes are available for
// diagnostics without advertising automatic support on other adapters.
export function occlusionAdmission(profile,mode){
  if(mode==='hiz')return {minimum:0}
  if(mode==='dense')return {minimum:1200000}
  if(mode||profile?.tier!=='dedicated'||profile.isFallbackAdapter||
    profile.vendor!=='nvidia'||profile.architecture!=='turing')return null
  return {minimum:1200000}
}

// A change restores the original rows before the scalar collector edits
// any dirty ranges. Never use a result for another projection or extent.
export function fixedView(delay=3){
  let stable=0,active=false,w=0,h=0
  return (changed,width,height)=>{
    if(changed||w!==width||h!==height){
      stable=0;w=width;h=height
      if(active){active=false;return 'restore'}
    }else if(!active&&++stable>=delay){
      active=true
      return 'select'
    }
    return 'hold'
  }
}

// Independent audit. Allow one pixel of projection roundoff inside the
// two pixel guard. A missing row must have a closer blocker everywhere.
export function covered(box,world,clip,tiles,w,h,point=new T.Vector4()){
  let x0=w,y0=h,x1=0,y1=0,z=1
  for(let i=0;i<8;i++){
    const {min,max}=box
    point.set(i&1?max.x:min.x,i&2?max.y:min.y,i&4?max.z:min.z,1)
      .applyMatrix4(world).applyMatrix4(clip)
    if(point.w<=0||point.z<=0)return false
    const x=(1+point.x/point.w)*w*.5,y=(1-point.y/point.w)*h*.5
    x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y)
    z=Math.min(z,point.z/point.w)
  }
  if(x0>=w||x1<=0||y0>=h||y1<=0)return false
  const columns=Math.ceil(w/8)
  for(let y=Math.floor(Math.max(0,y0-1)/8);y<=Math.floor(Math.min(h-1,y1+1)/8);y++)
    for(let x=Math.floor(Math.max(0,x0-1)/8);x<=Math.floor(Math.min(w-1,x1+1)/8);x++)
      if(!(tiles[y*columns+x]<z-.000001))return false
  return true
}

export async function staticOcclusion(renderer,blocker,meter,{minimum=0}={}){
  const b=renderer.backend,d=b?.device,l=d?.limits
  if(!b?.isWebGPUBackend||!b.createStorageAttribute||!b.createIndirectStorageAttribute||
    !l||l.maxStorageBuffersPerShaderStage<5||l.maxComputeWorkgroupSizeX<64||
    l.maxComputeWorkgroupSizeY<8||l.maxComputeInvocationsPerWorkgroup<64)return null
  const module=code=>d.createShaderModule({code})
  const compute=(module,entryPoint)=>d.createComputePipelineAsync({layout:'auto',
    label:'Kit visibility '+entryPoint,compute:{module,entryPoint}})
  const selection=module(rejectWGSL)
  const [depth,reduce,...kernels]=await Promise.all([
    d.createRenderPipelineAsync({layout:'auto',label:'Opaque box depth',vertex:{
      module:module(blockerWGSL),entryPoint:'main',buffers:[
        {arrayStride:12,attributes:[{format:'float32x3',offset:0,shaderLocation:0}]},
        {arrayStride:4,stepMode:'instance',attributes:[{format:'uint32',offset:0,shaderLocation:1}]}
      ]},primitive:{cullMode:'back'},depthStencil:{format:'depth32float',depthCompare:'less',depthWriteEnabled:true}}),
    compute(module(reduceWGSL),'reduce'),
    ...['classify','prefix','scatter'].map(name=>compute(selection,name))
  ])
  const U=GPUBufferUsage
  const buf=(size,usage)=>d.createBuffer({size,usage})
  const bind=(pipeline,buffers,ids)=>d.createBindGroup({layout:pipeline.getBindGroupLayout(0),
    entries:ids.map(binding=>({binding,resource:{buffer:buffers[binding]}}))})
  const indices=[[0,1,2,3,4,5],[3,5,7],[3,4,5,6]]
  const jobs=[],state=fixedView(),size=new T.Vector2(),matrix=new T.Matrix4()
  const camera=buf(80,U.UNIFORM|U.COPY_DST),cameraData=new ArrayBuffer(80)
  meter?.geometry({attributes:{camera:{array:new Uint8Array(cameraData)}}})
  let width=0,height=0,work=0,tiles,active=[],generation=0,enabled=false
  function watch(mesh,table){
    const g=mesh.geometry,m=mesh.material,source=g.attributes.instanceRow,shape=mesh.userData.shape
    if(!source||!g.index||m.positionNode!==instancePosition||m.vertexNode||m.displacementMap||
      g.drawRange.start||g.drawRange.count!==Infinity||!m.depthWrite||m.transparent||m.alphaTest>0||
      source.count<32||Math.ceil(source.count/64)>l.maxComputeWorkgroupsPerDimension||
      source.array.byteLength>Math.min(l.maxBufferSize,l.maxStorageBufferBindingSize))return
    const bounds=shapeSections(shape).map(section=>section.boundingBox)
    if(!bounds.length||bounds.length>16||bounds.some(box=>!box||box.isEmpty()))return
    const data=new ArrayBuffer(16+16*32),floats=new Float32Array(data),meta=new Uint32Array(data)
    meta[1]=bounds.length
    bounds.forEach((box,i)=>{
      box.min.toArray(floats,4+i*8)
      box.max.toArray(floats,8+i*8)
    })
    // Keep a CPU candidate stream for picking. The compacted GPU stream
    // has the same vertex format as the ordinary affine row list.
    // Let Three perform the first upload after the collector has filled
    // its IDs. Preallocating manually here would freeze initial zeroes.
    const row=new T.StorageInstancedBufferAttribute(source.array,1)
    g.setAttribute('instanceRow',row)
    const args=new T.IndirectStorageBufferAttribute(new Uint32Array([g.index.count,0,0,0,0]),1)
    b.createIndirectStorageAttribute(args)
    meter?.geometry({attributes:{args,meta}})
    const saved=buf(row.array.byteLength,U.STORAGE|U.COPY_DST|U.COPY_SRC)
    const words=buf(8*Math.ceil(row.count/32),U.STORAGE|U.COPY_DST)
    const params=buf(data.byteLength,U.UNIFORM|U.COPY_DST)
    const job={mesh,g,row,table,params,data,meta,saved,words,args,bounds,
      solid:m.side===T.FrontSide&&blocker(mesh),get stream(){return b.get(row).buffer}}
    jobs.push(job)
    g.addEventListener('dispose',()=>{
      saved.destroy();words.destroy();params.destroy()
      b.get(args).buffer?.destroy()
    })
  }
  function resize(w,h){
    if(width===w&&height===h)return
    tiles?.destroy()
    width=w;height=h
    tiles=buf(Math.ceil(w/8)*Math.ceil(h/8)*4,U.STORAGE|U.COPY_SRC)
    for(const job of jobs)job.groups=null
  }
  function restore(){
    if(!active.length)return
    const enc=d.createCommandEncoder()
    for(const {g,saved,stream,n} of active){
      enc.copyBufferToBuffer(saved,0,stream,0,n*4)
      g.setIndirect(null)
    }
    d.queue.submit([enc.finish()])
    active=[]
    generation++
  }
  function select(clip,w,h){
    const batch=jobs.filter(j=>j.mesh.visible&&j.g.instanceCount>0&&j.stream)
    work=0
    for(const {g} of batch)work+=g.index.count/3*g.instanceCount
    if(work<minimum||!batch.some(j=>j.solid)||!w||!h)return
    resize(w,h)
    const target=d.createTexture({label:'Transient blocker depth',size:[w,h],format:'depth32float',
      usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING})
    const view=target.createView()
    const reduction=d.createBindGroup({layout:reduce.getBindGroupLayout(0),entries:[
      {binding:0,resource:view},{binding:1,resource:{buffer:tiles}}]})
    matrix.copy(clip)
    matrix.toArray(new Float32Array(cameraData))
    new Uint32Array(cameraData).set([w,h,Math.ceil(w/8)],16)
    d.queue.writeBuffer(camera,0,cameraData)
    const enc=d.createCommandEncoder()
    for(const job of batch){
      const {g,table,stream,params,saved,words,args,meta}=job
      const n=job.n=g.instanceCount
      meta[0]=n;meta[2]=Math.ceil(n/32)
      d.queue.writeBuffer(params,0,job.data)
      enc.copyBufferToBuffer(stream,0,saved,0,n*4)
      enc.clearBuffer(words)
      if(!job.groups){
        const resources=[camera,b.get(table.node.value).buffer,tiles,params,saved,words,stream,b.get(args).buffer]
        job.groups=kernels.map((kernel,i)=>bind(kernel,resources,indices[i]))
        if(job.solid)job.block=bind(depth,resources,[0,1])
      }
    }
    const raster=enc.beginRenderPass({label:'Static kit occluders',colorAttachments:[],
      depthStencilAttachment:{view,depthClearValue:1,depthLoadOp:'clear',depthStoreOp:'store'}})
    raster.setPipeline(depth)
    for(const {solid,g,n,block,stream} of batch){
      if(!solid)continue
      const p=b.get(g.attributes.position).buffer,i=b.get(g.index).buffer
      if(!p||!i)continue
      raster.setBindGroup(0,block)
      raster.setVertexBuffer(0,p);raster.setVertexBuffer(1,stream)
      raster.setIndexBuffer(i,g.index.array instanceof Uint32Array?'uint32':'uint16')
      raster.drawIndexed(g.index.count,n)
    }
    raster.end()
    const down=enc.beginComputePass()
    down.setPipeline(reduce);down.setBindGroup(0,reduction)
    down.dispatchWorkgroups(Math.ceil(w/8),Math.ceil(h/8));down.end()
    for(const [i,kernel] of kernels.entries()){
      const pass=enc.beginComputePass()
      pass.setPipeline(kernel)
      for(const {groups,n} of batch){
        pass.setBindGroup(0,groups[i])
        pass.dispatchWorkgroups(i===1?1:Math.ceil(n/64))
      }
      pass.end()
    }
    d.queue.submit([enc.finish()])
    // No later pass reads this attachment. The submitted reduction
    // retains its own reference until GPU completion.
    target.destroy()
    for(const {g,args} of batch)g.setIndirect(args)
    active=batch
    generation++
  }
  function tick(view,clip,changed){
    if(!enabled)return
    const {x:w,y:h}=renderer.getDrawingBufferSize(size)
    const action=state(changed||view.reversedDepth||view.coordinateSystem!==T.WebGPUCoordinateSystem,w,h)
    if(action==='restore')restore()
    if(action==='select')select(clip,w,h)
  }
  async function audit(full=false){
    const result={generation,minimum,work,transientBytes:active.length?width*height*4:0,draws:active.length,sections:0,total:0,triangles:0,candidates:0,accepted:0}
    if(!active.length)return result
    result.extent=[width,height]
    let map
    if(full){
      const raw=buf(tiles.size,U.MAP_READ|U.COPY_DST),enc=d.createCommandEncoder()
      enc.copyBufferToBuffer(tiles,0,raw,0,tiles.size)
      d.queue.submit([enc.finish()])
      await raw.mapAsync(GPUMapMode.READ)
      map=new Float32Array(raw.getMappedRange().slice(0))
      raw.unmap();raw.destroy()
    }
    if(generation!==result.generation)throw Error('Camera moved during audit')
    await Promise.all(active.map(async job=>{
      const {args,row,n,g,table,bounds,mesh}=job
      const [count,keep,first,base,offset]=new Uint32Array(await renderer.getArrayBufferAsync(args))
      if(count!==g.index.count||first||base||offset||keep>n)throw Error('Invalid kit command')
      result.sections+=bounds.length
      result.total+=n*count/3;result.triangles+=keep*count/3
      result.candidates+=n;result.accepted+=keep
      if(!full)return
      const ids=new Uint32Array(await renderer.getArrayBufferAsync(row)),a=table.array
      const world=new T.Matrix4(),p=new T.Vector4()
      let j=0
      for(let i=0;i<n;i++){
        const id=row.array[i]
        if(j<keep&&ids[j]===id){j++;continue}
        const k=id*4+8
        world.set(a[k],a[k+4],a[k+8],a[k+3],a[k+1],a[k+5],a[k+9],a[k+7],
          a[k+2],a[k+6],a[k+10],a[k+11],0,0,0,1)
        for(const box of bounds)if(!covered(box,world,matrix,map,width,height,p))
          throw Error('Unproven rejection '+mesh.name+' row '+id+' at '+i+' of '+n)
      }
      if(j!==keep)throw Error('Kit order mismatch')
    }))
    if(generation!==result.generation)throw Error('Camera moved during audit')
    return result
  }
  return {watch,tick,audit,enable(){enabled=true},dispose(){
    enabled=false;restore();tiles?.destroy();camera.destroy()
  }}
}
