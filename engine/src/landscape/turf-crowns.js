import {Fn,If,struct,mix,smoothstep,uint,vec2,vec3,vec4,wgsl,wgslFn} from "../../node_modules/three/build/three.tsl.js"
import {windNoise} from '../render/wind.js'
import {ageCode,crownCode} from './tussock.js'

export const leafAgeBands=wgslFn(ageCode,[windNoise])

// The same crowns as the standing blades and flowering stems. Average
// out the per-shoot part of the leaf age over the surface underneath.
const patch=wgslFn(`
fn cvTurf(xz: vec2<f32>, fringe: vec2<f32>, spacing: f32, seed: u32, bands: vec2<f32>) -> vec4<f32> {
  let crown = cvCrown(xz+fringe*spacing*0.42,spacing,seed);
  let lush = cvNoise(xz/0.52,seed^19u);
  let age = bands.x + bands.y + 0.075;
  return vec4f(crown.xy*crown.w*(0.19+lush*0.48),crown.z*0.47+lush*0.65,smoothstep(0.41,0.81,age));
}
`,[windNoise,wgsl(crownCode)])

const Turf=struct({top:'vec3',lean:'vec2'})

export function turfCrowns(options,seed){
  const {spacing,height,amount,from,full,green,dry}=options??{}
  const within=(x,a,b)=>Number.isFinite(x)&&x>=a&&x<=b
  const colour=v=>Array.isArray(v)&&v.length===3&&Array.from(v).every(x=>within(x,0,4))
  if(!Number.isInteger(seed)||!within(seed,0,0xffffffff)||!within(spacing,.05,2)||!within(height,0,.5*spacing)||!within(amount,0,1)||
    !Number.isFinite(from)||from<0||!Number.isFinite(full)||full<=from||!colour(green)||!colour(dry))
    throw RangeError('Invalid turf crowns')
  const young=vec3(...green),old=vec3(...dry)
  return (p,d,turf,{node,periods},c,b)=>{
    // The widest axis of a pixel can cover a whole crown even near
    // the eye on a grazing slope. Fade before it reaches that size.
    const xz=p.xz
    const scale=spacing*periods
    const field=Fn(()=>{
      const dx=xz.dFdx().toVar(),dy=xz.dFdy().toVar(),u=dx.length(),v=dy.length()
      const footprint=u.max(v)
      const fade=smoothstep(spacing*.094,spacing*.48,footprint).oneMinus()
      const weight=turf.mul(smoothstep(from,full,d)).mul(fade).mul(amount).toVar()
      const top=vec3(1).toVar(),lean=vec2(0).toVar()
      If(weight.greaterThan(0),()=>{
        // Three taps along a grazing pixel. Keep the short axis sharp.
        const step=u.greaterThan(v).select(dx,dy),short=u.greaterThan(v).select(dy,dx)
        const split=smoothstep(1,3,footprint.div(u.min(v).max(.00001)))
        const wide=step.mul(split.mul(-2/3).add(1)),offset=step.mul(split.mul(1/3))
        const sample=(st,size,a=dx,b=dy)=>node.sample(st.div(size)).grad(a.div(size),b.div(size)).xz.sub(.5)
        const blades=st=>sample(st,scale*.187,wide,short)
        const fringe=sample(xz,scale*.39)
        const leaf=blades(xz).add(blades(xz.add(offset))).add(blades(xz.sub(offset))).mul(1/3)
        const tips=sample(xz,scale*.124)
        const shape=patch(xz,fringe,spacing,uint(seed),leafAgeBands(xz))
        const growth=shape.z.add(fringe.y.mul(.86)).add(leaf.x.mul(1.84)).add(tips.y.mul(.93))
        const shade=growth.mul(1.07).add(.435).clamp(.17,2.14)
        // Turn the projected normal away from the centre of a clump.
        const slope=shape.xy.add(fringe.mul(1.05)).add(leaf.mul(3.25)).add(tips.mul(1.41))
        const pigment=mix(young,old,shape.w)
        top.assign(mix(vec3(1),pigment.mul(shade),weight))
        lean.assign(slope.mul(weight).mul(3.6*height/spacing))
      })
      return Turf(top,lean)
    })()
    const lean=field.get('lean')
    return {c:c.mul(field.get('top')),b:b.add(vec4(lean.x,0,lean.y,0))}
  }
}
