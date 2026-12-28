import {BufferAttribute} from "../../node_modules/three/build/three.webgpu.js"
import {patchRelief} from '../plant-relief.js'
import {patchGeometry} from './patch-geometry.js'

let scans
self.onmessage=({data:{sources,patch}})=>{
  try{
    scans??=sources
    const {image,settings}=scans.get(patch.asset)
    const base=patchGeometry(patch)
    base.setAttribute('strength',new BufferAttribute(patch.strength,1))
    const relief=patchRelief(base,image,settings)
    const result={index:relief.index.array}
    for(const [key,a] of Object.entries(relief.attributes))result[key]=a.array
    self.postMessage(result,Object.values(result).map(a=>a.buffer))
  }catch(error){self.postMessage({error:String(error?.message??error)})}
}
