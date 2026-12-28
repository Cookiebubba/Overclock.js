import {round,varying,vec4} from "../../node_modules/three/build/three.tsl.js"

// Both the patch and its parent can land anywhere in the atlas. Adding
// the slot before interpolation makes the rounding error depend on which
// worker finished first. Keep the two positions in local height cells
// and pass both slot indices flat, shared by all filtered pages.
export function patchUV(xz,a,b,step,heightSide,columns){
  const cells=varying(vec4(xz.sub(a.zw).div(step.x),xz.sub(b.zw).div(step.y)))
  const slots=varying(round(vec4(a.xy,b.xy).div(heightSide))).setInterpolation('flat')
  return (side,scale=1,offset=.5)=>{
    // Round locally to 1/256 texel before adding the exact origin.
    // This keeps tiny errors in normalized UV away from the sampler's
    // subtexel boundaries. Include the centre or the colour page gutter.
    const local=round(cells.mul(scale*256))
    return slots.mul(side*256).add(offset*256).add(local).div(columns*side*256)
  }
}
