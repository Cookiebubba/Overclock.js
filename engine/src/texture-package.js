import {mipPlan,uploadMipPages,validateRGBA8Pages} from './mip-pages.js'
import {pageQueue} from './page-queue.js'
import {digestHex} from './chunk.js'
import {read} from "../node_modules/three/examples/jsm/libs/ktx-parse.module.js"
import {CompressedTexture,DataTexture,RGBA_BPTC_Format,RGBAFormat,
  UnsignedByteType,SRGBColorSpace,NoColorSpace,LinearMipmapLinearFilter} from "../node_modules/three/build/three.webgpu.js"

export function chooseTextureTarget(available,features){
  if(available.includes('bc7')&&features?.has('texture-compression-bc'))return 'bc7'
  if(available.includes('rgba8'))return 'rgba8'
  throw Error('No compatible web texture package')
}

export function textureFromKTX(bytes,target,srgb){
  const c=read(bytes)
  const {pixelWidth:w,pixelHeight:h,levels}=c,bc=target==='bc7'
  const expected=bc?(srgb?146:145):(srgb?43:37)
  if(!['bc7','rgba8'].includes(target)||!w||!h||c.vkFormat!==expected||c.supercompressionScheme||
    c.faceCount!==1||c.pixelDepth||c.layerCount||levels.length!==Math.floor(Math.log2(Math.max(w,h)))+1||
    (bc&&(w%4||h%4)))throw Error('Incompatible 2D texture')
  const mips=levels.map(({levelData:data},i)=>{
    const width=Math.max(1,w>>i),height=Math.max(1,h>>i)
    const length=bc?Math.ceil(width/4)*Math.ceil(height/4)*16:width*height*4
    if(data.byteLength!==length)throw Error('Invalid texture mip '+i)
    return {data,width,height}
  })
  const t=bc?new CompressedTexture(mips,w,h,RGBA_BPTC_Format,UnsignedByteType):
    new DataTexture(mips[0].data,w,h,RGBAFormat,UnsignedByteType)
  t.mipmaps=mips
  t.colorSpace=srgb?SRGBColorSpace:NoColorSpace
  t.generateMipmaps=false
  t.minFilter=LinearMipmapLinearFilter
  t.needsUpdate=true
  return t
}

