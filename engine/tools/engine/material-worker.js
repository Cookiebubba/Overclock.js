import {materialMips} from './material-mips.js'

// Decode each source once with the browser's own image decoder. Colour maps
// keep the default colour management, as an image-bitmap glTF load would.
// Data maps request no conversion. Source row order is kept (glTF flipY=false).
self.onmessage=async({data:{jobs}})=>{
  try{
    const pixels=new Map()
    // A size above the job's level-0 extent is reduced by the browser's
    // high-quality resize first, as the viewer's High limit does.
    async function decode(index,role,width,height){
      const id=index+':'+width+'x'+height+':'+(role==='color')
      if(pixels.has(id))return pixels.get(id)
      const r=await fetch('./input-'+index)
      if(!r.ok)throw Error('Missing material source')
      const image=await createImageBitmap(await r.blob(),{imageOrientation:'from-image',
        colorSpaceConversion:role==='color'?'default':'none',premultiplyAlpha:'none',
        resizeWidth:width,resizeHeight:height,resizeQuality:'high'})
      const canvas=new OffscreenCanvas(image.width,image.height)
      const ctx=canvas.getContext('2d',{willReadFrequently:true})
      ctx.drawImage(image,0,0)
      const data={width:image.width,height:image.height,data:ctx.getImageData(0,0,image.width,image.height).data}
      image.close()
      pixels.set(id,data)
      return data
    }
    const out=[]
    let total=0
    for(const {input,role,width,height,normal} of jobs){
      const src=await decode(input,role,width,height)
      if(src.width!==width||src.height!==height)throw Error('Incorrect source dimensions')
      const n=normal===undefined?null:await decode(normal,'normal',width,height)
      const chain=materialMips(role,src.data,width,height,n&&n.width===width&&n.height===height?n.data:undefined)
      out.push(chain)
      total+=chain.byteLength
    }
    const body=new Uint8Array(total)
    let offset=0
    for(const chain of out){body.set(chain,offset);offset+=chain.byteLength}
    const reply=await fetch('./result',{method:'POST',body})
    if(!reply.ok)throw Error('Failed to return material chains')
    self.postMessage({bytes:total})
  }catch(error){self.postMessage({error:String(error)})}
}
