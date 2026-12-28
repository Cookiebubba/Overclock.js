import {Node} from "../node_modules/three/build/three.webgpu.js"
import {nodeObject} from "../node_modules/three/build/three.tsl.js"

// r180 infers the type of an operator by recursively asking both inputs.
// An expression used by multiple layers (pool, coat, normal, reflection)
// gets visited down every path for each type query. Mark known, immutable
// shader interfaces. Leave code generation to the original expression.
class SurfaceValue extends Node{
  static get type(){return 'SurfaceValue'}
  constructor(value,type){
    super(type)
    this.expression=nodeObject(value)
  }
  getNodeType(){return this.nodeType}
  generate(builder,output){return this.expression.build(builder,output)}
}
export const scalar=v=>nodeObject(new SurfaceValue(v,'float'))
export const pair=v=>nodeObject(new SurfaceValue(v,'vec2'))
export const triple=v=>nodeObject(new SurfaceValue(v,'vec3'))
export const rgba=v=>nodeObject(new SurfaceValue(v,'vec4'))