// Select a single family before any payload request. Chunk names are
// derived from validated digests. No source URLs in the cooked manifest.
export async function openTexturePackage(url,features,request=fetch,slots=2,budget=Infinity){
  const response=await request(url)
  if(!response.ok)throw Error('Texture manifest unavailable')
  const {version,targets,pipelines,lighting}=await response.json()
  if(version!==1||!targets)throw Error('Unsupported texture catalog')
  const target=chooseTextureTarget(Object.keys(targets),features)
  const pack=targets[target]
  if(pack.version!==1||pack.target!==target||!pack.textures)throw Error('Invalid texture family')
  const queue=pageQueue({slots,request,budget})
  const tails=new WeakMap(),fulls=new WeakMap()
  async function promote(tail,uploads,priority=1){
    const source=tails.get(tail)
    if(!source||!uploads?.copyTail)throw Error('Expected a resident tail from this package')
    const {item,allocate}=source
    const page=item.pages[1],path=new URL(target+'/chunks/'+page.packedHash+'.pak',url)
    return queue.get({url:path.href,hash:page.hash,bytes:page.bytes},priority,async data=>{
      const texture=allocate(0)
      try{
        texture.mipmaps[0].data=data
        await uploads.enqueue(texture,0,1)
        uploads.copyTail(tail,texture)
        fulls.set(texture,source)
        return texture
      }catch(error){
        texture.dispose()
        throw error
      }
    })
  }
  // Inverse of promote without a request: a fresh tail filled from the
  // full chain's levels 1…N on the GPU. Queue order protects the next draw,
  // so the caller may bind it and release the full chain immediately.
  function demote(full,uploads){
    const source=fulls.get(full)
    if(!source||!uploads?.copyHead)throw Error('Expected a promoted chain from this package')
    const tail=source.allocate(1)
    tail.wrapS=full.wrapS
    tail.wrapT=full.wrapT
    try{uploads.copyHead(full,tail)}catch(error){tail.dispose();throw error}
    tails.set(tail,source)
    return tail
  }
  async function load(key,srgb,priority=0,prepare,uploads,firstMip=0){
    const item=Object.hasOwn(pack.textures,key)&&pack.textures[key]
    if(!item||!/^[0-9a-f]{64}$/.test(item.hash))throw Error('Unknown texture '+key)
    // Prefer a standalone tail where the package allows one. A regular
    // BC7 chain from cookTextures still binds through the same uploader.
    if(firstMip!==0&&(firstMip!==1||!uploads||target!=='bc7'))
      throw Error('Unsupported mip residency')
    function finish(data){
      const texture=textureFromKTX(data,target,srgb)
      if(texture.image.width!==item.width||texture.image.height!==item.height||texture.mipmaps.length!==item.levels)
        throw Error('Incorrect chunk dimensions '+key)
      texture.userData.cooked=item.metadata
      texture.name=key
      const value=prepare?prepare(texture):texture
      return uploads&&target==='bc7'?uploads.enqueue(value):value
    }
    if(item.codec==='bc7-mips-v1'||item.codec==='rgba8-pages-v1'){
      const rgba=item.codec==='rgba8-pages-v1'
      if(target!==(rgba?'rgba8':'bc7'))throw Error('Wrong mip family')
      const layout=rgba?validateRGBA8Pages(item,srgb):mipPlan(item,srgb)
      const part=({packedHash,hash,bytes},consume)=>{
        const path=new URL(target+'/chunks/'+packedHash+'.pak',url)
        return queue.get({url:path.href,hash,bytes},priority,consume)
      }
      if(rgba||!uploads){
        // RGBA textures retain this buffer as their final pixel storage.
        // Only the page being copied occupies a queue reservation.
        if(!rgba&&item.bytes>budget)throw Error('Chain exceeds staging budget')
        if(item.pages.some(p=>p.bytes>budget))throw Error('Page exceeds staging budget')
        const bytes=new Uint8Array(item.bytes)
        let pos=0
        for(const page of item.pages)await part(page,data=>{bytes.set(data,pos);pos+=data.length})
        if(await digestHex(bytes)!==item.hash)throw Error('Incorrect KTX2 chain')
        return finish(bytes)
      }
      function allocate(firstMip){
        const {width,height}=layout[firstMip]
        if(width%4||height%4)throw Error('Unaligned BC7 base mip')
        const mips=layout.slice(firstMip).map(({width,height})=>({width,height,data:null}))
        const t=new CompressedTexture(mips,width,height,RGBA_BPTC_Format,UnsignedByteType)
        t.colorSpace=srgb?SRGBColorSpace:NoColorSpace
        t.generateMipmaps=false
        t.minFilter=LinearMipmapLinearFilter
        t.name=key
        t.userData.firstMip=firstMip
        t.userData.cooked=item.metadata
        t.needsUpdate=true
        if(prepare)prepare(t)
        return t
      }
      // A 4-pixel edge is legal on the full chain but its half-sized
      // tail cannot be the base of a standalone WebGPU BC7 allocation.
      if(firstMip&&(layout[firstMip].width%4||layout[firstMip].height%4))firstMip=0
      const t=allocate(firstMip)
      await uploadMipPages(t,item,layout,part,uploads,firstMip)
      if(firstMip)tails.set(t,{item,allocate})
      return t
    }
    if(item.codec){
      if(item.codec!=='shuffle16-deflate'||!/^[a-f0-9]{64}$/.test(item.packedHash))throw Error('Invalid packed chunk '+key)
      const path=new URL(target+'/chunks/'+item.packedHash+'.pak',url)
      return queue.get({url:path.href,hash:item.hash,bytes:item.bytes},priority,finish)
    }else{
      const r=await request(new URL(target+'/chunks/'+item.hash+'.ktx2',url))
      if(!r.ok)throw Error('Missing chunk '+key)
      const data=new Uint8Array(await r.arrayBuffer())
      if(data.length!==item.bytes||await digestHex(data)!==item.hash)throw Error('Damaged chunk '+key)
      return finish(data)
    }
  }
  function readPage({packedHash,hash,bytes}){
    if(!/^[a-f0-9]{64}$/.test(packedHash))throw Error('Invalid page name')
    return queue.get({url:new URL(packedHash+'.pak',url).href,hash,bytes})
  }
  return {target,pipelines,lighting,readPage,load,promote,demote,stats:queue.stats,trim:queue.trim,dispose:queue.dispose}
}
