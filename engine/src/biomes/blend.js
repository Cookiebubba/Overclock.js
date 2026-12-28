import {noise} from '../landscape/noise.js'

const pair=a=>Array.isArray(a)&&a.length===2&&Number.isFinite(a[0])&&Number.isFinite(a[1])
const id=s=>typeof s==='string'&&/^[a-z][a-z0-9-]*$/.test(s)

// A weight for two neighbouring countries. All distances are world metres.
// Sample bends along the boundary, so each line parallel to direction
// crosses it only once. Changing the map extent cannot move the border.
export function biomeBlend(biome,seed=1){
  if(!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw RangeError('Invalid biome seed')
  if(id(biome))return {from:biome,to:biome,weight:()=>0}
  const {from,to,centre=[0,0],direction=[1,0],width=500,warp=width*.12}=biome??{}
  if(!id(from)||!id(to)||!pair(centre)||!pair(direction)||
     !(Number.isFinite(width)&&width>0&&Number.isFinite(warp)&&warp>=0))
    throw RangeError('Invalid biome transition')
  const [x0,z0]=centre,[a,b]=direction,length=Math.sqrt(a*a+b*b)
  if(!length||!Number.isFinite(length))throw RangeError('Invalid biome direction')
  const dx=a/length,dz=b/length
  function weight(x,z){
    const u=x-x0,v=z-z0
    const l=(v*dx-u*dz)/width
    const offset=warp*(noise(l,.37,seed+373)+.25*noise(3.1*l,5.3,seed+374))
    const t=.5+(u*dx+v*dz+offset)/width
    return t<=0?0:t>=1?1:t*t*(3-2*t)
  }
  return {from,to,weight}
}
