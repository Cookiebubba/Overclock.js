// Distances in kilometres. Integrate density between concentric spherical
// shells, including the slant path from each sample towards the key light.
const earth=6371
const shell=[0,.25,.75,1.5,2.5,4,6,9,13,18,24,32,43,57,75,96]
const beta=[.0058,.0135,.0331]
const aerosol=.007
function exit(r,mu,h){
  const b=r*mu
  return Math.sqrt(b*b+(earth+h-r)*(earth+h+r))-b
}

export function opticalDepth(mu,key){
  const ray=[0,0,0],mist=[0,0,0]
  let gas=0,dust=0
  for(let j=1;j<shell.length;j++){
    const h=(shell[j]+shell[j-1])/2
    const length=exit(earth,mu,shell[j])-exit(earth,mu,shell[j-1])
    const g=Math.exp(-h/8)*length,d=Math.exp(-h/1.2)*length
    let air=gas+g*.5,haze=dust+d*.5
    gas+=g
    dust+=d
    for(let k=j;k<shell.length;k++){
      const low=k===j?h:shell[k-1],mid=(low+shell[k])/2
      const span=exit(earth+h,key,shell[k])-exit(earth+h,key,low)
      air+=span*Math.exp(-mid/8)
      haze+=span*Math.exp(-mid/1.2)
    }
    for(let k=0;k<3;k++){
      const attenuation=Math.exp(-air*beta[k]-haze*aerosol*1.1)
      ray[k]+=g*beta[k]*attenuation
      mist[k]+=d*aerosol*attenuation
    }
  }
  return {ray,mist}
}

// Approximate clear daylight outside the volumetric dome. Use the same
// gas, fill, ambient and horizon terms as illuminate() in sky.js at two
// elevations. The rational curve tracks slant distance. The clamp keeps
// it bounded below the horizon, where the long haze column takes over.
function daylightSample(y){
  const {ray}=opticalDepth(y,.6)
  return ray.map((v,i)=>v*[1.32,1.34,1.44][i]+[.013,.016,.030][i]+[1,.92,.77][i]*.29*Math.exp(-7.2*y))
}
function fitDaylight(){
  const x=.2,y=.56,a=daylightSample(x),b=daylightSample(y)
  const offset=b.map((v,i)=>(y-x)*v/(a[i]-v)-x)
  const gain=a.map((v,i)=>v*(x+offset[i]))
  return {gain,offset,floor:.09}
}
export const daylightFit=fitDaylight()

// Periodic 3D density with a second independently sampled cellular field.
// Populate only on demand. Red carries large billows, green erodes edges.
export function cloudField(n=64){
  let state=14202
  const random=()=>((state=(Math.imul(1664525,state)+1013904223)>>>0)/4294967296)
  const smooth=t=>t*t*(3-2*t),mix=(a,b,f)=>a+(b-a)*f
  const sum=new Float32Array(n**3)
  for(let m=4;m<=n;m*=2){
    const s=Float32Array.from({length:m**3},random)
    const at=(x,y,z)=>s[x%m+m*(y%m+m*(z%m))]
    const strength=(4/m)**.91
    for(let z=0,i=0;z<n;z++)for(let y=0;y<n;y++)for(let x=0;x<n;x++,i++){
      const u=x*m/n,v=y*m/n,w=z*m/n
      const a=Math.floor(u),b=Math.floor(v),c=Math.floor(w)
      const f=smooth(u-a),g=smooth(v-b)
      const plane=k=>mix(mix(at(a,b,k),at(a+1,b,k),f),mix(at(a,b+1,k),at(a+1,b+1,k),f),g)
      sum[i]+=(mix(plane(c),plane(c+1),smooth(w-c))-.5)*strength
    }
  }
  const m=8
  const points=Float32Array.from({length:m*m*m*3},random)
  const data=new Uint8ClampedArray(4*sum.length)
  for(let z=0,i=0;z<n;z++)for(let y=0;y<n;y++)for(let x=0;x<n;x++,i++){
    const u=x*m/n,v=y*m/n,w=z*m/n
    const a=Math.floor(u),b=Math.floor(v),c=Math.floor(w)
    let best=4,second=4
    for(let k=c-1;k<=c+1;k++)for(let j=b-1;j<=b+1;j++)for(let h=a-1;h<=a+1;h++){
      const q=3*((h+m)%m+m*((j+m)%m+m*((k+m)%m)))
      const dist=(u-h-points[q])**2+(v-j-points[q+1])**2+(w-k-points[q+2])**2
      if(dist<best){second=best;best=dist}
      else if(dist<second)second=dist
    }
    data[i*4]=128+sum[i]*209
    data[i*4+1]=255*(1-Math.sqrt(best))
    // Distance from cell boundaries, for billows with rounded shoulders.
    data[i*4+2]=255*Math.min(1,1.86*(Math.sqrt(second)-Math.sqrt(best)))
    data[i*4+3]=255
  }
  return new Uint8Array(data.buffer)
}

