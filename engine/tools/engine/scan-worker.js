import {scanMips} from './scan-mips.js'

self.onmessage=async({data:{size}})=>{
  try{
    const canvas=new OffscreenCanvas(size,size)
    const ctx=canvas.getContext('2d',{willReadFrequently:true})
    const inputs=[]
    for(let i=0;i<4;i++){
      const r=await fetch('./input-'+i)
      if(!r.ok)throw Error('Missing scan source')
      const image=await createImageBitmap(await r.blob(),{
        imageOrientation:'flipY',colorSpaceConversion:'none',premultiplyAlpha:'none'
      })
      if(image.width!==size||image.height!==size)throw Error('Incorrect scan dimensions')
      ctx.drawImage(image,0,0)
      image.close()
      inputs.push(ctx.getImageData(0,0,size,size).data)
    }
    const pixels=scanMips(size,...inputs)
    const reply=await fetch('./result',{method:'POST',body:pixels})
    if(!reply.ok)throw Error('Failed to return scan')
    self.postMessage({bytes:pixels.byteLength})
  }catch(error){self.postMessage({error:String(error)})}
}
