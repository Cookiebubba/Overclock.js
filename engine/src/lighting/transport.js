// Sample uniformly in solid angle, independent of world-up. A stable
// direction set keeps the diffuse estimate repeatable across light changes.
export function directions(count){
  if(!Number.isInteger(count)||count<1||count>512)throw RangeError('Invalid ray count')
  return Array.from({length:count},(_,i)=>{
    const y=1-(2*i+1)/count,r=Math.sqrt(1-y*y),a=i*Math.PI*(3-Math.sqrt(5))
    return [r*Math.cos(a),y,r*Math.sin(a)]
  })
}

function blocked(origin,dir,limit,actors){
  for(const [x,y,z,r] of actors??[]){
    const u=x-origin[0],v=y-origin[1],w=z-origin[2]
    const t=Math.max(0,Math.min(limit,u*dir[0]+v*dir[1]+w*dir[2]))
    if((u-t*dir[0])**2+(v-t*dir[1])**2+(w-t*dir[2])**2<r*r)return true
  }
  return false
}

function bounce(field,rgb,p,n,a,rayCount,lights,stats,env){
  const origin=[p[0]+n[0]*.024,p[1]+n[1]*.024,p[2]+n[2]*.024]
  if(env){
    const {direction:d,sun,sky,actors}=env
    let cosine=n[0]*d[0]+n[1]*d[1]+n[2]*d[2]
    if(cosine>0){
      stats.shadows++
      if(blocked(origin,d,32,actors)||field.trace(origin,d,32,true))cosine=0
    }
    const diffuse=(1+n[1])*.5*env.openness
    for(let k=0;k<3;k++)rgb[k]+=a[k]*(sun[k]*Math.max(0,cosine)/Math.PI+sky[k]*diffuse)/rayCount
  }
  for(const {position:l,radiance:c,range} of lights){
    const x=l[0]-origin[0],y=l[1]-origin[1],z=l[2]-origin[2]
    const r2=x*x+y*y+z*z,q=r2/(range*range)
    const facing=x*n[0]+y*n[1]+z*n[2]
    if(facing<=0||q>=1||r2<1e-6)continue
    const distance=Math.sqrt(r2)
    stats.shadows++
    const dir=[x/distance,y/distance,z/distance]
    if(blocked(origin,dir,distance,env?.actors)||field.trace(origin,dir,distance,true))continue
    const flux=facing/distance*(1-q*q)**2/(Math.PI*Math.max(.09,r2)*rayCount)
    for(let k=0;k<3;k++)rgb[k]+=a[k]*c[k]*flux
  }
}

export function indirect(field,point,rays,lights,stats){
  const rgb=[0,0,0]
  if(field.sample(...point)<=.02)return null
  if(!lights.length)return rgb
  for(const dir of rays){
    stats.rays++
    const hit=field.trace(point,dir,9)
    if(!hit)continue
    stats.hits++
    const {point:p,normal:n,albedo:a}=hit
    bounce(field,rgb,p,n,a,rays.length,lights,stats)
  }
  return rgb
}

export const volumeSize=[7,3,7],pitch=2,farPitch=10
const [w,h,d]=volumeSize
const count=w*h*d
const cells=Array.from({length:count},(_,i)=>[i%w-3,Math.floor(i/w)%h-1,Math.floor(i/(w*h))-3])
const order=cells.map((_,i)=>i).sort((a,b)=>Math.hypot(...cells[a])-Math.hypot(...cells[b]))
const rays=directions(24)
export const probeCell=(point,spacing=pitch)=>point.map(v=>Math.round(v/spacing))
// Worker-local cache. Only immutable geometry and a constant ray sequence
// are eligible. Keep hit order and precision for the exact same sum.
function surfaceRays(field,point,stats,spacing,moments){
  if(field.sample(...point)<=.02)return null
  const data=new Float64Array(9*rays.length)
  let used=0,sky=0
  const counts=new Uint8Array(6)
  for(const dir of rays){
    stats.rays++
    const h=field.trace(point,dir,spacing===pitch?9:28)
    if(moments){
      const [x,y,z]=dir.map(Math.abs)
      const axis=x>=y&&x>=z?0:y>=z?1:2
      const face=2*axis+Number(dir[axis]<0)
      const depth=Math.min(1,(h?.distance??Infinity)/(2*spacing))
      counts[face]++
      moments[2*face]+=depth
      moments[2*face+1]+=depth*depth
      if(!h)sky+=Math.max(0,dir[1])
    }
    if(!h)continue
    stats.hits++
    data.set(h.point,used)
    data.set(h.normal,used+3)
    data.set(h.albedo,used+6)
    used+=9
  }
  if(moments)for(let j=0;j<12;j++)moments[j]/=counts[j>>1]||1
  return {data:used===data.length?data:data.slice(0,used),openness:sky*4/rays.length,byteLength:used*8}
}

