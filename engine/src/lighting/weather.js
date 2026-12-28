// World distances in metres. An offset moves the weather, not the
// observer. Applying the same state twice never advances a simulation.
export function cloudSettings(input){
  if(input==null||input==='off')return null
  if(input==='on')input={}
  if(typeof input!=='object'||Array.isArray(input))throw RangeError('Use cloudlayer=on, off or cloud settings')
  const {coverage=.45,base=1150,depth=1550,offset=[0,0],seed=239}=input
  for(const key of Object.keys(input))
    if(!['coverage','base','depth','offset','seed'].includes(key))throw RangeError('Unknown cloud setting '+key)
  if(!Number.isFinite(coverage)||coverage<0||coverage>1||!Number.isFinite(base)||base<300||base>6000||
     !Number.isFinite(depth)||depth<200||depth>4000||!Array.isArray(offset)||offset.length!==2||
     ![...offset].every(Number.isFinite)||!Number.isSafeInteger(seed)||seed<0||seed>0xffffffff)
    throw RangeError('Invalid cloud coverage, altitude, depth, offset or seed')
  return {coverage,base,depth,offset:[...offset],seed}
}

// A tile of large formations. Red is moisture, green sets the potential
// height of the rising columns. The small scale texture only shapes edges
// and individual cells inside the banks. Repeat after 32 km in X and Z.
export const weatherSpan=32000
export function weatherMap(seed){
  const size=64
  const values=new Float32Array(2*size*size)
  const smooth=t=>t*t*(3-2*t)
  const mix=(a,b,w)=>a+(b-a)*w
  for(const [n,weight] of [[4,.48],[8,.31],[16,.15],[32,.06]]){
    const cell=Float32Array.from({length:2*n*n},()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296))
    for(let y=0;y<size;y++)for(let x=0;x<size;x++){
      const u=x*n/size,v=y*n/size,i=Math.floor(u),j=Math.floor(v)
      const a=smooth(u-i),b=smooth(v-j)
      for(let c=0;c<2;c++){
        const at=(p,q)=>cell[2*((p%n)+n*(q%n))+c]
        const row=k=>mix(at(i,k),at(i+1,k),a)
        values[2*(x+size*y)+c]+=weight*mix(row(j),row(j+1),b)
      }
    }
  }
  return {size,data:Uint8Array.from(values,x=>Math.round(x*255))}
}

// Project onto a square perpendicular to the sun. Two points on a
// sunlight ray share UV even at very low sun. No division by sun elevation.
export const shadowSpan=2048
export function sunPlane([x,y,z],eye){
  const h=Math.hypot(x,z)
  const right=h<1e-12?[1,0,0]:[z/h,0,-x/h]
  const up=[y*right[2],z*right[0]-x*right[2],-y*right[0]]
  function row(v){
    const offset=v.reduce((a,b,i)=>a-b*eye[i],0)
    return [...v.map(c=>c/shadowSpan),.5+offset/shadowSpan]
  }
  return {right,up,u:row(right),v:row(up)}
}
