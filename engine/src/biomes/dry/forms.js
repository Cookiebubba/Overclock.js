import {noise,hash} from '../../landscape/noise.js'

export function ramp(lo,hi,x){
  const t=Math.max(0,Math.min(1,(x-lo)/(hi-lo)))
  return t*t*(3-2*t)
}
export const mix=(a,b,t)=>a+(b-a)*t

// A transverse dune has a long convex rise, an abrupt change in slope at
// its crest and a lee face near the sand's angle of repose. At the toe,
// turn the lee face into a short concave apron tangent to the plain.
export function sandSection(u,h,run,rim=0){
  if(u<=-run)return 0
  // Turn through the peak over a handspan or two. Match both heights
  // and both tangents so the line of light can cross the terrain grid.
  if(Math.abs(u)<rim){
    const t=(u+rim)/(2*rim),a=1-rim/run
    const y0=h*a*a,y1=h-.608*rim
    const m0=4*rim*h*a/run,m1=-1.216*rim
    return mix(y0,y1,t*t*(3-2*t))+t*(1-t)*((1-t)*m0-t*m1)
  }
  if(u<0){const t=1+u/run;return h*t*t}
  const y=h-.608*u,r=h*.16
  return y>=r?y:y<=-r?0:(y+r)*(y+r)/(4*r)
}

// Rows follow separate curves. A high windward flank can bury part of a
// neighbour, leaving isolated horns when the sand supply runs low.
function dunes(seed,wavelength,dx,dz){
  const shift=hash(seed,11,42)/4294967296
  return (x,z,supply)=>{
    const u=(dx*x+dz*z)/wavelength+shift,v=(dx*z-dz*x)/wavelength
    const row=Math.floor(u+.5)
    let y=0
    for(let i=row-1;i<=row+1;i++){
      const s=seed+Math.imul(i,53)
      const bend=.34*noise(v*.74,8.36,s)+.11*noise(v*2.15,2.43,s+1)
        +.034*noise(v*5.2,4.17,s+2)+.006*noise(v*13,6.7,s+3)
      const along=u-i-bend
      if(along>.41||along< -1.15)continue
      const feed=ramp(-.57,.42,noise(v*.91,3.81,s+4)+.33*noise(v*2.1,8.42,s+5)+supply)
      const height=.018+.147*feed
      const value=sandSection(along,height,.36+.59*feed,Math.min(.24/wavelength,.02*height))
      // Smooth just the intersection of two slopes, leaving the rim sharp.
      const overlap=Math.max(0,Math.min(y,value,.022-Math.abs(y-value)))
      y=Math.max(y,value)+(y>0&&value>0?overlap*overlap/.088:0)
    }
    return wavelength*y
  }
}

export function duneField({seed,wind,spacing,relief}){
  const [dx,dz]=wind
  const large=dunes(seed,spacing,dx,dz)
  const small=dunes(seed+718,spacing*.39,.8*dx-.6*dz,.6*dx+.8*dz)
  return (x,z,out)=>{
    const regional=noise(x/1680+1.1,z/1680+8.4,seed+7)
    // Sand collects in the low country. A rocky range interrupts the
    // wind, thinning the sand at its foot and exposing the bare flanks.
    const basin=Math.abs(noise(x/3040,z/2180,seed+91))
    const lift=ramp(.173,.54,basin+.054*noise(x/414,z/367,seed+92))
    let ridge=0
    if(lift>0){
      let u=x/511,v=z/399,amp=144
      for(let j=0;j<7;j++){
        const r=1-1.34*Math.abs(noise(u,v,seed+94+j))
        ridge+=r*r*amp
        const a=u
        u=(u*.8-v*.6)*2.04+3.41
        v=(v*.8+a*.6)*2.04-4.37
        amp*=.476
      }
    }
    const supply=.49*noise(x/440,z/440,seed+9)+.31*regional-.5*lift
    const h=large(x,z,supply),s=small(x,z,.12-supply)
    const toe=1-ramp(.008,.071,h/spacing)
    const sand=h+toe*s*.59
    out.rock=ramp(.012,.31,lift)
    out.sand=1-out.rock
    out.height=relief*(sand*out.sand+regional*41+noise(x/266,z/266,seed+11)*6+lift*(124+ridge))
    out.bed=toe*(1-ramp(.05,1.1,s))*out.sand
    out.grass=0
  }
}
