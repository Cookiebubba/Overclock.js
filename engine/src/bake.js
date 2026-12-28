import { layoutKey,staticLayout } from './signature.js'

// A cache entry is portable between Node and browser. Revision includes the
// sampling kernel. Geometry edits that leave placements unchanged can still
// change the occupancy field through local collider dimensions or orientation.
export function describeBake(map,manifest){
  const bounds=map.bounds
  if(!Array.isArray(bounds)||bounds.length!==4||!bounds.every(Number.isFinite)) return null
  const [x0,x1,z0,z1]=bounds
  if(x0>=x1 || z0>=z1) return null
  map=staticLayout(map,manifest)
  const shapes=[...new Set((map.placements??[]).map(p=>p.piece))].sort()
    .map(id=>[id,manifest.pieces?.[id]?.colliders??[]])
  const key='ward3-'+layoutKey(map)+'-'+layoutKey({placements:shapes})
  const extent=[x1-x0+4,28,z1-z0+4]
  const size=extent.map(n=>Math.min(144,Math.ceil(n/.75)))
  return {key,min:[x0-2,-3,z0-2],extent,size}
}

const cache=new Map()
const cap=(x,n)=>Math.max(0,Math.min(n-1,x))
const byte=v=>Math.round(Math.min(1,Math.max(0,v))*255)
function voxelize(map,manifest,{size,min},spacing){
  const [w,h,d]=size,[dx,dy,dz]=spacing,[x0,y0,z0]=min
  const solid=new Uint8Array(w*h*d)
  const [l,r,t,b]=map.bounds
  const heights=map.ground?.heights
  if(heights?.length && heights[0]?.length) {
    const rows=heights.length-1,cols=heights[0].length-1
    for(let z=0;z<d;z++) for(let x=0;x<w;x++){
      const i=cap(Math.round((x0+(x+.5)*dx-l)*cols/(r-l)),cols+1)
      const j=cap(Math.round((z0+(z+.5)*dz-t)*rows/(b-t)),rows+1)
      const yMax=Math.min(h,Math.round((heights[j][i]-y0)/dy))
      for(let y=0;y<yMax;y++) solid[x+w*(y+z*h)]=1
    }
  }
  for(const p of map.placements??[]){
    const scale=p.scale??1,angle=p.rotY??0
    const [sx,sy,sz]=Array.isArray(scale)?scale:[scale,scale,scale]
    if(!(sx && sy && sz)) continue
    const c=Math.cos(angle),s=Math.sin(angle)
    for(const box of manifest.pieces?.[p.piece]?.colliders??[]){
      if(!box.center || !box.size) continue
      const [a,k,q]=box.center,[u,v,j]=box.size
      const cx=p.pos[0]+a*sx*c+q*sz*s,cz=p.pos[2]+q*sz*c-a*sx*s,cy=p.pos[1]+k*sy
      const ca=Math.cos(box.rotY??0),sa=Math.sin(box.rotY??0)
      const radius=Math.hypot(u,j)*.5*Math.max(Math.abs(sx),Math.abs(sz))
      const xa=cap(Math.floor((cx-radius-x0)/dx),w),xb=cap(Math.floor((cx+radius-x0)/dx),w)
      const za=cap(Math.floor((cz-radius-z0)/dz),d),zb=cap(Math.floor((cz+radius-z0)/dz),d)
      const ya=Math.max(0,Math.floor((cy-Math.abs(v*sy)*.5-y0)/dy))
      const yb=Math.min(h-1,Math.floor((cy+Math.abs(v*sy)*.5-y0)/dy))
      for(let z=za;z<=zb;z++) for(let x=xa;x<=xb;x++){
        const ax=x0+(x+.5)*dx-cx,az=z0+(z+.5)*dz-cz
        const localX=(c*ax-s*az)/sx,localZ=(s*ax+c*az)/sz
        if(Math.abs(ca*localX-sa*localZ)>u*.5+.16 ||
           Math.abs(sa*localX+ca*localZ)>j*.5+.16) continue
        for(let y=ya;y<=yb;y++) solid[x+w*(y+h*z)]=1
      }
    }
  }
  return solid
}

