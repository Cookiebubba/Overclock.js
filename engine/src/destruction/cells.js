// Closed convex cells. Faces wind outwards and remember what lies across
// them. A common face carries load, a common point or edge never does.
import {randomStream} from './materials.js'

const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]]
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
const face=(side,...points)=>({side,points})

function block(x,X,y,Y,d){
  const a=[x,y,-d],b=[X,y,-d],c=[X,Y,-d],e=[x,Y,-d]
  const f=[x,y,d],g=[X,y,d],h=[X,Y,d],i=[x,Y,d]
  return [face('left',a,f,i,e),face('right',b,c,h,g),face('base',a,b,g,f),
    face('top',e,i,h,c),face('back',e,c,b,a),face('front',f,g,h,i)]
}

// Cut by the perpendicular bisector of two sites. The new face is a loop
// of the cut edges, sorted in the plane without transcendental functions.
function clip(faces,n,k,id){
  const next=[],rim=[]
  for(const f of faces){
    const out=[],p=f.points
    let a=p[p.length-1],da=dot(a,n)-k
    for(const b of p){
      const db=dot(b,n)-k
      if((da>0)!==(db>0)){
        const t=da/(da-db),v=[a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1]),a[2]+t*(b[2]-a[2])]
        const found=rim.find(r=>Math.abs(v[0]-r[0])+Math.abs(v[1]-r[1])+Math.abs(v[2]-r[2])<1e-9)
        out.push(found??v)
        if(!found)rim.push(v)
      }
      if(db<=0)out.push(b)
      a=b;da=db
    }
    if(out.length>=3)next.push({side:f.side,points:out})
  }
  if(rim.length>=3){
    const centre=[0,0,0]
    for(const p of rim)for(let j=0;j<3;j++)centre[j]+=p[j]/rim.length
    const u=sub(rim[0],centre),v=cross(n,u)
    const order=rim.map(p=>{const r=sub(p,centre),x=dot(r,u),y=dot(r,v);return {p,x,y,half:y<0||y===0&&x<0?1:0}})
    order.sort((a,b)=>a.half-b.half||a.y*b.x-a.x*b.y)
    next.push({side:id,points:order.map(e=>e.p)})
  }
  return next
}

export function cell(id,faces){
  // Integrate signed tetrahedra about a nearby point to keep slivers
  // accurate. The very same hull goes to physics and to the painter.
  const sum=[0,0,0],lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity]
  const origin=faces[0].points[0],links=[],sides=[]
  let total=0
  for(const {points,side} of faces){
    if(typeof side==='number')links.push(side)
    else if(side!=='joint')sides.push(side)
    for(const p of points)for(let j=0;j<3;j++){
      lo[j]=Math.min(lo[j],p[j]);hi[j]=Math.max(hi[j],p[j])
    }
    const a=sub(points[0],origin)
    for(let i=2;i<points.length;i++){
      const b=sub(points[i-1],origin),c=sub(points[i],origin),volume=dot(a,cross(b,c))
      total+=volume
      for(let j=0;j<3;j++)sum[j]+=volume*(a[j]+b[j]+c[j])
    }
  }
  const at=sum.map((s,j)=>origin[j]+s/(4*total))
  return {id,faces,at,lo,hi,volume:total/6,links,sides}
}

// Fit courses with a half brick at alternate ends. Include only positive
// overlaps between courses so that the support graph interlocks.
function courses({material:{pitch,limit},size:[w,h,d]}){
  let nx=Math.max(1,Math.round(w/pitch)),ny=Math.max(1,Math.round(h/(pitch*.38)))
  const scale=Math.max(1,Math.sqrt((nx+.5)*ny/limit))
  nx=Math.max(1,Math.floor(nx/scale));ny=Math.max(1,Math.floor(ny/scale))
  nx=Math.min(nx,limit)
  ny=Math.min(ny,Math.floor((limit+.5)/(nx+.5)))
  const cells=[],join=(a,b)=>{a.links.push(b.id);b.links.push(a.id)}
  let below=[]
  for(let row=0;row<ny;row++){
    const y=h*(row/ny-.5),Y=h*((row+1)/ny-.5),odd=row%2,here=[]
    for(let i=0;i<nx+odd;i++){
      const x=w*(Math.max(0,i-odd*.5)/nx-.5),X=w*(Math.min(nx,i+1-odd*.5)/nx-.5)
      const faces=block(x,X,y,Y,d/2)
      for(const [j,inside] of [i,i<nx+odd-1,row,row<ny-1].entries())if(inside)faces[j].side='joint'
      const c=cell(cells.length,faces)
      if(i)join(c,here[i-1])
      for(let j=Math.max(0,i-1);j<=i+1;j++){
        const b=below[j]
        if(b&&b.hi[0]>x&&b.lo[0]<X)join(c,b)
      }
      cells.push(c);here.push(c)
    }
    below=here
  }
  return cells
}

