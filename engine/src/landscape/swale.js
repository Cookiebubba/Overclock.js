import {bedProfile} from './bed-profile.js'

// Approximate the water retained at a root. Compare its elevation to
// the neighbourhood, in the direction normal to a fitted slope. The
// curvature also reaches the edges of a broad hollow. Both terms are
// dimensionless, zero on a plane and bounded at the foot of a wall.
// This is a site preference. It cannot feed back into river levels.
export function swaleWater(ground,settings){
  const {span,collection,drainage,stature=0}=settings??{}
  if(![span,collection,drainage,stature].every(Number.isFinite)||
    span<1||span>128||collection<0||collection>2||drainage<0||drainage>2||stature<0||stature>1)
    throw RangeError('Invalid swale')
  const [left,top]=ground.manifest.origin
  const surface=bedProfile(span,(x,z)=>ground.heightAt(
    Math.min(-left,Math.max(left,x)),Math.min(-top,Math.max(top,z))))
  return (x,z,site)=>{
    const {rock,dx,dz,curve}=surface(x,z)
    const relief=(2*(rock-site.height)+.64*curve)/(span*Math.sqrt(1+dx*dx+dz*dz))
    const water=site.moisture+collection*Math.min(.4,Math.max(-.4,relief))-drainage*site.slope
    return Math.max(0,Math.min(1,water))
  }
}
