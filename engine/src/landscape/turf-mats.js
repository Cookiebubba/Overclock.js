import {Fn,If,smoothstep,mix,uint,vec2,vec3,vec4,wgslFn} from "../../node_modules/three/build/three.tsl.js"
import {windNoise} from '../render/wind.js'
import {growthCode} from './tussock.js'

const growth=wgslFn(growthCode,[windNoise])

// Unit spacing. A rotated ellipse has half axes at most 0.65 and
// each centre moves by at most 0.34 on each axis. The four corners
// therefore include every patch touching this point, also on a seam.
// z is the rise. xy is its negative derivative in lattice coordinates.
const mat=wgslFn(`
fn cvMat(p: vec2<f32>, seed: u32) -> vec4<f32> {
  let cell = vec2i(floor(p));
  var bed = vec4f(0.0);
  for (var i = 0; i < 4; i++) {
    let corner = vec2i(i & 1,i >> 1);
    let a = cvCell(cell + corner,seed);
    let b = cvPcg(a);
    let jitter = (vec2f(cvRand(a),cvRand(b))-0.5)*0.68;
    let d = fract(p)-vec2f(corner)-jitter;
    let bits = cvPcg(b);
    let r = vec4f((vec4u(bits) >> vec4u(0,8,16,24)) & vec4u(255u)) / 255.0;
    // The 8-bit axis cannot be zero. Vary the elongation as well
    // as the direction of the shorter axis.
    let axis = r.yz*2.0-1.0;
    let inv = 1.0/(0.51+0.14*r.x);
    let g = (d + axis * (dot(d,axis)*1.93)) * (inv*inv);
    let u = max(0.0,1.0-dot(d,g));
    let strength = (0.32+0.68*r.w)*u;
    bed += vec4f(g*4.0,u,u*(r.y-0.5))*strength;
  }
  // Let intersecting mounds merge. The derivative of h/(1+kh)
  // is 1/(1+kh)^2, leaving a smooth shoulder at the overlap.
  let m = 1.0/(1.0+0.43*bed.z);
  return vec4f(bed.xy*m*m,bed.zw*m);
}
`,[windNoise])

// Groups of short plants large enough to resolve after individual
// grass crowns have faded. Keep the colour and slope in the existing
// ground material. No displacement of the soil or the plant roots.
export function turfMats(options,seed){
  const {spacing,height,amount,from,full}=options??{}
  const finite=Number.isFinite
  if(!Number.isInteger(seed)||seed<0||seed>0xffffffff||
    !finite(spacing)||spacing<.2||spacing>5||!finite(height)||height<0||height>.35*spacing||
    !finite(amount)||amount<0||amount>1||!finite(from)||from<0||!finite(full)||full<=from)
    throw RangeError('Invalid turf mats')
  return (p,d,turf,up,{coarse,broad,fine,speck},c,b)=>{
    const q=p.xz.div(spacing)
    const light=Fn(()=>{
      const pixel=q.dFdx().length().max(q.dFdy().length()).toVar()
      const level=smoothstep(.75,.99,up)
      const damp=smoothstep(-.32,.23,coarse.y.add(broad.x.mul(.8)).add(fine.x.mul(.46)))
      const weight=turf.mul(amount).mul(smoothstep(from,full,d))
        .mul(level.mul(.65).add(.35)).mul(damp.mul(.7).add(.3)).toVar()
      const out=vec4(0).toVar()
      If(weight.greaterThan(0).and(pixel.lessThan(1.5)),()=>{
        // Break up the regular outlines with the same bands that
        // determine the colour and edges of the bed. Keep the larger
        // folds independent of the grid used for the small mounds.
        const lush=smoothstep(.21,.73,growth(p.xz))
        const r=q.add(coarse.mul(2.4)).add(fine.mul(.97)).add(speck.mul(.217))
        const uv=vec2(r.x.mul(.6).sub(r.y.mul(.8)),r.y.mul(.6).add(r.x.mul(.8)))
        const resolved=smoothstep(.099,.55,pixel).oneMinus()
        const broadFade=smoothstep(.36,1.5,pixel).oneMinus()
        const small=mat(uv,uint((seed^9761)>>>0)).mul(resolved)
        const lean=vec2(small.x.mul(.6).add(small.y.mul(.8)),small.y.mul(.6).sub(small.x.mul(.8)))
        const wide=mat(r.div(2.83),uint((seed^721765)>>>0)).mul(broadFade)
        const growthScale=lush.mul(.63).add(.56)
        const slope=lean.mul(.88).add(wide.xy.mul(.54)).mul(growthScale)
        const rise=small.z.add(wide.z.mul(.72)).mul(growthScale)
        const worn=small.w.mul(.63).add(wide.w).sub(lush.sub(.5).mul(broadFade))
        // The small hollows stay dark at the base of the leaves.
        const gap=resolved.mul(.11).add(broadFade.mul(.071))
        out.assign(vec4(slope.mul(height/spacing),rise.sub(gap),worn).mul(weight))
      })
      return out
    })()
    const tone=light.z.mul(.58).add(1)
    const green=vec3(.81,.94,.49),old=vec3(1.21,.89,.56)
    const pigment=mix(green,old,light.w.mul(1.6).add(.43).clamp())
    const fleck=speck.y.mul(1.18).add(fine.y.mul(.37))
    const boost=mix(vec3(1),pigment,light.z.clamp()).mul(tone.add(fleck.mul(light.z)).max(.38))
    return {c:c.mul(boost),b:b.add(vec4(light.x,0,light.y,0))}
  }
}
