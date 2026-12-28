import {DataUtils} from "../../node_modules/three/build/three.webgpu.js"
import {pressMap} from '../layered/marks.js'
import {range} from './materials.js'

// Alternate display path for a game that already has a layered mesh.
// The registered height is the unpressed top, including any original
// mantle. Map centres sit on samples, hence nx*cell rather than (nx-1)*cell.
export function groundPress(ground,{file='tracks',reach=.25,rest}={}){
  range(reach,'press reach',.0001,1000)
  const {nx,nz,cell,x0,z0}=ground.grid,n=nx*nz
  const before=new Float32Array(n),map=pressMap(nx,nz,file),pixels=map.image.data
  for(let i=0;i<n;i++){
    const x=x0+i%nx*cell,z=z0+Math.floor(i/nx)*cell
    const y=typeof rest==='function'?rest(x,z):rest??ground.data[4*i]
    before[i]=range(y,'rest height',-1e8,1e8)
  }
  const mask={file,size:[nx*cell,nz*cell],at:[x0+(nx-1)*cell/2,z0+(nz-1)*cell/2]}
  const layer={rule:'press',by:-reach,where:{map:mask}}
  let version=-1,clipped=0
  function update(){
    if(version===ground.version)return false
    version=ground.version
    const {data}=ground
    clipped=0
    for(let k=0;k<n;k++){
      const v=(before[k]-data[k*4])/reach
      if(Math.abs(v)>1)clipped++
      pixels[k]=DataUtils.toHalfFloat(Math.max(-1,Math.min(1,v)))
    }
    map.needsUpdate=true
    return true
  }
  update()
  return {layer,masks:{[file]:map},update,get clipped(){return clipped},dispose:()=>map.dispose()}
}
