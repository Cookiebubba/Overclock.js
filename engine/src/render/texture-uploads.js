import {RGBA_BPTC_Format} from "../../node_modules/three/build/three.webgpu.js"

// For immutable BC7 maps only. Consumers await enqueue() before sampling.
// A new device must reload its own pages from the package.
export function textureUploads(renderer,budget,schedule=requestAnimationFrame){
  if(!Number.isSafeInteger(budget)||budget<16)throw RangeError('Invalid texture upload budget')
  const jobs=[]
  let queued=false,bytes=0,peak=0,frames=0,peakPending=0,pendingBytes=0,peakStaging=0
  const {backend}=renderer
  function request(){
    if(!queued&&jobs.length){queued=true;schedule(drain)}
  }
  function drain(){
    queued=false
    let spent=0
    while(jobs.length){
      const job=jobs[0],{texture,dest}=job
      const mip=texture.mipmaps[job.level]
      const stride=Math.ceil(mip.width/4)*16,h=Math.ceil(mip.height/4)
      const rows=Math.min(h-job.row,Math.floor((budget-spent)/stride))
      if(rows===0)break
      try{
        // Physical block extent for the final 2x2 and 1x1 levels.
        const src=mip.data.subarray(job.row*stride,(job.row+rows)*stride)
        backend.device.queue.writeTexture({texture:dest,mipLevel:job.level,origin:[0,job.row*4,0]},
          src,{bytesPerRow:stride,rowsPerImage:rows},[stride/4,rows*4,1])
        spent+=src.byteLength
        job.row+=rows
        if(job.row===h){
          job.row=0
          job.level--
        }
        if(job.level<job.first){
          for(let i=job.first;i<job.end;i++)texture.mipmaps[i].data=null
          pendingBytes-=job.staged
          jobs.shift()
          job.resolve(texture)
        }
      }catch(error){
        jobs.shift()
        pendingBytes-=job.staged
        if(job.first===0&&job.end===texture.mipmaps.length)texture.dispose()
        job.reject(error)
      }
    }
    bytes+=spent
    peak=Math.max(peak,spent)
    frames++
    request()
  }
  async function enqueue(texture,first=0,end=texture.mipmaps?.length){
    if(!texture.isCompressedTexture||texture.format!==RGBA_BPTC_Format||!texture.mipmaps.length)
      throw Error('Expected an immutable BC7 texture')
    if(!Number.isInteger(first)||!Number.isInteger(end)||first<0||end>texture.mipmaps.length||first>=end)
      throw RangeError('Invalid upload range')
    const stores=new Set()
    for(let i=first;i<end;i++){
      const {width,height,data}=texture.mipmaps[i]
      const stride=Math.ceil(width/4)*16
      if(!data||!width||!height||data.byteLength!==stride*Math.ceil(height/4)||stride>budget)
        throw RangeError('Invalid BC7 mip or slice budget')
      stores.add(data.buffer)
    }
    let staged=0
    for(const store of stores)staged+=store.byteLength
    texture.source.dataReady=false
    renderer.initTexture(texture)
    const dest=backend.get(texture).texture
    if(!dest||dest.mipLevelCount!==texture.mipmaps.length)throw Error('Texture allocation mismatch')
    return new Promise((resolve,reject)=>{
      jobs.push({texture,dest,first,end,level:end-1,row:0,staged,resolve,reject})
      pendingBytes+=staged
      peakStaging=Math.max(peakStaging,pendingBytes)
      peakPending=Math.max(peakPending,jobs.length)
      request()
    })
  }
  // Queue the on-device tail after the detail write. Callers publish the
  // new object only once both operations have been submitted in order.
  let copyBytes=0
  function copyTail(tail,full){
    const src=backend.get(tail).texture,dst=backend.get(full).texture
    if(!src||!dst||src.width*2!==dst.width||src.height*2!==dst.height||
       src.format!==dst.format||src.mipLevelCount+1!==dst.mipLevelCount||
       !src.format.startsWith('bc7-'))throw Error('Incompatible tail copy')
    const encoder=backend.device.createCommandEncoder()
    let total=0
    for(let mipLevel=0;mipLevel<src.mipLevelCount;mipLevel++){
      const w=Math.ceil(Math.max(1,src.width>>mipLevel)/4)*4
      const h=Math.ceil(Math.max(1,src.height>>mipLevel)/4)*4
      encoder.copyTextureToTexture({texture:src,mipLevel},{texture:dst,mipLevel:mipLevel+1},[w,h,1])
      total+=w*h
    }
    backend.device.queue.submit([encoder.finish()])
    copyBytes+=total
  }
  // Demotion: allocate the half-size tail and copy levels 1…N of the full
  // chain into it on the GPU. No host bytes, no fetch.
  function copyHead(full,tail){
    tail.source.dataReady=false
    renderer.initTexture(tail)
    const src=backend.get(full).texture,dst=backend.get(tail).texture
    if(!src||!dst||dst.width*2!==src.width||dst.height*2!==src.height||
       src.format!==dst.format||dst.mipLevelCount+1!==src.mipLevelCount||
       !src.format.startsWith('bc7-'))throw Error('Incompatible head copy')
    const encoder=backend.device.createCommandEncoder()
    let total=0
    for(let mipLevel=0;mipLevel<dst.mipLevelCount;mipLevel++){
      const w=Math.ceil(Math.max(1,dst.width>>mipLevel)/4)*4
      const h=Math.ceil(Math.max(1,dst.height>>mipLevel)/4)*4
      encoder.copyTextureToTexture({texture:src,mipLevel:mipLevel+1},{texture:dst,mipLevel},[w,h,1])
      total+=w*h
    }
    backend.device.queue.submit([encoder.finish()])
    copyBytes+=total
    return tail
  }
  function stats(){
    return {copyBytes,pending:jobs.length,peakPending,pendingBytes,peakStaging,frames,budget,bytes,peak}
  }
  return {stats,enqueue,copyTail,copyHead}
}
