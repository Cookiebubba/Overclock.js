import {crownProfile} from './crown-profile.js'
import {BufferAttribute,BufferGeometry,Vector3} from "../node_modules/three/build/three.webgpu.js"

// A detached bough or a spray of needles must survive as a whole. Use
// index connectivity, not a height cut through the triangles. Keep UV
// seams separate. The anchor is the vertex closest to the stem.
export function islands(g){
  const p=g.attributes.position,index=g.index
  const root=new Int32Array(p.count),n=index?.count??p.count
  for(let i=0;i<p.count;i++)root[i]=i
  function find(i){
    while(root[i]!==i)i=root[i]=root[root[i]]
    return i
  }
  const vertex=i=>index?index.getX(i):i
  if(n%3||g.drawRange.start!==0||g.drawRange.count<n)throw RangeError('Expected complete crown triangles')
  for(let i=0;i<n;i+=3){
    const k=find(vertex(i))
    root[find(vertex(i+1))]=k
    root[find(vertex(i+2))]=k
  }
  const groups=new Map()
  for(let i=0;i<p.count;i++){
    const k=find(i)
    let part=groups.get(k)
    if(!part)groups.set(k,part={near:Infinity,far:-1,ids:[]})
    const r=p.getX(i)**2+p.getZ(i)**2
    if(r<part.near){part.near=r;part.start=i}
    if(r>part.far){part.far=r;part.end=i}
    part.ids.push(i)
  }
  return groups.values()
}

// The lower boundary varies around the stem. A hanging spray can be
// well below the branch it grows on. Associate it with the nearest
// support in the detailed mesh, including for the coarsest tree.
function attachments(levels,h){
  const bands=new Map(),keys=new Map()
  const step=h*.09
  function analyse(part,limb){
    const g=part.geometry,p=g.attributes.position
    const key=new Float32Array(p.count)
    for(const {start,end,ids} of islands(g)){
      const x=p.getX(start),y=p.getY(start),z=p.getZ(start)
      const a=Math.atan2(p.getX(end),p.getZ(end))
      let level=y/h+.039*Math.cos(a)+.023*Math.sin(a*3)
      if(limb){
        for(const i of ids){
          const k=Math.floor(p.getY(i)/step)
          if(!bands.has(k))bands.set(k,[])
          bands.get(k).push({x:p.getX(i),y:p.getY(i),z:p.getZ(i),level})
        }
      }else{
        const k=Math.floor(y/step)
        let d=step*step
        for(let j=k-1;j<=k+1;j++){
          const row=bands.get(j)
          if(!row)continue
          for(const q of row){
            const dd=(q.x-x)**2+(q.y-y)**2+(q.z-z)**2
            if(dd<d){level=q.level;d=dd}
          }
        }
      }
      for(const i of ids)key[i]=level
    }
    keys.set(g,key)
  }
  for(const p of levels[0])if(p.branch)analyse(p,true)
  for(const level of levels)for(const p of level)
    if((p.branch||p.crown)&&!keys.has(p.geometry))analyse(p,false)
  return keys
}

// Keep the unused vertices out of the silhouette bounds and lighting
// field. Copy raw texture coordinates, colours and other packed channels.
function prune(source,key,lift){
  if(!key)return source
  const ids=new Int32Array(key.length)
  let count=0
  for(let i=0;i<key.length;i++)ids[i]=key[i]>=lift?count++:-1
  if(!count)return null
  if(count===key.length)return source
  const g=new BufferGeometry()
  g.name=source.name
  if(source.index){
    const index=[]
    for(let i=0;i<source.index.count;i++){
      const k=ids[source.index.getX(i)]
      if(k>=0)index.push(k)
    }
    g.setIndex(index)
  }
  for(const [name,a] of Object.entries(source.attributes)){
    const size=a.itemSize
    const out=new a.array.constructor(count*size)
    const stride=a.isInterleavedBufferAttribute?a.data.stride:size
    const offset=a.isInterleavedBufferAttribute?a.offset:0
    for(let i=0;i<ids.length;i++)if(ids[i]>=0)
      for(let j=0;j<size;j++)out[ids[i]*size+j]=a.array[i*stride+offset+j]
    g.setAttribute(name,new BufferAttribute(out,size,a.normalized))
  }
  return g
}

