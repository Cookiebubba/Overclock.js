import {uniform,screenCoordinate,vec2} from "../../node_modules/three/build/three.tsl.js"

// Opposite signs select complementary pixels of a fixed pattern.
// Give the outgoing mesh full coverage at zero instead of passing -0.
export function coverageMask(){
  const fraction=uniform(1).onObjectUpdate(({object})=>{
    const source=object.userData.depthOnly?object.parent:object
    return source?.userData.coverage??1
  })
  const pixel=screenCoordinate.xy.floor().dot(vec2(.06711056,.00583715)).fract().mul(52.982).fract()
  return fraction.greaterThanEqual(0).select(pixel.lessThan(fraction),pixel.greaterThanEqual(fraction.negate()))
}
