const digest=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s)
const validPage=p=>p?.codec==='shuffle16-deflate'&&digest(p.hash)&&digest(p.packedHash)&&
  Number.isSafeInteger(p.bytes)&&p.bytes>0&&p.bytes<=64*1024**2

// RGBA8 needs a single complete KTX backing store. Its transfer pages
// can end anywhere, even within a mip. Validate before allocating it.
export function validateRGBA8Pages({bytes,pages,vkFormat},srgb){
  if(!Number.isSafeInteger(bytes)||bytes<1||bytes>64*1024**2||vkFormat!==(srgb?43:37)||
    !Array.isArray(pages)||!pages.length||!pages.every(validPage)||
    pages.reduce((n,p)=>n+p.bytes,0)!==bytes)throw Error('Invalid RGBA8 pages')
}

// Tightly packed, complete, 2D BC7 KTX2 chains. The prefix includes
// the level index and every mip except level zero.
export function mipPlan(item,srgb){
  const {width:w,height:h,vkFormat,levels,pages,bytes}=item
  if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<4||h<4||w%4||h%4||
     Math.max(w,h)>16384||vkFormat!==(srgb?146:145)||levels!==1+Math.floor(Math.log2(Math.max(w,h)))||
     !Number.isSafeInteger(bytes)||!digest(item.hash)||item.codec!=='bc7-mips-v1'||
     !Array.isArray(pages)||pages.length!==2||!pages.every(validPage))
    throw Error('Invalid mip catalog')
  const [tail,detail]=pages
  if(detail.bytes!==w*h||bytes!==tail.bytes+detail.bytes)throw Error('Incorrect mip split')
  const layout=[]
  let cursor=bytes
  for(let i=0;i<levels;i++){
    const width=Math.max(1,w>>i),height=Math.max(1,h>>i)
    const length=Math.ceil(width/4)*Math.ceil(height/4)*16
    cursor-=length
    layout.push({width,height,length,offset:cursor})
  }
  if(cursor<80+24*levels||cursor%16)throw Error('Invalid level range')
  return layout
}

export function validateMipTail(data,layout,format){
  const v=new DataView(data.buffer,data.byteOffset,data.byteLength)
  const u=i=>v.getUint32(i,true)
  const magic=[171,75,84,88,32,50,48,187,13,10,26,10]
  if(data.byteLength!==layout[0].offset||!magic.every((value,i)=>value===data[i])||
     u(12)!==format||u(16)!==1||u(20)!==layout[0].width||u(24)!==layout[0].height||
     u(28)||u(32)||u(36)!==1||u(40)!==layout.length||u(44))
    throw Error('Invalid KTX2 mip header')
  for(const [i,{offset,length}] of layout.entries()){
    const base=80+24*i
    if(v.getBigUint64(base,true)!==BigInt(offset)||v.getBigUint64(base+8,true)!==BigInt(length)||
       v.getBigUint64(base+16,true)!==BigInt(length))throw Error('Incorrect KTX2 mip index')
  }
}

// Await each consumer before requesting the next page. Never hold a
// queue reservation while waiting for another one from the same queue.
export async function uploadMipPages(texture,item,layout,read,uploads,firstMip=0){
  try{
    for(const [index,page] of item.pages.entries()){
      if(index&&firstMip===1)break
      // A sampler restricted to level zero only needs the detail page.
      if(!index&&firstMip===0&&texture.mipmaps.length===1)continue
      const first=index===0?1:0,end=index===0?layout.length:1
      await read(page,async data=>{
        if(data.byteLength!==page.bytes)throw Error('Incomplete mip page')
        if(index===0)validateMipTail(data,layout,item.vkFormat)
        for(let i=first;i<end;i++){
          const {offset,length}=layout[i]
          texture.mipmaps[i-firstMip].data=i===0?data:data.subarray(offset,offset+length)
        }
        await uploads.enqueue(texture,first-firstMip,end-firstMip)
      })
    }
    return texture
  }catch(e){
    texture.dispose()
    throw e
  }
}