function relight(field,surface,lights,stats,env){
  if(!surface)return null
  const {data,openness}=surface
  const rgb=env?env.sky.map(v=>v*openness*.25):[0,0,0]
  const sky=env&&{...env,openness}
  for(let i=0;i<data.length;i+=9){
    bounce(field,rgb,data.subarray(i,i+3),data.subarray(i+3,i+6),data.subarray(i+6,i+9),
      rays.length,lights,stats,sky)
  }
  return rgb
}

export function probeLattice(field,{reuse=true,spacing=pitch}={}){
  let surfaces=new Array(count),cacheBytes=0
  let last,values=new Uint8Array(count*4),next=0
  let moments=new Float32Array(count*12)
  function update(cell,lights,budget=4,env){
    if(!Number.isInteger(budget)||budget<1||budget>count)throw RangeError('Invalid probe budget')
    if(!last||last.some((n,i)=>n!==cell[i])){
      const previous=values,old=surfaces,depth=moments
      moments=new Float32Array(count*12)
      surfaces=new Array(count)
      cacheBytes=0
      values=new Uint8Array(previous.length)
      if(last)for(let i=0;i<count;i++){
        const [x,y,z]=cells[i].map((n,j)=>n+cell[j]-last[j])
        if(Math.abs(x)>3||Math.abs(y)>1||Math.abs(z)>3)continue
        const from=4*(x+3+w*(y+1+h*(z+3)))
        surfaces[i]=old[from/4]
        cacheBytes+=surfaces[i]?.byteLength??0
        values.set(previous.subarray(from,from+4),4*i)
        moments.set(depth.subarray(3*from,3*from+12),12*i)
      }
      last=cell.slice()
      next=0
    }
    const stats={rays:0,hits:0,shadows:0,reusedRays:0}
    for(let j=0;j<budget;j++){
      const i=order[next]
      next=(next+1)%count
      const p=cells[i].map((n,k)=>(n+cell[k])*spacing)
      let rgb
      if(!env&&(!reuse||!lights.length))rgb=indirect(field,p,rays,lights,stats)
      else{
        if(surfaces[i]===undefined||!reuse){
          cacheBytes-=surfaces[i]?.byteLength??0
          surfaces[i]=surfaceRays(field,p,stats,spacing,moments.subarray(12*i,12*i+12).fill(0))
          cacheBytes+=surfaces[i]?.byteLength??0
        }else if(surfaces[i])stats.reusedRays+=rays.length
        rgb=relight(field,surfaces[i],lights,stats,env)
      }
      for(let k=0;k<3;k++){
        const j=i*4+k,prior=values[j]
        const target=rgb?Math.round(255*Math.sqrt(Math.min(1,rgb[k]))):0
        values[j]=env&&values[i*4+3]&&Math.abs(prior-target)>1?Math.round(prior*.38+target*.62):target
      }
      values[i*4+3]=rgb?255:0
    }
    stats.cacheBytes=cacheBytes
    return {cell,values:values.slice(),stats,moments:env?Uint8Array.from(moments,v=>Math.round(255*v)):undefined}
  }
  return {update}
}
