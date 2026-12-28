export async function readImage(url,size=Infinity){
  const response=await fetch(url)
  if(!response.ok)throw Error('HTTP '+response.status+' '+url)
  const bitmap=await createImageBitmap(await response.blob(),{premultiplyAlpha:'none',colorSpaceConversion:'none'})
  try{
    const scale=Math.min(1,size/Math.max(bitmap.width,bitmap.height))
    const w=Math.max(1,Math.round(bitmap.width*scale)),h=Math.max(1,Math.round(bitmap.height*scale))
    const ctx=new OffscreenCanvas(w,h).getContext('2d',{willReadFrequently:true})
    ctx.imageSmoothingQuality='high'
    ctx.drawImage(bitmap,0,0,w,h)
    return ctx.getImageData(0,0,w,h)
  }finally{bitmap.close()}
}

// Each input is [RGBA image, channel index]. Leave one empty for zero.
// DataTexture uploads in buffer order. Flip here for bottom-up UVs.
export function packRG(red,green,flipY=false){
  const {width,height}=(red??green)?.[0]??{}
  if(![width,height].every(n=>Number.isSafeInteger(n)&&n>0))throw RangeError('Expected RGBA pixels')
  const pair=[red,green]
  for(const entry of pair)if(entry){
    const [image,c]=entry
    if(image.width!==width||image.height!==height||image.data?.length!==width*height*4||
       !Number.isInteger(c)||c<0||c>3)throw RangeError('Expected matching RGBA pixels and valid channels')
  }
  const data=new Uint8Array(width*height*2)
  for(const [i,entry] of pair.entries())if(entry){
    const [{data:src},c]=entry
    for(let y=0;y<height;y++){
      const start=y*width*4+c,dest=(flipY?height-y-1:y)*width*2+i
      for(let x=0;x<width;x++)data[dest+x*2]=src[start+x*4]
    }
  }
  return {width,height,data}
}
