import {walls} from './atelier.js'

// One bitmap per source, even when the first preview and full-size array
// are requested together. The map owns and terminates this worker.
const images=new Map()
async function pack({path,size,mask}){
  const ctx=new OffscreenCanvas(size,size).getContext('2d',{willReadFrequently:true})
  ctx.imageSmoothingQuality='high'
  ctx.setTransform(1,0,0,-1,0,size)
  const stride=4*size*size
  const albedo=new Uint8Array(stride*(mask?16:15)),surface=new Uint8Array(stride*14)
  const decode=async name=>{
    const url=path+name+'.webp'
    if(!images.has(url))images.set(url,fetch(url).then(r=>{
      if(!r.ok)throw Error('Atlas source '+r.status+' '+name)
      return r.blob()
    }))
    const bmp=await createImageBitmap(await images.get(url))
    ctx.drawImage(bmp,0,0,size,size)
    bmp.close()
    return ctx.getImageData(0,0,size,size).data
  }
  // Limit peak decoded image storage. Each batch can finish in any order.
  for(let j=0;j<14;j+=4)await Promise.all(Array.from({length:Math.min(4,14-j)},async(_,i)=>{
    const layer=j+i
    const [color,normal,rough,ao]=await Promise.all([decode(layer+'c'),decode(layer+'n'),
      decode(layer+'r'),[1,6,7].includes(layer)?null:decode(layer+'a')])
    for(let k=3;k<stride;k+=4){normal[k]=rough[k-3];color[k]=ao?ao[k-3]:255}
    albedo.set(color,layer*stride)
    surface.set(normal,layer*stride)
  }))
  albedo.set(walls(size),14*stride)
  if(mask){
    if(mask.width===size)albedo.set(mask.data,15*stride)
    else{
      const dest=new Uint32Array(albedo.buffer,15*stride)
      const src=new Uint32Array(mask.data.buffer,mask.data.byteOffset,mask.width**2)
      const scale=mask.width/size
      for(let y=0;y<size;y++)for(let x=0;x<size;x++)
        dest[x+y*size]=src[Math.floor((x+.5)*scale)+mask.width*Math.floor((y+.5)*scale)]
    }
  }
  return [albedo,surface]
}
self.onmessage=async({data})=>{
  try{
    const arrays=await pack(data)
    self.postMessage({id:data.id,arrays},arrays.map(a=>a.buffer))
  }catch(e){self.postMessage({id:data.id,error:e.message})}
}
