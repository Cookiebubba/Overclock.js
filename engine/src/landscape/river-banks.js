import {noise} from './noise.js'

const clamp=t=>t<=0?0:t>=1?1:t
const smooth=t=>{t=clamp(t);return t*t*(3-2*t)}
const between=(x,a,b)=>Number.isFinite(x)&&x>=a&&x<=b

export function bankSettings(rule){
  if(!rule||Array.isArray(rule)||typeof rule!=='object')throw RangeError('Invalid river banks')
  const {strength=1,gravel=15,cut=1.15,scour=.78}=rule
  if(!between(strength,0,1)||!between(gravel,0,32)||!between(cut,0,4)||!between(scour,0,.9))
    throw RangeError('Invalid river banks')
  return {strength,gravel,cut,scour}
}

// Estimate the curvature of the river over more than one channel
// width. Short fluctuations in the shoreline should not swap the two
// banks. At a local minimum in X the inside of the bend is on the +X
// side. Let the deposition trail the bend a little way downstream.
export function riverBanks({seed,drainage},centre){
  const {width,lakeWidth,lakeLength,banks:{strength,gravel,cut,scour}}=drainage
  const span=Math.max(18,Math.min(144,width*1.74))
  const step=span*.25
  const memory=Array.from({length:256},()=>({i:NaN,b:NaN,turn:0}))
  function station(i,b){
    const sample=memory[(i+b*71)&255]
    if(sample.i===i&&sample.b===b)return sample.turn
    const at=d=>centre(i*step+span*(d-.22),b)
    const mean=d=>(at(d-.34)+at(d+.34)+1.6*at(d))/3.6
    const first=mean(-1),middle=mean(0),last=mean(1)
    const tangent=(last-first)/span*.5
    const curve=(first+last-2*middle)/span/(1+tangent*tangent)**1.5
    sample.i=i;sample.b=b
    return sample.turn=Math.sign(curve)*smooth((Math.abs(curve)-.029)/.268)
  }

  const edge=2*(6+gravel)
  function amount(row,line,bank){
    if(bank>=edge)return 0
    const {z,b,radius}=row
    // A lobe of the lake may cross the river. Keep the entire lake
    // and its own beaches clear of the river's banks.
    const river=b===0&&lakeWidth?smooth((Math.abs(z+.56*lakeLength)-.62*lakeLength)/span):1
    if(!river)return 0
    const t=z/step,i=Math.floor(t),f=t-i
    const a=station(i-1,b),p=station(i,b),q=station(i+1,b),d=station(i+2,b)
    // Cubic B-spline. The four non-negative weights sum to one.
    const turn=(a*(1-f)**3+p*(4-6*f*f+3*f**3)+q*(1+3*f+3*f*f-3*f**3)+d*f**3)/6
    const centreFade=smooth(Math.abs(line)/(.59*radius))
    const far=smooth(2*(1-bank/edge))
    return Math.sign(line)*turn*strength*river*centreFade*far
  }

  // A distance for ecology and gravel supply only. Plants take root
  // first in patches high on an old gravel ridge. Leave bare channels
  // in the hollows. Use the same lobes for loose stones and growth.
  const shelf=(bank,bar)=>bank/(1+bar*gravel/6)
  const bend=(x,z)=>noise(x/8.4,z/10.7,seed+469)
  const ridge=(bank,patch)=>.5+.5*Math.cos(bank*2.75+5.1*patch)
  function shore(x,z,bank,bar){
    if(bank<=0||bar===0)return bank
    if(bar<0)return bank*(1-2.17*bar)
    const u=shelf(bank,bar)
    if(u>6.7)return u
    const patch=bend(x,z)
    const braid=ridge(bank,patch)-.5
    const furrow=noise(x/1.91,z/2.23,seed+470)
    const contour=u+bar*(3.44*patch+1.21*braid+1.95*furrow)
    const growth=6.7*smooth((contour-1.85)/3.42)
    return u+(growth-u)*bar*smooth((6.7-u)/1.5)*smooth(bank/2.7)
  }
  function terrace(x,z,bank,bar,height,spacing){
    if(bar<0){
      // Along a cut bank soften occasional breaks in the lip. Small
      // slumps die away before the mesh becomes too coarse for them.
      const split=noise(x/2.9,z/4.7,seed+466)
      const ledge=1+.74*noise(x/4.9,z/5.8,seed+465)
      const slump=spacing<1.6?noise(x/1.46,z/1.17,seed+467)*clamp(1.6/spacing-1):0
      const rise=ledge+.38*slump
      const lip=Math.max(.1,.54+.81*split+.36*slump)
      const face=smooth((bank-lip)/Math.max(.71,1.27*ledge+.58*split))
      const toe=.12*smooth(bank/.87)
      return height-cut*bar*rise*(toe+.88*face)*smooth((19-bank)/12)
    }
    // The low ridges follow the beach. Retain a shallow slope through
    // the waterline and feather into the meadow.
    const u=shelf(bank,bar),w=smooth((10-u)/5)
    if(!w)return height
    const broad=bend(x,z)
    const ridges=.12*ridge(bank,broad)*clamp(2.26/spacing-1)
    const level=.021*bank+smooth(bank/1.67)*(.089+ridges+.13*broad)
    return height+(level-height)*w*bar
  }
  function omitted(bar,step){
    if(bar>0)return step>1.13?.12*bar:0
    return step>.8?-bar*cut:0
  }
  return {edge,amount,shore,terrace,scour,omitted}
}
