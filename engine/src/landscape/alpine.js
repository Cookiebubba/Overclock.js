import {bedProfile} from './bed-profile.js'
import {noise} from './noise.js'

const clamp=x=>Math.max(0,Math.min(1,x))
const ramp=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t)}

export function alpineSettings(input={}){
  if(!input||typeof input!=='object'||Array.isArray(input))throw RangeError('Invalid alpine soil')
  const {span=18,growth=1}=input
  if(![span,growth].every(Number.isFinite)||span<6||span>64||growth<0||growth>2)
    throw RangeError('Invalid alpine soil')
  return {span,growth}
}

// Look for hollows where fines and moisture can collect. Use the dry
// bed on a fixed grid for the shape of the slope, then the actual
// height above that bed to distinguish ribs from sheltered pockets.
export function alpineSoil({seed,datum,climate},height){
  const {treeLine,snowLine,alpine:{span,growth}}=climate
  const profile=bedProfile(span,height)
  return function bare(x,z,y,cold,slope,wet,step,exposure){
    const high=ramp(treeLine-80,treeLine+78,y-datum)
    if(!high||cold>=snowLine+200)return exposure
    let soil=1-exposure+.56*(growth-1)+.64*(wet-.24)-.18*ramp(.42,1.04,slope)
    // A distant page should neither sample the whole mountain at
    // half-metre resolution nor alias the patches onto its vertices.
    if(step<6*span)soil+=.54*noise(x/(span*3.1),z/(span*2.44),seed+731)*clamp(6*span/step-1)
    if(step<2*span){
      const {rock,dx,dz,curve}=profile(x,z)
      const up=1/Math.sqrt(1+dx*dx+dz*dz)
      const topography=(rock-y)*up/span
      const bowl=clamp(.5+1.86*topography+curve*.41*up/span)-.5
      const patch=noise(x/(span*.75),z/(span*.63),seed+732)
      soil+=(.54*bowl+.64*patch)*clamp(2*span/step-1)
      if(step<3.3)soil+=.38*noise(x/3.16,z/3.62,seed+733)*clamp(3.3/step-1)
      if(step<1.46)soil+=.21*noise(x/.93,z/1.41,seed+734)*clamp(1.46/step-1)
    }
    const warmth=ramp(snowLine+200,snowLine-14,cold)
    const cover=ramp(.21,.79,soil)*warmth*clamp(2.5*growth)
    return exposure+high*(1-cover-exposure)
  }
}