// Keep the wood. Strip entire disconnected sprays on the windward
// side with ragged openings across the whorls. Sample in the original
// crown, so replacement sheets can differ in size and vertex order.
function windLoss(g,h,bare){
  const p=g.attributes.position,key=new Uint8Array(p.count)
  for(const {ids} of islands(g)){
    let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity,z1=-Infinity
    for(const i of ids){
      const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
      x0=Math.min(x0,x);y0=Math.min(y0,y);z0=Math.min(z0,z)
      x1=Math.max(x1,x);y1=Math.max(y1,y);z1=Math.max(z1,z)
    }
    const x=(x0+x1)/h*.5,y=(y0+y1)/h*.5,z=(z0+z1)/h*.5
    const front=-z/Math.sqrt(.022**2+x*x+z*z)
    const margin=.22*Math.sin(17*y-6*x+.72)+.15*Math.sin(42*y+21*x+3.61)+.098*Math.sin(85*y+48*z+32*x)
    if(y>.04&&y<.87&&.46*front+margin>.93-bare)continue
    for(const i of ids)key[i]=1
  }
  return prune(g,key,1)
}

// In tree space +Z points downwind. The leader bends and then
// straightens. Branches shorten on the windward side and extend to
// leeward. A soft centre keeps the deformation invertible even at the
// strongest setting. Apply the same field to wood and needle sheets.
function sweepCrown({lean,flag,curl},h,p,n,t){
  const v=new Vector3(),core=h*.054
  for(let i=0;i<p.count;i++){
    const y=p.getY(i)
    if(y<=0)continue
    const z=p.getZ(i),r=Math.sqrt(z*z+core*core)
    const s=Math.min(y/h,1),a=Math.min(1,3*s)
    const bend=s*s*(3-2*s),b=6*s*(1-s)
    const turn=2.5*Math.PI*s
    const spread=flag*a*a*(3-2*a),w=z*z/r
    p.setXYZ(i,p.getX(i)+h*curl*bend*Math.sin(turn),y,z+h*lean*bend+spread*w)
    // J has rows [1,dx,0], [0,1,0], [0,dy,dz]. The derivative
    // of z*z/r is bounded by 1.089, so dz stays positive.
    const dx=curl*(b*Math.sin(turn)+bend*2.5*Math.PI*Math.cos(turn))
    const dy=lean*b+flag*18*a*(1-a)*w/h
    const dz=1+spread*z/r*(1+core*core/(r*r))
    if(n){
      v.fromBufferAttribute(n,i)
      v.set(v.x,v.y-dx*v.x-dy*v.z/dz,v.z/dz).normalize()
      n.setXYZ(i,v.x,v.y,v.z)
    }
    if(t){
      v.fromBufferAttribute(t,i)
      v.set(v.x+dx*v.y,v.y,dy*v.y+dz*v.z).normalize()
      t.setXYZ(i,v.x,v.y,v.z)
    }
  }
}

// Let the upper boughs settle away from the leader. Twist about Y
// through the same band to vary which branches face out. Apply this
// field to every part and level before fitting sprays or distant views.
function shapeTip({drop,turn},h,p,n,t){
  const core=.005*h,blend=.003*h,cap=.2*h,angle=turn*2*Math.PI
  const v=new Vector3()
  for(let i=0;i<p.count;i++){
    const y=p.getY(i)
    if(y<=.55*h)continue
    const u=Math.min(1,(y/h-.55)/.3),w=u*u*(3-2*u),dw=6*u*(1-u)/(.3*h)
    const x=p.getX(i),z=p.getZ(i),r=Math.hypot(x,z)
    // Start flat at the stem, and bound the fall even on wide trees.
    // Since dw <= 5/h and reach < .2h, dy/dY stays above .35.
    const d=Math.max(0,r-core),den=d+blend+d*d/cap,reach=d*d/den
    const c=Math.cos(w*angle),s=Math.sin(w*angle)
    p.setXYZ(i,c*x+s*z,y-drop*w*reach,c*z-s*x)
    // In the rotated frame the twist adds (z,0,-x) times the
    // angular derivative. Transform normals by the inverse transpose.
    const slope=r>core?-drop*w*d*(d+2*blend)/(den*den*r):0
    const dy=1-drop*dw*reach,da=angle*dw
    if(n){
      v.fromBufferAttribute(n,i)
      const ny=(v.y-da*(z*v.x-x*v.z))/dy
      const nx=v.x-ny*slope*x,nz=v.z-ny*slope*z
      v.set(c*nx+s*nz,ny,c*nz-s*nx).normalize()
      n.setXYZ(i,v.x,v.y,v.z)
    }
    if(t){
      v.fromBufferAttribute(t,i)
      const tx=v.x+da*z*v.y,tz=v.z-da*x*v.y
      const ty=dy*v.y+slope*(x*v.x+z*v.z)
      v.set(c*tx+s*tz,ty,c*tz-s*tx).normalize()
      t.setXYZ(i,v.x,v.y,v.z)
    }
  }
}

