import {Source,SRGBColorSpace} from "../../node_modules/three/build/three.webgpu.js"

// Preserve authored colour and padding in the whole mip chain. Loading a
// grey image as the colour map would leave its alpha opaque. Supplying a
// second full texture to every fragment and shadow sample is unnecessary.
export function packAlpha(rgba,opacity){
  if(rgba.length!==opacity.length||rgba.length%4)throw RangeError('Expected matching RGBA images')
  for(let i=3;i<rgba.length;i+=4)rgba[i]=opacity[i-2]
  return rgba
}

export async function packMap(map,mask){
  const {width,height}=(map??mask).image
  const ctx=new OffscreenCanvas(width,height).getContext('2d',{willReadFrequently:true})
  ctx.globalCompositeOperation='copy'
  if(map)ctx.drawImage(map.image,0,0,width,height)
  else {ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height)}
  const pixels=ctx.getImageData(0,0,width,height)
  ctx.drawImage(mask.image,0,0,width,height)
  packAlpha(pixels.data,ctx.getImageData(0,0,width,height).data)
  const image=await createImageBitmap(pixels,{premultiplyAlpha:'none',colorSpaceConversion:'none'})
  const out=(map??mask).clone()
  out.source=new Source(image)
  out.name=(map?.name??'white')+' + opacity '+mask.name
  out.colorSpace=SRGBColorSpace
  out.needsUpdate=true
  return out
}
