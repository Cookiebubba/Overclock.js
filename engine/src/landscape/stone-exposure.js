import {hash,noise} from './noise.js'

const ramp=(a,b,x)=>{
  const u=Math.max(0,Math.min(1,(x-a)/(b-a)))
  return u*u*(3-2*u)
}

// A proxy for time on a stable, exposed surface. River gravel turns
// over. Fresh moraine and persistent ice are poor hosts. Vary at two
// scales so even within one older patch some blocks remain clean.
export function stoneExposure(seed,x,z,width,aboveTrees,bank,snow,young){
  if(width<=.16||bank<=6||young)return 0
  const above=ramp(-178,82,aboveTrees)
  const dry=ramp(6,31,bank)*(1-ramp(.015,.16,snow))
  const field=noise(x/12,z/12,seed+712)
  const time=hash(Math.floor(x*64),Math.floor(z*64),seed+713)/4294967296
  const size=ramp(.16,.92,width)**.42
  const age=ramp(.08,.8,time+.51*field)*(.82+.18*time)
  return dry*size*(.21+.79*above)*age
}
