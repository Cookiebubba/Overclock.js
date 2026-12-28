import {bedProfile} from './bed-profile.js'
import {noise} from './noise.js'

const clamp=x=>Math.max(0,Math.min(1,x))
const ramp=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t)}

export function driftSettings(input={}){
  if(!input||typeof input!=='object'||Array.isArray(input))throw RangeError('Invalid snow drifts')
  const {depth=8,span=32,wind=[.8,.6],shelter=1,dust=0}=input
  if(!Array.isArray(wind)||wind.length!==2||![...wind,depth,span,shelter,dust].every(Number.isFinite)||
    depth<.1||depth>32||span<12||span>64||shelter<0||shelter>2||dust<0||dust>2||
    wind[0]**2+wind[1]**2<1e-8||Math.max(Math.abs(wind[0]),Math.abs(wind[1]))>10000)
    throw RangeError('Invalid snow drifts')
  return {depth,span,wind:[...wind],shelter,dust}
}

// Upper bound on the change in height. Coarse tile error and the
// sampled surface must agree on the same limit.
export const meltDepth=drifts=>Math.min(drifts.depth,7.5)*drifts.dust*.42

// A warm drift in a debris field melts back unevenly. Estimate
// narrow runs of darker snow by filtering across three sites in the
// fall line, on the same smooth slope that collected the snow.
function weather(x,z,dx,dz,grade,cold,step,seed,amount,loss,till,remaining){
  const exposure=till.cover*ramp(263,-83,cold),thaw=amount*exposure
  if(!thaw)return 0
  const scale=1.64/Math.sqrt(.017+grade*grade)
  const sx=dx*scale,sz=dz*scale
  const broad=noise(x/11.5,z/12.2,seed+654)
  const folds=noise(x/4.9,z/6.6,seed+655)
  const wash=t=>noise((x+sx*t)/3.57,(z+sz*t)/3.32,seed+656)
  const grain=noise(x/1.83,z/2.14,seed+657)*clamp(2.52/step-1)
  const run=Math.abs(.29*(wash(-1)+wash(1))+.42*wash(0)+.052*grain)
  const cut=ramp(.188,.026,run)*ramp(.022,.21,grade)*clamp(4/step-1)
  const rim=ramp(5.1,1.57,remaining)
  const drift=.41+.47*broad+.16*folds
  const runnel=.19*cut+.12*grain
  const wear=clamp(drift+.032*grain+.044*cut+rim*(.095+runnel+.12*folds))
  till.dust=clamp(thaw*(drift+.33*cut+.12*grain+.24*rim-.09))
  return loss*exposure*wear
}

// Reconstruct the broad snow surface from a fixed grid of unsnowed
// rock. Its gradient supplies aspect and wind exposure even on a coarse tile.
export function snowDrifts({seed,datum,climate},height){
  const {depth,span,wind,shelter,dust}=climate.drifts
  const loss=meltDepth(climate.drifts)
  const inv=1/Math.sqrt(wind[0]*wind[0]+wind[1]*wind[1])
  const wx=wind[0]*inv,wz=wind[1]*inv
  const line=datum+climate.snowLine
  const profile=bedProfile(span,height)

  function snow(x,z,y,bank,moisture,step,till=null,ice=0){
    if(till)till.dust=0
    if(y<=line-640||bank<=1||step>=span*2)return 0
    const {rock,dx,dz,curve}=profile(x,z)
    const grade=Math.sqrt(dx*dx+dz*dz)
    if(grade>=3.2)return 0
    const up=1/Math.sqrt(1+grade*grade)
    const lee=-(wx*dx+wz*dz)*up
    const cup=Math.max(-1,Math.min(1,curve*up/span))
    const sheltering=lee*.24+cup*.41
    const shift=272*noise(x/349,z/307,seed+254)+81*noise(x/94,z/132,seed+255)
    const cold=y-line+213*dz*up+148*(moisture-.45)+shift
    const season=ramp(-340,505,cold+shelter*sheltering*310)
    const snowline=ramp(line-472,line-236,y)*ramp(-374,-102,cold)
    // Concave terrain collects snow, protruding stone breaks through.
    // As the snow deepens it hides the fine joints of the bed underneath.
    const high=ramp(103,838,cold)
    const scour=Math.max(0,grade-.86-.2*high)
    const balance=season+shelter*sheltering-.41*grade-.07+.18*high
    const room=rock-y+depth*balance-span*(.166*scour*scour+.78*ramp(45,-363,cold))
    if(room<=0)return 0
    const fill=room<=depth*2?room:depth*(4-4*depth/room)
    const pack=fill*snowline*ramp(2.6+.6*high,1.44+.5*high,grade)*ramp(1,12,bank)*clamp(2-step/span)
    return pack&&dust&&till?.cover?
      Math.max(0,pack-weather(x,z,dx,dz,grade,cold,step,seed,dust,loss,till,pack-ice-till.lift)):pack
  }
  return snow
}
