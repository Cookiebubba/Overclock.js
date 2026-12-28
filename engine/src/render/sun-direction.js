// The way towards a directional light, as the eye sees it.
//
// Three works it out anew at every pixel, from the places of the light and of
// its target and the whole view. It is one direction for a whole picture, so
// it is told once, and worked out in twice the precision.
import {DirectionalLight,DirectionalLightNode,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {perRender} from './per-render.js'

const target=new Vector3()
export class SunDirectionNode extends DirectionalLightNode{
  static get type(){return 'SunDirectionNode'}
  setupDirect(builder){
    // Every camera of an array has a view of its own.
    if(builder.camera?.isArrayCamera)return super.setupDirect(builder)
    const {light}=this
    this.towards??=perRender(new Vector3()).onRenderUpdate(({camera},{value})=>{
      value.setFromMatrixPosition(light.matrixWorld).sub(target.setFromMatrixPosition(light.target.matrixWorld))
        .transformDirection(camera.matrixWorldInverse)
    })
    return {lightDirection:this.towards,lightColor:this.colorNode}
  }
}
export const tellSunOnce=()=>DirectionalLight.registerNode(SunDirectionNode)
