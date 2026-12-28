// One shared analytic SDF. Transfer only center, orthonormal frame,
// half extents and diffuse reflectance. Matrices are column-major.
const stride=18
export function appendBox(rows,m,albedo,round=false){
  if(m.length!==16||!m.every(Number.isFinite)||m[3]||m[7]||m[11]||m[15]!==1||
     albedo.length<3||!albedo.slice(0,3).every(v=>Number.isFinite(v)&&v>=0&&v<=1))return false
  const basis=[]
  for(let i=0;i<12;i+=4){
    const d=Math.hypot(m[i],m[i+1],m[i+2])
    if(d<1e-6)return false
    const x=m[i]/d,y=m[i+1]/d,z=m[i+2]/d
    for(let j=0;j<basis.length;j+=4)
      if(Math.abs(x*basis[j]+y*basis[j+1]+z*basis[j+2])>1e-6)return false
    basis.push(x,y,z,d*.5)
  }
  // Negative first extent tags the inscribed cylinder of a regular prism.
  if(round)basis[3]=-(basis[11]=Math.min(basis[3],basis[11])*Math.cos(Math.PI/12))
  rows.push(m[12],m[13],m[14],...basis,albedo[0],albedo[1],albedo[2])
  return true
}

function distance(t,i,x,y,z){
  const u=x*t[i+3]+y*t[i+4]+z*t[i+5],v=x*t[i+11]+y*t[i+12]+z*t[i+13]
  const round=t[i+6]<0
  const a=round?Math.sqrt(u*u+v*v)+t[i+6]:Math.abs(u)-t[i+6]
  const b=Math.abs(x*t[i+7]+y*t[i+8]+z*t[i+9])-t[i+10]
  const c=round?-Infinity:Math.abs(v)-t[i+14]
  const q=Math.max(a,b,c)
  if(q<=0)return q
  return Math.sqrt(Math.max(a,0)**2+Math.max(b,0)**2+Math.max(c,0)**2)
}

// Numeric keys avoid string allocation in the marching loop. A hash
// collision can only add candidates. Test the actual field in all cases.
const cell=3,reach=1.5
const key=(x,y,z)=>(x*131072+y)*131072+z
const index=x=>Math.floor(x/cell)
export function boxField(t){
  if(!(t instanceof Float32Array)||t.length%stride||!t.every(Number.isFinite))
    throw Error('Invalid box table')
  const bins=new Map(),large=[]
  for(let i=0;i<t.length;i+=stride){
    const low=[],high=[]
    let count=1
    for(let axis=0;axis<3;axis++){
      let extent=reach
      for(let j=i+3;j<i+15;j+=4)extent+=Math.abs(t[j+axis]*t[j+3])
      const c=t[i+axis]
      if(Math.abs(c)+extent>1e6)throw RangeError('Field outside local coordinates')
      low.push(index(c-extent))
      high.push(index(c+extent))
      count*=high[axis]-low[axis]+1
    }
    if(count>512){large.push(i);continue}
    for(let z=low[2];z<=high[2];z++)for(let y=low[1];y<=high[1];y++)
      for(let x=low[0];x<=high[0];x++){
        const id=key(x,y,z)
        let list=bins.get(id)
        if(!list){list=[];bins.set(id,list)}
        list.push(i)
      }
  }
  let nearest=-1
  function sample(x,y,z){
    nearest=-1
    let d=reach
    const list=bins.get(key(index(x),index(y),index(z)))
    for(let pass=0;pass<2;pass++){
      const candidates=pass?large:list
      if(!candidates)continue
      for(let j=0;j<candidates.length;j++){
        const i=candidates[j],a=x-t[i],b=y-t[i+1],c=z-t[i+2]
        const v=distance(t,i,a,b,c)
        if(v<d){d=v;nearest=i}
      }
    }
    return d
  }
  // Inputs are a unit direction and world-space limit. A shadow ray
  // conservatively treats an exhausted step budget as occluded.
  function trace(origin,dir,limit,shadow=false){
    let s=0
    for(let step=0;step<48;step++){
      if(s>=limit)return null
      const x=origin[0]+s*dir[0],y=origin[1]+s*dir[1],z=origin[2]+s*dir[2]
      const d=sample(x,y,z)
      if(d>.006){s+=d;continue}
      if(shadow)return true
      const i=nearest
      let best=-Infinity,normal
      for(let j=i+3;j<i+15;j+=4){
        if(t[i+6]<0&&j!==i+7)continue
        const v=(x-t[i])*t[j]+(y-t[i+1])*t[j+1]+(z-t[i+2])*t[j+2]
        const side=Math.abs(v)-t[j+3]
        if(side>best){
          const sign=v<0?-1:1
          best=side;normal=[sign*t[j],sign*t[j+1],sign*t[j+2]]
        }
      }
      if(t[i+6]<0){
        const p=[x-t[i],y-t[i+1],z-t[i+2]]
        const axial=p.reduce((s,v,k)=>s+v*normal[k],0)
        const radial=p.map((v,k)=>v-axial*normal[k]),r=Math.hypot(...radial)
        if(r+t[i+6]>best&&r>0)normal=radial.map(v=>v/r)
      }
      return {point:[x,y,z],normal,albedo:[t[i+15],t[i+16],t[i+17]],distance:s}
    }
    return shadow?true:null
  }
  return {sample,trace,stats:{boxes:t.length/stride,bytes:t.byteLength,cells:bins.size,large:large.length}}
}
