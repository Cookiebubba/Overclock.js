// The same mesh again somewhere else. In many model files every chair of a
// room has corners of its own, saved where that chair stands, so nothing says
// that there are thirty-two of one kind. Here that is found out, and one form
// serves them all: a level is built in half the time and takes half the memory,
// and what is to be cut into pieces is cut once.
//
// What is found goes by the order in which it is asked for, and by nothing
// else, so it is the same on every machine. Only +, -, *, / and roots.

// Fewer triangles than that are made as quickly as they are found. And of
// meshes that are alike so far (a thousand squares) only so many are kept.
const FEW=24,KEPT=48,LOOKED=384
// So far off may a corner be: that part of the length, as numbers are, or half
// a millimetre, as model files are rounded, unless it is a very small thing.
const OFF=1e-4,NEAR=5e-4,SMALL=5e-3

// Gives find(points, triangles, {what, any, unit}): {like, at, turn, size},
// where `like` is what was given as `what` for the first mesh that is the same,
// and this one is that times size, turned, and moved by at; or null if it is
// the first. any: of any size, not only as large. unit: how many metres 1 is.
export function createTwins(){
  const kinds=new Map()
  return (points,triangles,{what,any=false,key='',unit=1})=>{
    if(!triangles||triangles.length<FEW*3||points.length<12)return null
    // A few hundred of the numbers tell most apart.
    let a=points.length
    for(let i=0,step=triangles.length/LOOKED|0||1;i<triangles.length;i+=step){a=Math.imul(a^triangles[i],0x5bd1e995);a^=a>>>13}
    const kind=`${key} ${points.length} ${triangles.length} ${a}`
    if(!kinds.has(kind))kinds.set(kind,[])
    const all=kinds.get(kind)
    for(const first of all){
      const found=equal(first.triangles,triangles)&&between(first,points,any,NEAR/unit)
      if(found)return {like:first.what,...found}
    }
    if(all.length<KEPT)all.push({points,triangles,what,...far(points)})
    return null
  }
}

function equal(a,b){
  if(a!==b)for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false
  return true
}
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const from=(p,i,j)=>[p[i*3]-p[j*3],p[i*3+1]-p[j*3+1],p[i*3+2]-p[j*3+2]]

