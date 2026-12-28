// Match cvCell and cvPcg in render/wind.js using unsigned wraparound,
// including for the signed cells west and south of the origin.
function pcg(v){
  const s=(Math.imul(v,747796405)+2891336453)>>>0
  const w=Math.imul((s>>>((s>>>28)+4))^s,277803737)
  return ((w>>>22)^w)>>>0
}
const sample=v=>(v>>>8)/16777216

// A flowering stem can share the centre of the crown chosen by grass
// at this point. Reject gaps. Retain a little of the original offset
// so that several stems in the same clump still have distinct roots.
export function tussockRoot(x,z,spacing,seed){
  const u=(.8*x-.6*z)/spacing,v=(.6*x+.8*z)/spacing
  const i=Math.floor(u),j=Math.floor(v)
  let best=1,dx=0,dz=0
  for(let k=0;k<4;k++){
    const m=i+(k&1),n=j+(k>>1)
    const a=pcg(Math.imul(m,0x27d4eb2d)^pcg(n+(seed^30891))),b=pcg(a)
    const du=u-m-(sample(a)-.5)*.68,dv=v-n-(sample(b)-.5)*.68
    const radius=.38+.26*sample(pcg(b)),r=(du*du+dv*dv)/(radius*radius)
    if(r<best){best=r;dx=.8*du+.6*dv;dz=.8*dv-.6*du}
  }
  if(best===1)return null
  return [x-.86*spacing*dx,z-.86*spacing*dz]
}

// Shared by the blades and the ground that takes over at a distance.
// Return each band's contribution so they can be filtered separately.
export const ageCode=`
fn cvMeadowAge(xz: vec2<f32>) -> vec2<f32> {
  return vec2f(cvNoise(xz / 5.73,15u)*0.48, cvNoise(xz / 1.09,16u)*0.37);
}
`

export const growthCode=`
fn cvGrowth(xz: vec2<f32>) -> f32 {
  return cvNoise(xz / 2.3, 3u) * 0.6 + cvNoise(xz / 9.1, 4u) * 0.4;
}
`

export const crownCode=`
// A grass crown grows round a persistent point on a rotated grid.
// The largest radius is smaller than the distance to any untested
// point. Interpolate back to short grass before dropping a neighbour.
fn cvCrown(xz: vec2f, spacing: f32, seed: u32) -> vec4f {
  let rotation = mat2x2f(vec2f(0.8,0.6),vec2f(-0.6,0.8));
  let p = rotation * xz / spacing;
  let cell = vec2i(floor(p));
  var result = vec4f(0.0);
  for (var i = 0; i < 4; i++) {
    let stepTo = vec2i(i & 1, i >> 1);
    let a = cvCell(cell + stepTo, seed ^ 30891u);
    let b = cvPcg(a);
    let offset = (vec2f(cvRand(a),cvRand(b))-0.5) * 0.68;
    let delta = fract(p) - vec2f(stepTo) - offset;
    let radius = 0.38 + 0.26*cvRand(cvPcg(b));
    let r = length(delta)/radius;
    let amount = 1.0 - smoothstep(0.17,1.0,r);
    if (amount > result.z) {
      let outward = transpose(rotation)*delta * inverseSqrt(max(0.0001,dot(delta,delta)));
      result = vec4f(outward,amount,smoothstep(0.05,0.48,r) * (1.0-smoothstep(0.72,1.0,r)));
    }
  }
  return result;
}
`
