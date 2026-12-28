import {wgslFn,cameraPosition,cameraViewMatrix,positionWorld,vec3,vec4,mix,smoothstep} from "../node_modules/three/build/three.tsl.js"
import {opening} from './indirect.js'

// The froxel grid stops at 68 m of axial depth. Continue the optical
// path in world metres on large maps without allocating a coarser grid.
// Approximate the height integral with two Gauss points to handle both a
// view down from a ridge and a sightline climbing out of the valley.
export function distantAir(distance,controls){
  const offset=positionWorld.sub(cameraPosition)
  const ray=offset.div(distance.max(.01))
  const tail=distance.sub(58).max(0)
  const fall=t=>positionWorld.y.sub(ray.y.mul(tail).mul(t)).max(-12).mul(-.012).exp()
  const density=fall(.211324865).add(fall(.788675135)).mul(.00102).add(.00057)
  const depth=tail.mul(density).mul(mix(1,.58,smoothstep(.19,.63,ray.y.negate()))).mul(controls.aerialPerspective).mul(controls.fog)
  const alpha=depth.negate().exp().oneMinus()
  const key=mix(vec3(-.56,.6,.57),vec3(...opening),controls.twilight).normalize()
  const mu=ray.dot(key).clamp()
  const haze=mu.pow(6).mul(.51).add(mu.pow(46).mul(.78)).mul(controls.sun)
  const high=smoothstep(.01,.76,ray.y)
  const zenith=mix(vec3(.245,.402,.615),vec3(.034,.073,.168),controls.twilight)
  const horizon=mix(vec3(.415,.541,.66),vec3(.082,.128,.205),controls.twilight)
  const tint=mix(vec3(.72,.698,.495),vec3(.585,.255,.132),controls.twilight)
  return {alpha,light:mix(horizon,zenith,high).add(tint.mul(haze))}
}

// The froxel range is in view-space Z. The same plane intersects a ray
// farther away at the corners. Beyond it integrate exponential density
// along the ray. The logarithmic mean gives the exact column integral
// for a linear change of altitude, including near-horizontal rays.
// Evaluate the whole integral in one WGSL function. This avoids rebuilding
// a long chain of scalar TSL nodes for each imported renderer material.
const integrate=wgslFn(`
fn integrateHaze(ray: vec3<f32>, dist: f32, start: f32, eyeY: f32, medium: vec4<f32>, lighting: vec3<f32>) -> vec4<f32> {
  if (dist <= start || medium.x == 0.0) { return vec4<f32>(0.0); }
  let h0 = max(-12.0, eyeY + ray.y * start) * medium.y;
  let h1 = max(-12.0, eyeY + ray.y * dist) * medium.y;
  let delta = abs(h1 - h0);
  let ratio = select(1.0 - 0.5 * delta, (1.0 - exp(-delta)) / max(delta, 0.001), delta > 0.001);
  let meanDensity = exp(-min(h0,h1)) * ratio * medium.x;
  let opacity = 1.0 - exp(-meanDensity * (dist - start));
  let night = lighting.x;
  let sun = lighting.y;
  let key = normalize(mix(vec3<f32>(-0.56,0.6,0.57),vec3<f32>(${opening.join(',')}),night));
  let mu = clamp(dot(ray,key),0.0,1.0);
  let forward = (0.32 * pow(mu,6.0) + 0.71 * pow(mu,46.0)) * sun * (1.0 - medium.z);
  let high = smoothstep(0.025,0.86,ray.y);
  let zenith = mix(vec3<f32>(0.104,0.229,0.43),vec3<f32>(0.018,0.037,0.091),night);
  let horizon = mix(vec3<f32>(0.28,0.407,0.566),vec3<f32>(0.063,0.106,0.174),night);
  let bank = mix(vec3<f32>(0.253,0.316,0.384),vec3<f32>(0.071,0.083,0.119),night);
  let tint = mix(vec3<f32>(0.75,0.66,0.45),vec3<f32>(0.62,0.247,0.114),night);
  let radiance = mix(mix(horizon,zenith,high),bank,medium.z) + tint * forward;
  return vec4<f32>(radiance * mix(0.24,1.0,sun) * (1.0 - 0.44 * lighting.z),opacity);
}
`)

export function column(ray,range,edge,profile,controls){
  const axial=cameraViewMatrix.mul(vec4(ray,0)).z.negate().max(.01)
  const start=edge.div(axial).min(range)
  const lighting=vec3(controls.twilight,controls.sun,controls.storm)
  const path=integrate(ray,range,start,cameraPosition.y,profile,lighting).toVar()
  return {alpha:path.a,light:path.rgb,start}
}
