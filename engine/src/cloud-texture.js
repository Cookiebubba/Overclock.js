import {Data3DTexture,LinearFilter,RepeatWrapping} from "../node_modules/three/build/three.webgpu.js"
import {cloudTile} from './cloud-field.js'

// A single tile of smooth noise, cellular distance and rounded billows.
// Three r187 uploads the volume one slice at a time.
export function cloudTexture(){
  const n=64
  const field=new Data3DTexture(cloudTile(),n,n,n)
  field.minFilter=field.magFilter=LinearFilter
  field.wrapS=field.wrapT=field.wrapR=RepeatWrapping
  field.needsUpdate=true
  return field
}

// Offscreen draws take their scissor from the render target. Loading
// the previous contents lets consecutive strips build a single picture.
export function drawStrip(renderer,quad,target,x,y,w,h){
  const prior=renderer.getRenderTarget(),face=renderer.getActiveCubeFace()
  const mip=renderer.getActiveMipmapLevel(),auto=renderer.autoClear
  target.scissor.set(x,y,w,h)
  target.scissorTest=true
  try{
    renderer.autoClear=false
    renderer.setRenderTarget(target)
    quad.render(renderer)
  }finally{
    renderer.autoClear=auto
    renderer.setRenderTarget(prior,face,mip)
  }
}
