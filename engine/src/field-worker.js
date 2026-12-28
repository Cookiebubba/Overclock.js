import * as T from "../node_modules/three/build/three.webgpu.js"
import {encodeField} from './river-field.js'
import {volumeGrid} from './volume-grid.js'

function view(a){
  if(a.stride){
    const buffer=new T.InterleavedBuffer(a.array,a.stride)
    return new T.InterleavedBufferAttribute(buffer,a.size,a.offset,a.normalized)
  }
  return new T.BufferAttribute(a.array,a.size,a.normalized)
}

self.onmessage=({data:{records,boxes}})=>{
  try{
    const meshes=records.map(({matrix,position,index,tone,material,userData})=>{
      const g=new T.BufferGeometry()
      g.setAttribute('position',view(position))
      if(index)g.setIndex(view(index))
      if(tone)g.setAttribute('tone',view(tone))
      return {isMesh:true,geometry:g,material,userData,matrixWorld:new T.Matrix4().fromArray(matrix)}
    })
    const town={root:{traverse:visit=>meshes.forEach(visit)},water:null}
    for(const [key,box] of Object.entries(boxes)){
      const [x,y,z]=box.size
      const bytes=encodeField(town,box,volumeGrid(x,z,y))
      self.postMessage({key,bytes},[bytes.buffer])
    }
    self.postMessage({done:true})
  }catch(e){self.postMessage({error:e.message})}
}