// Two corners that lie far from the first one, not on one line with it.
function far(p){
  const x=p[0],y=p[1],z=p[2]
  let j=0,l=0,long=0,wide=0
  for(let i=3;i<p.length;i+=3){const a=p[i]-x,b=p[i+1]-y,c=p[i+2]-z,s=a*a+b*b+c*c;if(s>long){long=s;j=i/3}}
  if(!(long>0))return {long:0}
  const [u,v,w]=from(p,j,0)
  for(let i=3;i<p.length;i+=3){
    const a=p[i]-x,b=p[i+1]-y,c=p[i+2]-z,e=v*c-w*b,f=w*a-u*c,g=u*b-v*a,s=e*e+f*f+g*g
    if(s>wide){wide=s;l=i/3}
  }
  return {j,l,long:Math.sqrt(long),wide:Math.sqrt(wide/long)}
}
// Three directions at right angles: to the one, towards the other, and across.
function axes(p,j,l){
  const x=from(p,j,0),k=Math.sqrt(dot(x,x))
  if(!(k>0))return null
  for(let i=0;i<3;i++)x[i]/=k
  const y=from(p,l,0),d=dot(x,y);for(let i=0;i<3;i++)y[i]-=x[i]*d
  const w=Math.sqrt(dot(y,y))
  if(!(w>1e-6*k))return null
  for(let i=0;i<3;i++)y[i]/=w
  return {x,y,z:cross(x,y),k}
}
function between({points:a,j,l,long,wide},b,any,near){
  if(!long||!(wide>1e-3*long))return null
  const A=axes(a,j,l),B=axes(b,j,l)
  if(!A||!B)return null
  let k=B.k/A.k
  const off=Math.max(OFF*long*k,Math.min(near,SMALL*long*k))
  if(!any&&Math.abs(k-1)*long>off*4||!(k>.01&&k<100))return null
  if(!any)k=1
  // Row by row what turns the one into the other, as three corners have it.
  let m=[0,1,2].map(r=>[0,1,2].map(c=>B.x[r]*A.x[c]+B.y[r]*A.y[c]+B.z[r]*A.z[c])),at=[0,1,2].map(r=>b[r]-k*dot(m[r],a))
  // Each of the three may be off itself: turned, moved and enlarged by a little
  // more it is as all corners have it. Then all have to be right.
  put(m,at,k)
  if(!sums(a,b,(off*6)**2))return null
  const n=a.length/3,[sx,sy,sz,mx,my,mz]=SUM.subarray(0,6).map(v=>v/n),[,,,,,,ax,ay,az,bx,by,bz,tx,ty,tz,same]=SUM
  // All seen from their middle.
  const xx=ax-n*mx*mx,yy=ay-n*my*my,zz=az-n*mz*mz,yz=bx-n*my*mz,zx=by-n*mz*mx,xy=bz-n*mx*my
  const w=solve([[yy+zz,-xy,-zx],[-xy,zz+xx,-yz],[-zx,-yz,xx+yy]],[n*(my*sz-mz*sy)-tx,n*(mz*sx-mx*sz)-ty,n*(mx*sy-my*sx)-tz])
  if(!w)return null
  const grow=any?1-(same-n*(mx*sx+my*sy+mz*sz))/(xx+yy+zz):1,u=Math.sqrt(1+dot(w,w)/4),t=rows([...w.map(v=>v/2/u),1/u]),mid=[mx,my,mz]
  m=t.map(r=>[0,1,2].map(c=>r[0]*m[0][c]+r[1]*m[1][c]+r[2]*m[2][c]));k*=grow
  at=at.map((v,i)=>v+mid[i]-[sx,sy,sz][i]-grow*dot(t[i],mid))
  put(m,at,k)
  return fits(a,b,off*off)?{size:k,at,turn:turnOf(m)}:null
}
// The two loops over all corners, small and alone, so that they are compiled
// soon. P: what turns and moves the one onto the other. SUM: how far off that
// is, where they are, and what tells how it is to be turned.
const P=new Float64Array(12),SUM=new Float64Array(16)
function put(m,at,k){for(let i=0;i<3;i++){for(let j=0;j<3;j++)P[i*4+j]=k*m[i][j];P[i*4+3]=at[i]}}
function fits(a,b,most){
  const xx=P[0],xy=P[1],xz=P[2],p=P[3],yx=P[4],yy=P[5],yz=P[6],q=P[7],zx=P[8],zy=P[9],zz=P[10],s=P[11]
  for(let i=0;i<a.length;i+=3){
    const x=a[i],y=a[i+1],z=a[i+2],dx=xx*x+xy*y+xz*z+p-b[i],dy=yx*x+yy*y+yz*z+q-b[i+1],dz=zx*x+zy*y+zz*z+s-b[i+2]
    if(!(dx*dx+dy*dy+dz*dz<=most))return false
  }
  return true
}
function sums(a,b,most){
  const xx=P[0],xy=P[1],xz=P[2],p=P[3],yx=P[4],yy=P[5],yz=P[6],q=P[7],zx=P[8],zy=P[9],zz=P[10],s=P[11]
  SUM.fill(0)
  for(let i=0;i<a.length;i+=3){
    const x=a[i],y=a[i+1],z=a[i+2],X=xx*x+xy*y+xz*z,Y=yx*x+yy*y+yz*z,Z=zx*x+zy*y+zz*z,dx=X+p-b[i],dy=Y+q-b[i+1],dz=Z+s-b[i+2]
    if(!(dx*dx+dy*dy+dz*dz<=most))return false
    SUM[0]+=dx;SUM[1]+=dy;SUM[2]+=dz;SUM[3]+=X;SUM[4]+=Y;SUM[5]+=Z
    SUM[6]+=X*X;SUM[7]+=Y*Y;SUM[8]+=Z*Z;SUM[9]+=Y*Z;SUM[10]+=Z*X;SUM[11]+=X*Y
    SUM[12]+=Y*dz-Z*dy;SUM[13]+=Z*dx-X*dz;SUM[14]+=X*dy-Y*dx;SUM[15]+=X*dx+Y*dy+Z*dz
  }
  return true
}
function solve([a,b,c],r){
  const u=cross(b,c),d=dot(a,u)
  if(!(Math.abs(d)>0))return null
  const v=cross(c,a),w=cross(a,b)
  return [0,1,2].map(i=>(u[i]*r[0]+v[i]*r[1]+w[i]*r[2])/d)
}
const rows=([x,y,z,w])=>[[1-2*(y*y+z*z),2*(x*y-w*z),2*(x*z+w*y)],[2*(x*y+w*z),1-2*(x*x+z*z),2*(y*z-w*x)],[2*(x*z-w*y),2*(y*z+w*x),1-2*(x*x+y*y)]]
// The turn of three rows.
function turnOf([[a,b,c],[d,e,f],[g,h,i]]){
  const t=a+e+i
  if(t>0){const s=Math.sqrt(t+1)*2;return [(h-f)/s,(c-g)/s,(d-b)/s,s/4]}
  if(a>e&&a>i){const s=Math.sqrt(1+a-e-i)*2;return [s/4,(b+d)/s,(c+g)/s,(h-f)/s]}
  if(e>i){const s=Math.sqrt(1+e-a-i)*2;return [(b+d)/s,s/4,(f+h)/s,(c-g)/s]}
  const s=Math.sqrt(1+i-a-e)*2;return [(c+g)/s,(f+h)/s,s/4,(d-b)/s]
}
