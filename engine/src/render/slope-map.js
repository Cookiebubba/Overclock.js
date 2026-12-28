import {TextureNode,FunctionNode,RED_GREEN_RGTC2_Format} from "../../node_modules/three/build/three.webgpu.js"
import {nodeObject} from "../../node_modules/three/build/three.tsl.js"

// A normal map that keeps the two slopes of its directions (block-encoder.js) reads as
// a whole one: every sample brings its third component along, worked out for
// itself, before a material weighs it against others. A map that has all
// three is read as it is, so a material need not know which one it was given.
const whole=new FunctionNode(`fn wholeNormal(t: vec4<f32>) -> vec4<f32> {
  let n = t.xy * 2.0 - 1.0;
  return vec4<f32>(t.xy, sqrt(max(1.0 - dot(n, n), 0.0)) * 0.5 + 0.5, 1.0);
}`)
class SlopeMapNode extends TextureNode{
  static get type(){return 'SlopeMapNode'}
  generateSnippet(builder,...parts){
    const read=super.generateSnippet(builder,...parts)
    return this.bare||this.value.format!==RED_GREEN_RGTC2_Format?read:whole.build(builder,'property')+'( '+read+' )'
  }
}
// For who asks for several reads at once and only then works on what they
// give: `bare(read)` is what the picture holds, `complete(map,value)` what the
// read would have given.
export function bare(read){
  if(read instanceof SlopeMapNode)read.bare=true
  return read
}
export const complete=(map,value)=>map instanceof SlopeMapNode&&map.value.format===RED_GREEN_RGTC2_Format?whole.call(value):value
export const slopeMap=(map,uv=null)=>nodeObject(new SlopeMapNode(map,uv&&nodeObject(uv)))
