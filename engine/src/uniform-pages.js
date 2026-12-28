// Three r180 issues queue.writeBuffer once per updated uniform group,
// often hundreds per pass. Suballocate small groups within aligned pages.
// Never pool storage, externally supplied buffers or raw uniform arrays.
// Offsets remain stable for the lifetime of a bind group, including when
// a material changes texture and the backend rebuilds its bindings.
const pageSize=65536, limit=256
export function uniformPages(renderer,settings,stats){
  const backend=renderer.backend,utils=backend.bindingUtils
  const device=backend.device
  if(!backend.isWebGPUBackend||!device||!utils?.createBindGroup||!utils.updateBinding||
     !backend.finishRender||!backend.finishCompute)return
  const alignment=device.limits.minUniformBufferOffsetAlignment
  if(!Number.isInteger(alignment)||alignment<4||pageSize%alignment)return

  const pages=[],slots=new WeakMap(),dirty=[]
  const create=utils.createBindGroup,update=utils.updateBinding
  const render=backend.finishRender,compute=backend.finishCompute
  const make=backend.createUniformBuffer,destroy=backend.destroyUniformBuffer
  let immediate=false
  stats.uniformPageBytes=stats.uniformWrites=stats.uniformFlushes=stats.uniformUploadBytes=0

  function assign(binding){
    let slot=slots.get(binding)
    if(slot||!settings.packedUniforms)return slot
    const state=backend.get(binding)
    if(state.buffer!==undefined)return
    const src=binding.buffer
    if(!(src instanceof Float32Array)||!src.byteLength||src.byteLength>4096)return
    const size=src.byteLength
    let page=pages.at(-1)
    if(!page||page.next+size>pageSize){
      if(pages.length===limit)return
      const buffer=device.createBuffer({label:'Draw uniforms',size:pageSize,
        usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
      page={buffer,data:new Float32Array(pageSize/4),start:pageSize,end:0,next:0}
      pages.push(page)
      stats.uniformPageBytes+=pageSize
    }
    slot={page,offset:page.next,size}
    page.next+=Math.ceil(size/alignment)*alignment
    state.buffer=page.buffer
    slots.set(binding,slot)
    return slot
  }

  // r187 creates each uniform buffer in the backend before it builds the
  // bind group, so claim the slot there; a pooled slot is never destroyed.
  if(make&&destroy){
    backend.createUniformBuffer=function(binding){
      const slot=binding.isUniformsGroup&&assign(binding)
      if(!slot)return make.call(this,binding)
      backend.get(binding).buffer=slot.page.buffer // also after a destroy
    }
    backend.destroyUniformBuffer=function(binding){
      if(slots.has(binding))backend.delete(binding)
      else destroy.call(this,binding)
    }
  }
  // Supply scoped device methods to the descriptor builder. Leave
  // the actual device and application-owned bind groups alone.
  utils.createBindGroup=function(group,layout){
    const ranges=[]
    for(let i=0;i<group.bindings.length;i++){
      const binding=group.bindings[i]
      if(!binding.isUniformsGroup)continue
      const slot=assign(binding)
      if(slot)ranges[i]=slot
    }
    if(!ranges.length)return create.call(this,group,layout)
    const local={
      createBuffer:options=>device.createBuffer(options),
      importExternalTexture:options=>device.importExternalTexture(options),
      createBindGroup(desc){
        for(const entry of desc.entries){
          const slot=ranges[entry.binding]
          if(!slot)continue
          if(slot.page.buffer!==entry.resource.buffer)throw Error('Uniform binding mismatch')
          entry.resource.offset=slot.offset
          entry.resource.size=slot.size
        }
        return device.createBindGroup(desc)
      }
    }
    return create.call({backend:{device:local,get:key=>backend.get(key)}},group,layout)
  }
  function flush(){
    for(let i=0;i<dirty.length;i++){
      const page=dirty[i]
      const bytes=page.end-page.start
      device.queue.writeBuffer(page.buffer,page.start,page.data.buffer,page.start,bytes)
      stats.uniformFlushes++
      stats.uniformUploadBytes+=bytes
      page.start=pageSize
      page.end=0
    }
    dirty.length=0
  }
  utils.updateBinding=function(binding){
    const slot=binding.isUniformsGroup&&slots.get(binding)
    if(!slot)return update.call(this,binding)
    const {page,offset,size}=slot
    const src=binding.buffer
    if(src.byteLength!==size)throw Error('Uniform layout changed in place')
    // Keep the mirror current even when the feature is switched off.
    // A later dirty interval can span this slot without touching it.
    page.data.set(src,offset>>2)
    stats.uniformWrites++
    if(!settings.packedUniforms||immediate){
      if(dirty.length)flush()
      device.queue.writeBuffer(page.buffer,offset,src)
      stats.uniformFlushes++
      stats.uniformUploadBytes+=size
      return
    }
    if(!page.end)dirty.push(page)
    page.start=Math.min(page.start,offset)
    page.end=Math.max(page.end,offset+size)
  }
  function wrap(fn){
    return function(context){
      if(dirty.length)flush()
      // Array cameras can perform more writes inside finishRender.
      const prior=immediate
      immediate=true
      try{return fn.call(this,context)}finally{immediate=prior}
    }
  }
  backend.finishRender=wrap(render)
  backend.finishCompute=wrap(compute)
  return {
    frame(){stats.uniformWrites=stats.uniformFlushes=stats.uniformUploadBytes=0},
    dispose(){
      backend.finishRender=render
      backend.finishCompute=compute
      utils.createBindGroup=create
      utils.updateBinding=update
      if(make&&destroy){backend.createUniformBuffer=make;backend.destroyUniformBuffer=destroy}
      for(const page of pages)page.buffer.destroy()
      dirty.length=pages.length=stats.uniformPageBytes=0
    }
  }
}