function shape(source,h,{spread,taper,tip,sweep}){
  if(spread===1&&!taper&&!tip&&!sweep)return source
  const g=new BufferGeometry()
  g.name=source.name
  if(source.index)g.setIndex(source.index)
  g.setDrawRange(source.drawRange.start,source.drawRange.count)
  for(const [name,a] of Object.entries(source.attributes))g.setAttribute(name,a)
  const {position,normal,tangent}=source.attributes
  const copy=(name,a)=>{
    if(!a)return
    const array=new Float32Array(a.itemSize*a.count)
    const out=new BufferAttribute(array,a.itemSize)
    for(let i=0;i<a.count;i++)for(let j=0;j<a.itemSize;j++)out.setComponent(i,j,a.getComponent(i,j))
    g.setAttribute(name,out)
    return out
  }
  const p=copy('position',position),n=copy('normal',normal),t=copy('tangent',tangent)
  const core=h*.016,blend=core*.36,v=new Vector3()
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i),r=Math.hypot(x,z)
    if(r<=core)continue
    // An unchanged heart with a smooth transition to the new spread.
    // Taper only the upper half, by the same function at every level.
    const u=Math.min(1,Math.max(0,2*y/h-1))
    const scale=spread*(1-taper*u*u*(3-2*u))
    const d=r-core,s=d*d/(d+blend)
    const hoop=1+(scale-1)*s/r
    const radial=1+(scale-1)*(1-(blend/(d+blend))**2)
    const shear=-12*spread*taper*u*(1-u)*s/h
    p.setXYZ(i,x*hoop,y,z*hoop)
    // In the radial, tangential, vertical frame the Jacobian has one
    // off-diagonal entry. Tangents take J, normals its inverse transpose.
    const a=x/r,b=z/r
    if(n){
      v.fromBufferAttribute(n,i)
      const nr=(v.x*a+v.z*b)/radial,nt=(v.z*a-v.x*b)/hoop
      v.set(nr*a-nt*b,v.y-nr*shear,nr*b+nt*a).normalize()
      n.setXYZ(i,v.x,v.y,v.z)
    }
    if(t){
      v.fromBufferAttribute(t,i)
      const tr=(v.x*a+v.z*b)*radial+v.y*shear,tt=(v.z*a-v.x*b)*hoop
      v.set(tr*a-tt*b,v.y,tr*b+tt*a).normalize()
      t.setXYZ(i,v.x,v.y,v.z)
    }
  }
  if(tip)shapeTip(tip,h,p,n,t)
  if(sweep)sweepCrown(sweep,h,p,n,t)
  return g
}

// Work in model space after baking transforms and before building any
// lighting, instances or distant views. Share materials across forms.
export function crownForms(model){
  const {height,levels}=model
  if(!(height>0&&Number.isFinite(height)))throw RangeError('Invalid crown height')
  let keys
  return (id,profile)=>{
    const form=crownProfile(profile),{lift}=form
    if(lift)keys??=attachments(levels,height)
    const parts=levels.map(level=>level.flatMap(p=>{
      let g=lift?prune(p.geometry,keys.get(p.geometry),lift):p.geometry
      if(g&&form.sweep?.bare&&(p.crown||p.material?.alphaTest>0)&&!p.stem&&!p.branch)
        g=windLoss(g,height,form.sweep.bare)
      return g?[{...p,geometry:shape(g,height,form)}]:[]
    }))
    return {...model,id,levels:parts}
  }
}

// Some models include flat-ground roots as independent tubes. Remove
// only connected pieces wholly below the selected height. Lower the
// submerged skirt so the ground can fall away on one side of the stem.
export function stemFoot(source,{cut,depth,stain=0}){
  if(!Number.isFinite(cut)||cut<=0||!Number.isFinite(depth)||depth<=0||
     !Number.isFinite(stain)||stain<0||stain>1)
    throw RangeError('Invalid stem foot')
  const p=source.attributes.position,keep=new Uint8Array(p.count)
  let low=0
  for(const {ids} of islands(source)){
    if(!ids.some(i=>p.getY(i)>cut))continue
    for(const i of ids){
      low=Math.min(low,p.getY(i))
      keep[i]=1
    }
  }
  const stem=prune(source,keep,1)
  if(!stem||low>=0)throw Error('Expected a stem reaching below the soil')
  if(low<=-depth&&!stain)return stem
  const g=stem===source?source.clone():stem
  const a=g.attributes.position
  g.boundingBox=g.boundingSphere=null
  if(low>-depth)for(let i=0;i<a.count;i++)if(a.getY(i)<0)a.setY(i,a.getY(i)*-depth/low)
  if(stain){
    const colour=new BufferAttribute(new Float32Array(a.count*3),3)
    for(let i=0;i<a.count;i++){
      const x=a.getX(i),z=a.getZ(i)
      const damp=Math.min(1,Math.max(0,1-a.getY(i)/(cut*1.9)+.18*Math.sin(9*x+5*z)))
      const q=stain*damp*damp*(3-2*damp)
      colour.setXYZ(i,1-q,1-q*.93,Math.max(0,1-q*1.04))
    }
    g.setAttribute('color',colour)
  }
  return g
}
