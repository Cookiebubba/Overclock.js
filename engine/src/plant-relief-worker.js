import {BufferGeometryLoader} from "../node_modules/three/build/three.webgpu.js"
import {stemRelief} from './plant-relief.js'
import {readImage} from './scene/linear-image.js'

async function heights(url){
  const {width,height,data:rgba}=await readImage(url)
  const data=new Uint8Array(width*height)
  for(let i=0;i<data.length;i++)data[i]=rgba[4*i]
  return {width,height,data}
}

// Only small original stems arrive as JSON. Transfer the much larger
// finished meshes directly and let the worker release its edge tables.
self.onmessage=async({data:rows})=>{
  try{
    const loader=new BufferGeometryLoader(),images=new Map(),meshes=[],transfer=[]
    for(const {source,url,profile} of rows){
      if(!images.has(url))images.set(url,await heights(url))
      const g=stemRelief(loader.parse(source),images.get(url),profile)
      const mesh={index:g.index.array}
      for(const [key,a] of Object.entries(g.attributes))mesh[key]=a.array
      for(const channel of Object.values(mesh))transfer.push(channel.buffer)
      meshes.push(mesh)
    }
    // A separate streaming worker can use the very same decoded
    // texels. Transfer only scans requested by the caller.
    const scans=new Map()
    for(const {url,share} of rows)if(share&&!scans.has(url)){
      const image=images.get(url)
      scans.set(url,image)
      transfer.push(image.data.buffer)
    }
    self.postMessage({meshes,scans},transfer)
  }catch(error){self.postMessage({error:String(error?.message??error)})}
}