// The sky and local smoke sample the same immutable 64-cubed tile.
// Consumers upload the bytes without taking ownership of the array.
let tile
export function cloudTile(){
  return tile??=cloudField(64)
}

export function domeSchedule(period=1.25){
  let mode,index=-1,rows=0,order=[0,1,2]
  return function advance(t,key,height){
    const tick=Math.floor(t/period)
    const fraction=t/period-tick
    const writes=[]
    const update=(slot,offset,start=0,end=height)=>{
      writes.push({slot:order[slot],time:(tick+offset)*period,start,end})
    }
    if(key!==mode||tick!==index){
      if(key===mode && tick===index+1){
        if(rows<height)update(2,1,rows)
        order=[order[1],order[2],order[0]]
      }else{
        update(0,0)
        update(1,1)
      }
      rows=0
      index=tick
      mode=key
    }
    const end=Math.ceil(height*fraction)
    if(end>rows){update(2,2,rows,end);rows=end}
    return {writes,current:order[0],next:order[1],fraction}
  }
}

// A live sky can change direction and cloud cover arbitrarily. Take one
// snapshot per update and build it outside the two visible slots. Any
// changes during that draw become a single request for the next capture.
export function liveDomeSchedule(strips=8){
  if(!Number.isInteger(strips)||strips<1)throw RangeError('Invalid sky strip count')
  const slots=strips===1?2:3
  let slot=-1,started=0,pending=false,part=0,completed=0,last=0
  function advance(now,dirty,batch=1,cut=false){
    if(!Number.isInteger(batch)||batch<1||batch>strips)throw RangeError('Invalid sky strip batch')
    // A new shot replaces both visible slots and drops unfinished
    // strips. Rebase the schedule even when the clock runs backwards.
    if(cut){
      started=last=now
      // Only a single completed capture guarantees that both
      // visible slots hold the same image.
      if(dirty||pending||part||completed>1){slot=-1;part=0;pending=true}
    }
    // Fast travel allows wider contiguous writes. Start closer to
    // publication if there is time, without shortening the fade.
    const frames=Math.ceil(strips/batch)
    const lead=batch===1?(strips-1)*16:Math.min(240,(frames-1)*Math.max(16,now-last))
    last=now
    pending||=dirty
    const elapsed=now-started
    const result={writes:[],blend:Math.min(1,Math.max(0,elapsed/280)),snapshot:false,publish:false}
    if(slot<0){
      if(!pending)return result
      result.fresh=true
      result.snapshot=true
      result.writes.push({slot:slots-1,start:0,end:1},{slot:0,start:0,end:1})
      pending=false
    }else{
      if(!part){
        if(!pending||elapsed<320-lead)return result
        result.snapshot=true
        pending=false
      }
      if(part<strips){
        const end=Math.min(strips,part+batch)
        result.writes.push({slot:(slot+1)%slots,start:part/strips,end:end/strips})
        part=end
      }
      if(part<strips||elapsed<320)return result
    }
    started=now
    part=0
    completed++
    slot=(slot+1)%slots
    return {...result,blend:0,publish:true,front:(slot+slots-1)%slots,back:slot}
  }
  return {advance,get busy(){return pending||part>0},stats:()=>({strips,completed,part,pending})}
}
