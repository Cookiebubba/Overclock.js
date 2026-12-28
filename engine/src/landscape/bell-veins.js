import {hash,noise} from './noise.js'

// Unwrap a five-lobed cup into an annulus. No seam across the welded
// last edge and no pinched derivatives at the base. UV (0,0) remains
// clear for twigs and the coarse levels, as in the other foliage maps.
export function bellUV(t,a){
  const r=.095+.361*t
  return [.5+r*Math.cos(a),.25+.5*r*Math.sin(a)]
}

// Three strips above the cup for a rolled blade, a stalk and a sepal.
export const evergreenUV=(t,u)=>[.19+.125*u,.552+.41*t]
export const glandUV=(t,u)=>[.5+.107*u,.552+.41*t]
export const sepalUV=(t,u)=>[.82+.127*u,.552+.41*t]

const ridge=(d,w)=>Math.max(0,1-Math.abs(d)/w)**2
const vein=(x,w)=>ridge(x-Math.round(x),w)

export function bellPigment(s,v,i,j,seed){
  const cloud=noise(13*s,21*v,seed)
  const streak=noise(41*s,75*v,seed+1)
  const pore=noise(108*s,207*v,seed+2)
  const grain=hash(i,j,seed+3)/4294967296-.5
  const satin=.146*cloud+.092*streak+.135*pore+.095*grain
  const relief=.66*streak+.332*pore+.128*grain
  if(v<.5){
    const x=s-.5,y=2*v-.5,r=Math.sqrt(x*x+y*y)
    if(r<.066||r>.489)return
    const t=Math.max(0,Math.min(1,(r-.095)/.361))
    const a=Math.atan2(y,x)*5/(2*Math.PI)+.023*cloud+.011*streak
    // Primary folds meet the lip at the sinuses. Fork the finer
    // vessels as the petals flare, with a pale area between them.
    const seam=vein(a+.5,.105)
    const rib=vein(a,.072)
    const forks=vein(7*a+.41*Math.sin(2*Math.PI*a)*t+.087*streak,.23)
    const cap=vein(15*a+.67*cloud+.24*streak,.22)
    const spots=Math.max(0,pore+.28*streak-.235)
    const shade=.77*seam+.29*rib+.22*forks+.12*cap+spots
    const rim=ridge(t-.95,.16)
    const base=.923+satin-.32*shade
    return [base+.065*rim,base-.46*shade-.23*rim,base+.087-.16*shade,
      relief-.82*Math.sqrt(seam)+.69*Math.sqrt(rib)+.37*forks-.58*spots]
  }
  if(v<.537||v>.98)return
  if(s>.044&&s<.336){
    const x=(s-.19)/.125
    const mid=ridge(x+.053*streak,.13)
    const lip=ridge(Math.abs(x)-.87,.092)
    const poreLine=vein(3.4*x+.22*cloud+.16*streak,.37)
    const base=.856+satin-.19*mid-.106*poreLine
    return [base+.155*lip,base+.027+.064*lip,base-.25*lip,relief-.59*mid+.58*lip+.27*poreLine]
  }
  if(s>.374&&s<.626){
    const fleck=Math.min(1,Math.max(0,5*(pore+.51*streak-.31)))
    const red=.763+.38*cloud+.237*streak+.57*fleck
    return [red,.424+.39*streak+.743*fleck,red-.33+.62*fleck,relief+1.43*fleck]
  }
  if(s>.676&&s<.964){
    const x=(s-.82)/.127
    const rib=vein(2.87*x+.26*streak,.32)
    const base=.825+1.39*satin+.112*rib
    return [base+.076,base-.139,base-.176,relief+.49*rib]
  }
}