// Precompute DDA sample offsets once. Sixteen equal-solid-angle directions
// estimate open sky and proximity, the final ray follows the engine sun.
function kernel(spacing){
  return Array.from({length:17},(_,i)=>{
    const phi=i*2.39996323,y=(i+.5)/16,r=Math.sqrt(Math.max(0,1-y*y))
    const direction=i===16?[-.56,.6,.57]:[Math.cos(phi)*r,y,Math.sin(phi)*r]
    const samples=[]
    for(const distance of [.78,1.42,2.25,3.2,4.6,6.4,8.5,11.5,15.5,21]){
      const [x,y,z]=direction.map((v,k)=>Math.round(v*distance/spacing[k]))
      if(x||y||z) samples.push({x,y,z,weight:Math.exp(-distance*.47)})
    }
    return samples
  })
}

export function bakeMap(map,manifest,desc=describeBake(map,manifest)){
  if(!desc) return null
  if(cache.has(desc.key)) return cache.get(desc.key)
  const [w,h,d]=desc.size
  const spacing=desc.extent.map((n,i)=>n/desc.size[i])
  const solid=voxelize(staticLayout(map,manifest),manifest,desc,spacing)
  const rays=kernel(spacing)
  const data=new Uint8Array(4*w*h*d)
  for(let z=0;z<d;z++) for(let y=0;y<h;y++) for(let x=0;x<w;x++){
    const idx=x+w*(y+h*z)
    const inside=solid[idx]
    let sky=16,near=0,sun=1
    for(let i=0;i<rays.length;i++){
      const line=rays[i]
      for(let j=0;j<line.length;j++){
        const p=line[j],a=x+p.x,b=y+p.y,c=z+p.z
        if(a<0||a>=w||b>=h||c<0||c>=d) break
        if(!solid[a+w*(b+h*c)]) continue
        if(i===16) sun=0
        else {sky--;near+=p.weight}
        break
      }
    }
    data[idx*4]=byte(.18+.82*sky/16)
    data[idx*4+1]=sun*255
    data[idx*4+3]=byte(1-near/17-inside*.085)
  }
  const [dx,dy,dz]=spacing,[x0,y0,z0]=desc.min
  for(const light of map.lights??[]){
    if(!Array.isArray(light.pos)) continue
    const [a,b,c]=light.pos,r=Math.max(.01,light.radius??5)*1.3
    const power=Math.max(0,light.intensity??10)*.4
    for(let z=Math.max(0,Math.floor((c-r-z0)/dz));z<Math.min(d,(c+r-z0)/dz);z++)
    for(let y=Math.max(0,Math.floor((b-r-y0)/dy));y<Math.min(h,(b+r-y0)/dy);y++)
    for(let x=Math.max(0,Math.floor((a-r-x0)/dx));x<Math.min(w,(a+r-x0)/dx);x++){
      const dist2=(x0+(x+.5)*dx-a)**2+(y0+(y+.5)*dy-b)**2+(z0+(z+.5)*dz-c)**2
      if(dist2>=r*r) continue
      const idx=x+w*(y+h*z)
      const energy=power*(1-dist2/(r*r))**2/(1.25+dist2)
      data[idx*4+2]=Math.min(255,data[idx*4+2]+byte(energy*(.7+.3*data[idx*4+3]/255)))
    }
  }
  if(cache.size>=2) cache.delete(cache.keys().next().value)
  cache.set(desc.key,data)
  return data
}

export function compatible(desc,saved){
  return !!(desc && saved && saved.key===desc.key && ['size','min','extent'].every(k=>
    Array.isArray(saved[k]) && saved[k].length===3 && saved[k].every((v,i)=>v===desc[k][i])))
}
