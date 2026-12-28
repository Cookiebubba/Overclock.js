import {Fn,If,sin,float,vec2,vec3,mix,smoothstep,cameraPosition,positionWorld,normalWorldGeometry,faceDirection} from "../node_modules/three/build/three.tsl.js"
import {bands} from './breakers.js'

// Irradiance relative to a flat wave, bounded at folds. A finite source
// blurs a narrow focus. Shared by reflected and transmitted light.
export function focusGain(det,width){
  return float(1).div(det.mul(det).add(width.mul(width)).sqrt()).min(6.2)
}

// For a patch with height h, the local derivative of the reflected-ray
// footprint is I - 2d Hessian(h). d is the reduced distance to the light
// and receiver. Estimate the change in irradiance from its determinant.
// Finite source size bounds the folds. Only the long wave bands stay
// coherent across a lamp, so the capillary ripples are filtered out.
export function focus(q,time,d,spread){
  const drift=q.add(vec2(.032,.67).mul(time))
  const curvature=vec3(0).toVar()
  for(const [a,length,angle,offset] of bands){
    if(length<.42)continue
    const k=2*Math.PI/length
    const x=Math.sin(angle),z=-Math.cos(angle)
    const phase=drift.dot(vec2(x,z)).mul(k).sub(time.mul(Math.sqrt(9.81*k))).add(offset)
    const s=sin(phase).toVar()
    // d²/dφ² of sin φ + 0.24 sin² φ
    const second=s.mul(s).mul(-.96).sub(s).add(.48)
    curvature.addAssign(vec3(x*x,x*z,z*z).mul(second.mul(a*k*k)))
  }
  const lens=curvature.mul(d.mul(2)).toVar()
  const det=lens.x.oneMinus().mul(lens.z.oneMinus()).sub(lens.y.mul(lens.y))
  const width=spread.add(d.mul(.085))
  return focusGain(det,width)
}

// Evaluate at the receiving material, before fog, tone mapping and TAA.
// Mirror the source across the mean water plane to find the footprint.
// A grazing angle widens the return and raises its Fresnel response.
export function reflectedLight({channel,controls,clock,lights,normal,albedo}){
  if(!channel)return vec3(0)
  const {left,right,start,end,level}=channel
  const lo=vec2(left,start),hi=vec2(right,end)
  const inside=xz=>xz.sub(lo).min(hi.sub(xz))
  const edge=xz=>{const gap=inside(xz);return gap.x.min(gap.y)}
  return Fn(()=>{
    const sum=vec3(0).toVar()
    const p=positionWorld
    const n=normal??normalWorldGeometry.mul(faceDirection)
    // The packed material has a clear coat. Keep that reflection separate
    // from diffuse pigment, especially on dark soaked timber and iron.
    const view=cameraPosition.sub(p).normalize()
    const response=(direction,cosine)=>{
      if(!albedo)return vec3(cosine)
      const halfway=direction.add(view)
      const nh=halfway.dot(n).div(halfway.length().max(.001)).clamp()
      const fresnel=n.dot(view).abs().clamp().oneMinus().pow(4).mul(.29).add(.047)
      const coat=nh.pow(31).mul(2.6).add(nh.pow(6).mul(.14)).add(.078)
        .mul(fresnel).mul(controls.wetCoat).mul(controls.wetness)
      return albedo.add(coat).mul(cosine)
    }
    const h=p.y.sub(level).toVar()
    const enabled=controls.caustics.mul(controls.water).mul(controls.riverFlow)
    const mask=enabled.mul(smoothstep(.005,.18,h)).mul(smoothstep(1.16,2.87,h).oneMinus())
      .mul(smoothstep(-.68,-.27,edge(p.xz))).mul(smoothstep(.04,.83,n.y).oneMinus())
    If(mask.greaterThan(.001),()=>{
      const across=p.x.sub((left+right)*.5).mul(-1.7).clamp(-1,1)
      const towards=vec2(across.mul(.83),-.54)
      const patch=p.xz.add(towards.mul(h))
      const weight=smoothstep(-.08,.21,edge(patch))
      const sky=focus(patch,clock,h.mul(.84),float(.186))
      const direction=vec3(towards.x,-1,towards.y).normalize()
      const facing=n.dot(direction).mul(.78).add(.22).clamp()
      const skylight=mix(vec3(.56,.77,.88),vec3(.069,.217,.332),controls.twilight)
      sum.assign(skylight.mul(controls.sun).mul(response(direction,facing)).mul(weight).mul(sky.pow(1.41).mul(.86).add(.09)))
      lights.visit((source,color)=>{
        const height=source.y.sub(level)
        const delta=source.xz.sub(p.xz)
        const rise=height.add(h).max(.01)
        const d2=delta.dot(delta).add(rise.mul(rise))
        const reach=d2.mul(source.w).oneMinus()
        If(height.greaterThan(.05).and(reach.greaterThan(0)),()=>{
          const fraction=h.div(rise)
          const q=p.xz.add(delta.mul(fraction))
          const cover=smoothstep(-.025,.16,edge(q))
          const ray=vec3(delta.x,rise.negate(),delta.y).div(d2.sqrt())
          const cosine=n.dot(ray).mul(.75).add(.25).clamp()
          const grazed=ray.y.add(1).clamp()
          const gain=focus(q,clock,height.mul(fraction),float(.114))
          const fresnel=grazed.pow(5).mul(.97).add(.03)
          const energy=response(ray,cosine).mul(cover).mul(reach.pow(1.45)).mul(fresnel).div(d2.add(.45))
          sum.addAssign(color.rgb.mul(energy.mul(86)).mul(gain.pow(1.44).add(.24)))
        })
      })
      sum.assign(sum.mul(mask))
    })
    return sum.div(sum.mul(albedo ? .74 : .105).add(1))
  })()
}
