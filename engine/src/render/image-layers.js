import {CompressedArrayTexture,CompressedTexture,DataArrayTexture,DataTexture,LinearFilter,LinearMipmapLinearFilter,NoColorSpace,RED_GREEN_RGTC2_Format,RGBA_BPTC_Format,RepeatWrapping,TextureLoader} from "../../node_modules/three/build/three.webgpu.js"
import {reserveTexture} from './three-adapter.js'
import {blockEncoder,prepareBlocks} from './block-encoder.js'

// Immutable, equal-sized surface maps. Both callers use the same
// allocation, orientation, colour transfer and filtered mip chain.
// pack: 'colour' or 'slopes' keeps them in blocks of four by four texels
// (block-encoder.js), a quarter of the bytes. Slopes are those of a normal map, to be
// read through slopeMap(). What cannot be packed stays as it is.
// flat: one ordinary map, no array of them.
function allocate(renderer,first,n,{name='',colorSpace=NoColorSpace,flipY=true,anisotropy=1,pack=null,flat=false}={}){
  const b=renderer.backend
  if(!b?.isWebGPUBackend)throw TypeError('Image layers require WebGPU')
  const {width,height}=first??{}
  const {maxTextureDimension2D,maxTextureArrayLayers}=b.device.limits
  if(![width,height].every(v=>Number.isInteger(v)&&v>0&&v<=maxTextureDimension2D)||n>maxTextureArrayLayers)
    throw RangeError('Unsupported image layers')
  if(!Number.isInteger(anisotropy)||anisotropy<1||anisotropy>16)throw RangeError('Invalid anisotropy')
  if(![null,'colour','slopes'].includes(pack))throw TypeError('Unknown packing '+pack)
  function reserve(map,label){
    map.name=label
    map.colorSpace=colorSpace
    map.wrapS=map.wrapT=RepeatWrapping
    map.minFilter=LinearMipmapLinearFilter
    map.magFilter=LinearFilter
    map.anisotropy=anisotropy
    map.generateMipmaps=!map.isCompressedTexture
    map.needsUpdate=true
    try{return {map,texture:reserveTexture(renderer,map)}}catch(error){map.dispose();throw error}
  }
  const encoder=pack&&width%4===0&&height%4===0?blockEncoder(b.device):null
  let whole,work=null
  if(encoder){
    const levels=Array.from({length:Math.floor(Math.log2(Math.max(width,height)))+1},(_,k)=>({data:null,width:Math.max(1,width>>k),height:Math.max(1,height>>k)}))
    const format=pack==='slopes'?RED_GREEN_RGTC2_Format:RGBA_BPTC_Format
    whole=reserve(flat?new CompressedTexture(levels,width,height,format):new CompressedArrayTexture(levels,width,height,n,format),name)
    // One layer at a time passes through here, with its levels.
    try{work=reserve(new DataArrayTexture(null,width,height,1),name+' before packing')}catch(error){whole.map.dispose();throw error}
  }else whole=reserve(flat?new DataTexture(null,width,height):new DataArrayTexture(null,width,height,n),name)
  const clear=()=>{work?.map.dispose();encoder?.dispose()}
  return {
    copy(source,z){
      if(source?.width!==width||source.height!==height)throw RangeError('Image layer size mismatch')
      b.device.queue.copyExternalImageToTexture({source,flipY},
        {texture:work?work.texture:whole.texture,origin:[0,0,work?0:z],premultipliedAlpha:false},[width,height,1])
      if(!work)return
      b.generateMipmaps(work.map)
      const commands=b.device.createCommandEncoder({label:'Pack '+name})
      const job=encoder.encode(commands,{source:work.texture,target:whole.texture,layer:0,to:z})
      b.device.queue.submit([commands.finish()])
      job.release()
    },
    finish(){if(work)clear();else b.generateMipmaps(whole.map);return whole.map},
    dispose(){clear();whole.map.dispose()}
  }
}

export function imageLayers(renderer,images,options){
  const {width,height}=images[0]??{}
  if(!Array.from(images).every(m=>m?.width===width&&m.height===height))
    throw RangeError('Image layer size mismatch')
  const target=allocate(renderer,images[0],images.length,options)
  try{
    for(let z=0;z<images.length;z++)target.copy(images[z],z)
    return target.finish()
  }catch(error){target.dispose();throw error}
}

async function fetchImage(url,options){
  const response=await fetch(url)
  if(!response.ok)throw Error('Image request failed with status '+response.status)
  return createImageBitmap(await response.blob(),options)
}

// One picture as an ordinary map, as TextureLoader brings it. An image element
// is decoded only where it is copied to the card, on the page's own thread and
// in the middle of the first picture: 60 to 170 ms for 2048 by 2048 texels.
// This one is decoded beside the page, copied when it is there and let go. For
// those who want its mean colour a very small copy of it stays in
// userData.small.
export async function loadImageMap(renderer,url,options={},load=fetchImage){
  if(!renderer?.backend?.isWebGPUBackend||load===fetchImage&&!globalThis.createImageBitmap){
    const map=await new TextureLoader().loadAsync(url)
    map.name=options.name??''
    map.colorSpace=options.colorSpace??NoColorSpace
    map.flipY=options.flipY??true
    map.anisotropy=options.anisotropy??1
    map.wrapS=map.wrapT=RepeatWrapping
    return map
  }
  const packing=options.pack?prepareBlocks(renderer.backend.device,options.pack==='slopes'?'bc5':'bc7'):null
  const image=await load(url,{premultiplyAlpha:'none'})
  let target
  try{
    await packing
    target=allocate(renderer,image,1,{...options,flat:true})
    target.copy(image,0)
    const map=target.finish()
    map.userData.small=small(image)
    return map
  }catch(error){target?.dispose();throw error}
  finally{image.close?.()}
}
function small(image){
  try{
    const c=new OffscreenCanvas(4,4)
    c.getContext('2d',{willReadFrequently:true}).drawImage(image,0,0,4,4)
    return c
  }catch{return null}
}

// Decode as each file arrives, copy straight to its own slice and
// release the full-resolution bitmap. Bound transfers and scratch space
// independently of array length. No partial texture escapes on failure.
export async function loadImageLayers(renderer,urls,options,load=fetchImage){
  if(!Array.isArray(urls)||!urls.length||urls.length>renderer.backend.device.limits.maxTextureArrayLayers)
    throw RangeError('Invalid image layer count')
  const parallel=options?.parallel??urls.length
  if(!Number.isSafeInteger(parallel)||parallel<1)throw RangeError('Invalid image concurrency')
  const queue=urls.entries(),packing=options?.pack?prepareBlocks(renderer.backend.device,options.pack==='slopes'?'bc5':'bc7'):null
  let target,failed=false
  async function pump(){
    try{
      while(!failed){
        const entry=queue.next()
        if(entry.done)return
        const [z,url]=entry.value
        const image=await load(url)
        try{
          if(packing)await packing
          if(failed)return
          target??=allocate(renderer,image,urls.length,options)
          target.copy(image,z)
        }finally{image?.close?.()}
      }
    }catch(error){failed=true;throw error}
  }
  try{
    const jobs=await Promise.allSettled(Array.from({length:Math.min(parallel,urls.length)},pump))
    const error=jobs.find(r=>r.status==='rejected')
    if(error)throw error.reason
    return target.finish()
  }catch(error){target?.dispose();throw error}
}
