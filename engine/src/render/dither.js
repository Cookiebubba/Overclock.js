import {wgslFn,screenCoordinate} from "../../node_modules/three/build/three.tsl.js"

// A screen has 256 steps of light. Fog, a night sky or the inside of a
// cloud changes by less than one of them from pixel to pixel, so rounding
// draws rings into it. Half a step of noise before the rounding hides them.
// It stands still, and every pixel keeps its mean. Takes and gives light
// that is ready for the screen but not yet in its curve.
const rough=wgslFn(`
fn dithered(colour: vec4f, at: vec2f) -> vec4f {
  let noise = fract(vec3f(52.9829189*fract(dot(floor(at),vec2f(0.06711056,0.00583715))))+vec3f(0.0,0.3333,0.6667))-0.5;
  let light = clamp(colour.rgb,vec3f(0.0),vec3f(1.0));
  // How much light lies between two steps of the sRGB curve.
  let step = max(vec3f(1.0/12.92),2.2749*pow(light,vec3f(0.58333)))/255.0;
  return vec4f(max(light+noise*step,vec3f(0.0)),colour.a);
}
`)
export const dithered=colour=>rough(colour,screenCoordinate.xy)
