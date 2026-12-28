import {Fn,If,float,vec3,texture3D,smoothstep,mix} from "../node_modules/three/build/three.tsl.js"

// Mean phase over the sphere is one. Splitting the droplets into a tight
// forward lobe and a halo leaves a small, broad return on the far side.
export const lobes=[[.81,.53],[.5,.28],[-.15,.19]]
export function phaseValue(cosine){
  return lobes.reduce((v,[g,w])=>v+w*(1-g*g)/(1+g*g-2*g*cosine)**1.5,0)
}

function phase(cosine){
  return lobes.reduce((v,[g,w])=>{
    const t=float(1+g*g).sub(cosine.mul(2*g))
    return v.add(t.pow(-1.5).mul(w*(1-g*g)))
  },float(0))
}

// Evaluate sunlight on its way *to* a froxel. Integrate the two exponential
// density profiles up to the clear sky. The street term uses the local
// density as a starting point, preserving the thinner layer over the river.
export function aerosols({enabled,dome,clock,controls,p,dir,key,street,altitude,billow,warm,gaps,hot}){
  return Fn(()=>{
    const result=vec3(hot).toVar()
    If(enabled.greaterThan(0),()=>{
      const mu=dir.dot(key).clamp(-1,1)
      const forward=phase(mu).toVar()
      const travelled=float(4).sub(p.y).max(0).add(altitude.div(.134))
      const path=travelled.mul(.0067).mul(controls.fog).add(street.div(.63)).div(key.y)
      const dust=p.mul(vec3(.078,.15,.078)).sub(clock.mul(vec3(.016,.004,-.009)))
      const cloud=texture3D(dome.turbulence(),dust).level(0)
      const sheets=smoothstep(.19,.72,cloud.r.mul(.66).add(cloud.g.mul(.34)))
      const fog=path.mul(billow.mul(.64).add(.43))
      const transmit=vec3(-.89,-1,-1.19).mul(fog).exp()
      const veil=mix(.39,1.49,sheets)
      const aperture=gaps.mul(gaps).mul(1.89).add(.078)
      const profile=mix(1.19,.46,smoothstep(4,13,p.y))
      const direct=forward.mul(.116).mul(veil).mul(profile).mul(aperture)
      // A broader, less saturated contribution fills shadowed folds in
      // the medium as the optical path lengthens.
      const halo=vec3(.165,.133,.114).mul(transmit.oneMinus()).mul(gaps.add(.35))
      result.assign(warm.mul(transmit).mul(direct).add(halo))
    })
    return result
  })()
}
