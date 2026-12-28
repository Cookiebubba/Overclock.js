import {hash,noise} from './noise.js'

const mix=(a,b,t)=>a+(b-a)*t
const clamp=x=>Math.max(0,Math.min(1,x))
function ramp(x){
  const t=clamp(x)
  return t*t*(3-2*t)
}

export function cirqueSettings(input={}){
  if(!input||typeof input!=='object'||Array.isArray(input))throw RangeError('Invalid cirques')
  const {interval=1650,depth=.44,peaks=1,strength=1}=input
  if(![interval,depth,peaks,strength].every(Number.isFinite)||
    interval<850||interval>3600||depth<0||depth>.72||peaks<.65||peaks>1.45||strength<0||strength>1)
    throw RangeError('Invalid cirques')
  return {interval,depth,peaks,strength}
}

// Between two projecting ribs a cirque has a gently tilted floor, a
// steep headwall, then a saddle. The crest belongs to both watersheds.
// Use signed distance from it to position each summit only once.
export function cirques({seed,range}){
  const {interval,depth,peaks,strength}=range.cirques
  const {fracture}=range
  if(!strength)return null
  const rand=(i,j,k)=>hash(i,j,seed+k)/4294967296
  const marker=(i,j)=>i+.19+.62*rand(i,j,512)
  const phase=rand(1,0,513)
  const out={lift:0,exposure:1}
  // Each hollow spans the interval between two consecutive crests.
  // The fixed shape at each lip is shared by all samples on its side.
  let row=NaN,i,a,b,cut,rear,pass
  let flank=NaN,peak,shift,ridgeSlope,ridge,steep,size,centre

  function shape(u,v,fold,wall,h0,h1,h2,summit,profile,spurs,incision,step){
    const divide=Math.floor(fold*.5)
    const distance=fold-2*divide-1
    const line=(v-.21*u+184*h0+69*h1+21*h2)/interval+phase
    const hollow=noise(u/730,line*1.37,seed+518)
    const warp=noise(u/400,line*4.17,seed+521)
    const q=line+hollow*.107+.029*warp
    if(row!==divide||!(q>=a&&q<b)){
      row=divide
      i=Math.floor(q)
      if(q<marker(i,divide))i--
      a=marker(i,divide)
      b=marker(i+1,divide)
      cut=.31+.38*rand(i,divide,516)
      rear=.62+.22*rand(i,divide,517)
      pass=.54+.31*rand(i,divide,519)
      flank=NaN
    }
    const fraction=(q-a)/(b-a)
    const right=fraction<cut?0:1
    if(flank!==right){
      flank=right
      const j=i+right,key=2*i+right
      peak=.67+.585*rand(j,divide,514)
      shift=.31*(rand(j,divide,515)-.5)
      ridgeSlope=.86+.39*rand(j,divide,523)
      ridge=.3+.52*rand(key,divide,524)
      steep=.22+.48*rand(key,divide,525)
      size=.42*rand(key,divide,526)-.114
      centre=.46*rand(key,divide,527)
    }
    const side=right?(fraction-cut)/(1-cut):1-fraction/cut
    // Rise from both lips of the valley to an off-centre peak. The
    // outline changes slope at the point, never along a contour.
    const top=peak+.38*(summit-.74)
    const radius=Math.abs(distance-shift)
    const rib=top*peaks*(1.146-ridgeSlope*radius)
    const back=rear+.107*h1-.075*h0
    const lip=ramp((wall-back+.06)/.16)
    const saddle=pass+.29*(summit-.71)
    const bed=.08+.51*wall+.078*hollow+.14*(summit-.71)
    const floor=mix(bed+.048,saddle,lip)+.44-depth
    const across=mix(side,side*side,steep)
    const point=side<ridge?side/ridge:(1-side)/(1-ridge)
    const cap=Math.max(0,1-Math.abs(distance+centre-.23)*2.76)
    const shoulder=point*size*(.32+.68*cap)
    const height=mix(floor,rib,across)+shoulder
    const blend=strength*ramp((wall-.24)/.29)
    const broken=mix(.24+.11*lip,1,side)
    const crest=ramp((wall-.42)*2.45)
    const foldA=(v+.39*u+130*h0+109*h1+47*h2)/313+warp*.31
    const foldB=(v-.31*u-136*h0+93*h1+39*h2)/134+hollow*.55
    const major=1-2*Math.abs(foldA-Math.floor(foldA)-.5)
    const minor=1-2*Math.abs(foldB-Math.floor(foldB)-.5)
    const split=fracture*crest*(.059*(major-.54)*clamp(156/step-1)+.037*(minor-.55)*clamp(67/step-1))
    const cutFace=height+(.69*spurs+.47*incision+split)*broken
    out.lift=blend*(cutFace-profile)
    out.exposure=mix(1,.24+.76*broken,blend)
    return out
  }
  const omitted=step=>range.height*strength*fracture*(.059*clamp(2-156/step)+.037*clamp(2-67/step))
  return {shape,omitted}
}
