// A fictional sky with a stable bright end. Changing the limiting
// magnitude adds fainter stars without rerolling the bright ones.
// Rough log-linear density inspired by counts near naked-eye limits.
// https://cosmicreflections.skythisweek.info/2020/02/29/counting-stars/
export function starSettings(input){
  if(input==null||input==='off')return null
  if(input==='on')input={}
  if(typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>
    !['seed','latitude','south','brightness','limit'].includes(k)))throw RangeError('Invalid star settings')
  const {seed=1,latitude=45,south=90,brightness=1,limit=6.5}=input
  if(!Number.isSafeInteger(seed)||seed<0||seed>0xffffffff||
    ![latitude,south,brightness,limit].every(Number.isFinite)||Math.abs(latitude)>90||Math.abs(south)>360||
    brightness<0||brightness>10||limit<1||limit>7)throw RangeError('Invalid star settings')
  return {seed,latitude,south,brightness,limit}
}

// Coordinates relative to the polar axis of the solar orbit. Projecting
// the solar vector onto the equator gives the hour angle, even at night.
// Return three orthogonal rows for world -> sky directions.
export function starFrame({latitude,south}){
  const lat=latitude*Math.PI/180,az=south*Math.PI/180
  const a=-Math.cos(lat)*Math.cos(az),b=Math.sin(lat),c=-Math.cos(lat)*Math.sin(az)
  const rows=[0,0,0,0,0,0,a,b,c]
  return (x,y,z)=>{
    const u=x*a+y*b+z*c
    x-=a*u;y-=b*u;z-=c*u
    const d=Math.hypot(x,y,z)
    if(d<1e-6){
      x=b*Math.cos(az);y=Math.cos(lat);z=b*Math.sin(az)
    }else{x/=d;y/=d;z/=d}
    rows[0]=x;rows[1]=y;rows[2]=z
    rows[3]=b*z-c*y;rows[4]=c*x-a*z;rows[5]=a*y-b*x
    return rows
  }
}

// Cartesian bins have no pole or wrap seam. A star is in every bin
// touched by its widest filter. Directions remain full precision.
export const grid=32,pad=.014
export const bin=v=>Math.max(0,Math.min(grid-1,Math.floor((v+1)*grid*.5)))
export function starField({seed,limit}){
  let state=seed
  const random=()=>((state=Math.imul(1664525,state)+1013904223>>>0)/2**32)
  const count=Math.floor(6*10**(.484*limit))
  const points=new Float32Array(count*4)
  const bins=new Array(grid**3)
  const angle=random()*2*Math.PI,ca=Math.cos(angle),sa=Math.sin(angle)
  const tilt=1.08,ct=Math.cos(tilt),st=Math.sin(tilt)
  let entries=0
  for(let i=0;i<count;i++){
    const mag=Math.log10((i+1.35)/6)/.484
    const t=2*Math.PI*random()
    // A concentration of stars around a tilted galactic plane.
    const v=random()<.35?(random()+random()+random()-1.5)*.36:random()*2-1
    const r=Math.sqrt(1-v*v)
    const u=Math.cos(t)*r,w=Math.sin(t)*r
    const x=ca*u-sa*(w*ct-v*st),y=sa*u+ca*(w*ct-v*st),z=w*st+v*ct
    // Compress the bright end for the same reason as the solar disc.
    points.set([x,y,z,10**(-.32*mag)],4*i)
    for(let k=bin(z-pad);k<=bin(z+pad);k++)
      for(let j=bin(y-pad);j<=bin(y+pad);j++)
        for(let l=bin(x-pad);l<=bin(x+pad);l++){
          const index=(k*grid+j)*grid+l
          ;(bins[index]??=[]).push(i)
          entries++
        }
  }
  return {bins,points,count,entries}
}
