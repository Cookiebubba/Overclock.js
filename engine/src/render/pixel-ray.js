// Where a pixel looks. A surface that was kept as its distance before the eye
// lies on the ray through its pixel, and that takes one product and one sum an
// axis: neither a matrix nor a quotient. For every lens that looks from one
// point, shifted or not.
import {Vector2,Vector4} from "../../node_modules/three/build/three.webgpu.js"
import {screenCoordinate,vec3} from "../../node_modules/three/build/three.tsl.js"
import {perRender} from './per-render.js'

// The point at depth z (less than nothing before the eye) under the place `at`
// in pixels, from the top left, is vec3(at*lens.xy+lens.zw,1)*z.
export function rayLens({elements:e},width,height,to=new Vector4()){
  return to.set(-2/(width*e[0]),2/(height*e[5]),(1-e[8])/e[0],-(1+e[9])/e[5])
}

const size=new Vector2()
export const pixelLens=perRender(new Vector4()).onRenderUpdate(({camera,renderer},{value})=>{
  const target=renderer.getRenderTarget()
  if(target)size.set(target.width,target.height)
  else renderer.getDrawingBufferSize(size)
  rayLens(camera.projectionMatrix,size.x,size.y,value)
})
export const pixelRay=(at=screenCoordinate.xy)=>vec3(at.mul(pixelLens.xy).add(pixelLens.zw),1)