// Anisotropic 3D Voronoi. Stretch space back along the grain for long
// splinters. In a thick block sites also lie deep inside the material.
function aggregate({material:{pitch,limit,pattern},size,seed}){
  const rng=randomStream(seed),stretch=pattern==='grain'?[5.8,.63,1]:[1,1,1]
  const dims=size.map((s,j)=>s/stretch[j]),[w,h,d]=dims
  const counts=p=>dims.map(s=>Math.max(1,Math.round(s/p)))
  let scale=pitch,grid=counts(scale)
  while(grid[0]*grid[1]*grid[2]>limit){
    scale*=1.05;grid=counts(scale)
  }
  const sites=[]
  for(let i=0;i<grid[0]*grid[1]*grid[2];i++){
    let index=i
    sites.push(grid.map((n,j)=>{
      const t=index%n
      index=Math.floor(index/n)
      return ((t+.12+.76*rng())/n-.5)*dims[j]
    }))
  }
  // Each grid box contains a site. Every point in the solid is within a
  // box diagonal of at least one site. Thus two sites more than twice a
  // diagonal apart can never share a face. Visit only this neighbourhood.
  const [nx,ny,nz]=grid,step=dims.map((s,i)=>s/grid[i])
  const diameter2=4*dot(step,step)
  const [rx,ry,rz]=step.map(s=>Math.ceil(Math.sqrt(diameter2)/s))
  return sites.map((a,id)=>{
    let faces=block(-w/2,w/2,-h/2,h/2,d/2)
    // Clip near sites first. If the furthest corner is nearer than the
    // bisector, the entire remaining cell is on this side of the plane.
    const order=[]
    const ix=id%nx,iy=Math.floor(id/nx)%ny,iz=Math.floor(id/(nx*ny))
    for(let k=Math.max(0,iz-rz);k<=Math.min(nz-1,iz+rz);k++){
      for(let j=Math.max(0,iy-ry);j<=Math.min(ny-1,iy+ry);j++){
        for(let l=Math.max(0,ix-rx);l<=Math.min(nx-1,ix+rx);l++){
          const i=(k*ny+j)*nx+l
          if(i===id)continue
          const b=sites[i],x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2],d2=x*x+y*y+z*z
          if(d2<=diameter2)order.push({i,d2})
        }
      }
    }
    order.sort((a,b)=>a.d2-b.d2)
    let radius2=Infinity
    for(const {i,d2} of order){
      if(d2>4*radius2)break
      const n=sub(sites[i],a),k=dot(n,a)+d2/2
      if(!faces.some(f=>f.points.some(p=>dot(p,n)>k)))continue
      faces=clip(faces,n,k,i)
      radius2=0
      for(const f of faces)for(const p of f.points){
        const r=sub(p,a)
        radius2=Math.max(radius2,dot(r,r))
      }
    }
    if(pattern==='grain')for(const p of new Set(faces.flatMap(f=>f.points)))for(let j=0;j<3;j++)p[j]*=stretch[j]
    return cell(id,faces)
  })
}

// A hit starts a fan. Each spoke ends on the rim, including a spoke to
// every corner. Adjacent sectors reuse the exact same points on each
// irregular ring. The little wedges at the centre become grit first.
function radial({material:{pitch,limit},size:[w,h,d],seed},hit){
  if(!hit)return [cell(0,block(-w/2,w/2,-h/2,h/2,d/2))]
  const rng=randomStream(seed),edge=['base','right','top','left']
  const centre=[w,h].map((v,i)=>Math.min(.49*v,Math.max(-.49*v,hit[i])))
  const corners=[[-w/2,-h/2],[w/2,-h/2],[w/2,h/2],[-w/2,h/2]]
  const count=Math.min(limit,Math.max(4,Math.min(48,Math.round((w+h)/pitch))))
  const nx=Math.min(Math.floor(count/2)-1,Math.max(1,Math.round(count*.5*w/(w+h))))
  const rim=[],sides=[]
  for(let j=0;j<4;j++){
    const a=corners[j],b=corners[(j+1)%4],n=j%2?Math.floor(count/2)-nx:nx
    for(let i=0;i<n;i++){
      const t=(i+(i?.64*(rng()-.5):0))/n
      rim.push(a.map((v,k)=>v+(b[k]-v)*t));sides.push(edge[j])
    }
  }
  const n=rim.length,rings=Math.min(16,Math.floor(limit/n),Math.max(1,Math.round((w+h)/4/pitch)+1)),cells=[]
  let inner
  for(let row=0;row<rings;row++){
    const outer=rim.map(p=>{
      const t=(row+1+.66*(rng()-.5))/rings
      return row===rings-1?p:centre.map((v,k)=>v+(p[k]-v)*t*t)
    })
    for(let i=0;i<n;i++){
      const j=(i+1)%n,id=cells.length
      const polygon=row?[inner[i],outer[i],outer[j],inner[j]]:[centre,outer[i],outer[j]]
      const front=polygon.map(p=>[...p,d/2]),back=polygon.map(p=>[...p,-d/2])
      const links=[row*n+(i+n-1)%n,row===rings-1?sides[i]:id+n,row*n+j,id-n]
      const faces=front.map((p,k)=>{
        const l=(k+1)%front.length
        return face(links[k],p,back[k],back[l],front[l])
      })
      cells.push(cell(id,[...faces,face('front',...front),face('back',...back.reverse())]))
    }
    inner=outer
  }
  return cells
}

export function cookCells(plan,hit){
  if(plan.material.pattern==='radial')return radial(plan,hit)
  return plan.material.pattern==='courses'?courses(plan):aggregate(plan)
}
