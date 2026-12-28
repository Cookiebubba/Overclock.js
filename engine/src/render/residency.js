// Physical VRAM and driver heaps aren't exposed to WebGPU. Measure
// descriptor footprints and submitted payloads on the selected device.
function formatBlock(format){
  if(/^bc[14]-|^etc2-rgb8|^eac-r11/.test(format))return [4,4,8]
  if(/^bc[23567]-|^bc6h-|^etc2-rgba8|^eac-rg11/.test(format))return [4,4,16]
  const astc=/^astc-(\d+)x(\d+)-/.exec(format)
  if(astc)return [+astc[1],+astc[2],16]
  if(/^(depth24plus|depth32float$|bgra8|rgb10a2|rg11b10|rgb9e5)/.test(format))return [1,1,4]
  if(format==='depth32float-stencil8')return [1,1,8]
  if(format==='depth16unorm')return [1,1,2]
  if(format==='stencil8')return [1,1,1]
  const channels=/^(rgba|rg|r)(8|16|32)/.exec(format)
  if(channels)return [1,1,channels[1].length*Number(channels[2])/8]
  return null
}

export function textureBytes({format,size,dimension='2d',sampleCount=1,mipLevelCount=1}){
  const block=formatBlock(format)
  if(!block)return null
  const [bw,bh,bytes]=block
  let w=size.width??size[0],h=size.height??size[1]??1,d=size.depthOrArrayLayers??size[2]??1
  let sum=0
  for(let i=0;i<mipLevelCount;i++){
    sum+=Math.ceil(w/bw)*Math.ceil(h/bh)*d*bytes*sampleCount
    w=Math.max(1,w>>1);h=Math.max(1,h>>1)
    if(dimension==='3d')d=Math.max(1,d>>1)
  }
  return sum
}

export function bufferWriteBytes(data,offset=0,size){
  const stride=data.BYTES_PER_ELEMENT??1
  return size===undefined?data.byteLength-offset*stride:size*stride
}

const installed=new WeakSet()
function period(){
  return {frames:0,queueBytes:0,mappedBytes:0,textureBytes:0,bufferBytes:0,
    peakBytes:0,peakCalls:0,peakPending:0,calls:0}
}

// Opt in before loading assets. Never keep an allocation alive for
// accounting. Resource wrappers hold the ledger, not the reverse.
export function residencyMeter(device,source=()=>({pending:0,bytes:0})){
  if(installed.has(device))throw Error('Device already measured')
  const restore=[],seen=new WeakSet()
  const live={buffers:0,textures:0,geometry:0,unknown:0}
  let enabled=true,frame=period(),window=period(),last=period()
  const release=ref=>{
    if(ref.active){
      live[ref.kind]-=ref.size
      ref.active=false
    }
  }
  const finalizer=new FinalizationRegistry(release)
  function track(object,kind,size,destroyable=true){
    const ref={kind,size,active:true}
    live[kind]+=size
    finalizer.register(object,ref,ref)
    if(destroyable){
      const original=object.destroy
      object.destroy=function(){
        const result=original.call(this)
        if(this===object){
          finalizer.unregister(ref)
          release(ref)
        }
        return result
      }
    }
  }
  function intercept(object,key,callback){
    const own=Object.getOwnPropertyDescriptor(object,key),original=object[key]
    if(!original)return
    const wrapped=function(...args){
      const result=original.apply(this,args)
      if(enabled&&this===object)callback(result,...args)
      return result
    }
    object[key]=wrapped
    restore.push(()=>{
      if(object[key]!==wrapped)return
      if(own)Object.defineProperty(object,key,own)
      else delete object[key]
    })
  }
  function dispose(){
    if(!enabled)return
    enabled=false
    for(const reset of restore)reset()
    installed.delete(device)
  }
  function imageWrite(format,size){
    frame.textureBytes+=textureBytes({format,size})??0
    frame.calls++
  }
  try{
    installed.add(device)
    intercept(device,'createBuffer',(buffer,desc)=>{
      track(buffer,'buffers',desc.size)
      if(desc.mappedAtCreation)frame.mappedBytes+=desc.size
    })
    intercept(device,'createTexture',(texture,desc)=>{
      const size=textureBytes(desc)
      if(size===null)track(texture,'unknown',1)
      else track(texture,'textures',size)
    })
    intercept(device.queue,'writeBuffer',(_,buffer,dest,data,offset,size)=>{
      frame.bufferBytes+=bufferWriteBytes(data,offset,size)
      frame.calls++
    })
    intercept(device.queue,'writeTexture',(_,dest,data,layout,size)=>imageWrite(dest.texture.format,size))
    intercept(device.queue,'copyExternalImageToTexture',(_,src,dest,size)=>imageWrite(dest.texture.format,size))
  }catch(error){dispose();throw error}
  function geometry(g){
    for(const attr of [g.index,...Object.values(g.attributes)]){
      const store=attr?.array?.buffer
      if(!store||seen.has(store))continue
      seen.add(store)
      track(store,'geometry',store.byteLength,false)
    }
  }
  // Assembly scratch is reported separately from retained CPU resources.
  let instanceStagingBytes=0
  function instanceStaging(bytes){instanceStagingBytes+=bytes}
  function endFrame(){
    frame.queueBytes=frame.bufferBytes+frame.textureBytes
    window.frames++
    window.peakBytes=Math.max(window.peakBytes,frame.queueBytes+frame.mappedBytes)
    window.peakCalls=Math.max(window.peakCalls,frame.calls)
    window.peakPending=Math.max(window.peakPending,source().pending)
    for(const key of ['bufferBytes','textureBytes','queueBytes','mappedBytes','calls'])window[key]+=frame[key]
    last=frame
    frame=period()
  }
  function snapshot(reset=false){
    const assets=source()
    const out={...live,instanceStagingBytes,gpuBytes:live.buffers+live.textures,ramBytes:live.geometry+assets.bytes,
      assetBytes:assets.bytes,pending:assets.pending,pendingHigh:assets.peak??assets.pending,
      ...window,lastBytes:last.queueBytes+last.mappedBytes,
      meanBytes:(window.queueBytes+window.mappedBytes)/Math.max(1,window.frames)}
    if(reset)window=period()
    return out
  }
  return {geometry,instanceStaging,endFrame,snapshot,dispose}
}
