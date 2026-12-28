import { passTiming } from './pass-timing.js'

// Estimate allocated texel storage, including array layers, render targets
// and mip levels. This excludes implementation-specific alignment and caches.
function bytes(t,options,gpu) {
  const w=gpu?.width||options?.width||t.image?.width||1
  const h=gpu?.height||options?.height||t.image?.height||1
  const d=gpu?.depthOrArrayLayers||options?.depth||t.image?.depth||1
  const format=gpu?.format||''
  const bpp=/rgba32/.test(format)?16:/rgba16|rg32/.test(format)?8:/^r8/.test(format)?1:/^rg8|^r16|depth16/.test(format)?2:4
  let sum=0
  for (let i=0;i<(gpu?.mipLevelCount||options?.levels||1);i++) {
    sum+=Math.max(1,w>>i)*Math.max(1,h>>i)*(t.isData3DTexture?Math.max(1,d>>i):d)
  }
  return sum*bpp*(gpu?.sampleCount||1)
}
export function metrics(scale=1) {
  const data={frameMs:0,vfxGpuMs:null,gpuMs:null,gpuSample:0,drawCalls:0,triangles:0,textureMemory:0,
    adapter:null,backend:null,lights:0,bakedLight:false,renderScale:scale}
  const sizes=new WeakMap()
  const passes=passTiming()
  let pending=false,overlap=false
  function attach(renderer) {
    const b=renderer.backend, info=b.device?.adapterInfo
    overlap=!!(b.isWebGPUBackend&&/apple/i.test(info?.vendor))
    data.backend=b.isWebGPUBackend?'WebGPU':'WebGL2'
    const gl=b.gl
    const debug=gl?.getExtension('WEBGL_debug_renderer_info')
    data.adapter=info?[info.vendor,info.architecture,info.device,info.description].filter(Boolean).join(' '):
      gl?.getParameter(debug?.UNMASKED_RENDERER_WEBGL||gl.RENDERER)||'Unknown'
    if(info?.isFallbackAdapter) data.adapter='Fallback / '+data.adapter
    // r180 has a single readback buffer per pool. Query keys include the
    // pass number, which resets every frame. Don't append another frame's
    // passes while the last readback is in flight, even on cached descriptors.
    if(b.isWebGPUBackend && b.trackTimestamp && b.initTimestampQuery) {
      const init=b.initTimestampQuery
      b.initTimestampQuery=function(type,uid,descriptor) {
        if((type==='render'||type==='compute') && pending) {
          delete descriptor.timestampWrites
          return
        }
        const value=init.call(this,type,uid,descriptor)
        passes.record(descriptor,overlap)
        return value
      }
    }
    const create=b.createTexture, destroy=b.destroyTexture
    b.createTexture=function(t,options){
      const result=create.call(this,t,options)
      const size=bytes(t,options,this.get(t).texture)
      data.textureMemory+=size-(sizes.get(t)||0)
      sizes.set(t,size)
      return result
    }
    b.destroyTexture=function(t){
      data.textureMemory-=sizes.get(t)||0
      sizes.delete(t)
      return destroy.call(this,t)
    }
  }
  function frame(r,dt) {
    data.frameMs=dt*1000
    if(!r) return
    data.drawCalls=r.info.render.drawCalls
    data.triangles=r.info.render.triangles
    if (r.backend.trackTimestamp && r.backend.timestampQueryPool?.render && !pending) {
      pending=true
      const compute=r.backend.timestampQueryPool.compute?.currentQueryIndex>0
      const selected=passes.sample(r.backend.device,overlap)
      const timings=[r.resolveTimestampsAsync('render')]
      if(compute) timings.push(r.resolveTimestampsAsync('compute'))
      Promise.all([selected,...timings]).then(([part,...values])=>{
        const raw=values.reduce((sum,n)=>sum+n,0)
        data.vfxGpuMs=overlap?part?.vfx??null:part
        if(overlap){
          data.gpuPassSumMs=raw
          data.gpuIntervals=part?.pairs??0
        }
        const ms=overlap?part?.active:raw
        if(Number.isFinite(ms) && ms>0) { data.gpuMs=ms; data.gpuSample++ }
      }).catch(error=>{
        data.gpuMs=null
        data.vfxGpuMs=null
        console.warn('Render timestamp query failed',error)
      }).finally(()=>{pending=false})
    }
  }
  return {data,attach,frame,effects:passes.mark,dispose:passes.dispose}
}
