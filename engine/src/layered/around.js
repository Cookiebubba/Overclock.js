// Two things a layer may want to know about the shape it lies on that no
// single triangle says: how far the next sharp edge is, for paint that comes
// off at edges and dust that gathers in corners, and what is left of the shape
// once a thick layer has evened it out, for snow. Worked out once, for every
// place of a mesh.
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
const BASE=4294967296
export const sideOf=(a,b)=>a<b?a*BASE+b:b*BASE+a

// Sides of triangles where the shape bends by more than `bend` radians. tris:
// three places each. Returns {out,into}: sides that stick out and sides that
// point in, as sets of sideOf.
export function sharpSides(place,tris,bend=.52){
  const seen=new Map(),out=new Set(),into=new Set(),limit=Math.cos(bend)
  for(let t=0;t<tris.length;t+=3){
    const c=[tris[t],tris[t+1],tris[t+2]],n=cross(sub(place[c[1]],place[c[0]]),sub(place[c[2]],place[c[0]])),l=Math.hypot(...n)
    if(!(l>1e-14))continue
    const unit=n.map(v=>v/l)
    for(let k=0;k<3;k++){
      const a=c[k],b=c[(k+1)%3],o=c[(k+2)%3],key=sideOf(a,b),other=seen.get(key)
      if(!other){seen.set(key,{n:unit,o});continue}
      if(dot(unit,other.n)>limit)continue
      ;(dot(other.n,sub(place[o],place[a]))<0?out:into).add(key)
    }
  }
  return {out,into}
}

// Scans have fins: a few triangles back to back on the same places, that stick
// out of the rest. They say nothing about the shape, and which way it faces at
// their tips cannot be told. Returns the triangles without those, and `tips`:
// places that only they have, each with those next to it. What is a sheet with
// two faces all over stays as it is.
export function withoutFins(tris){
  const n=tris.length/3,by=new Map(),turn=new Int8Array(n),keys=new Array(n)
  for(let t=0;t<n;t++){
    const c=[tris[t*3],tris[t*3+1],tris[t*3+2]],s=[...c].sort((a,b)=>a-b),k=s.join()
    turn[t]=c[(c.indexOf(s[0])+1)%3]===s[1]?1:-1;keys[t]=k;by.set(k,(by.get(k)??0)+turn[t])
  }
  if(by.size===n)return {tris,tips:new Map()}
  // Of several that lie on one another one stays, unless they cancel out.
  const back=[],stays=[]
  for(let t=0;t<n;t++){
    const left=by.get(keys[t])
    if(left===0)back.push(t)
    else if(left*turn[t]>0){stays.push(t);by.set(keys[t],NaN)}
  }
  const solid=new Set(stays.flatMap(t=>[tris[t*3],tris[t*3+1],tris[t*3+2]])),up=new Map(),find=p=>{while(up.get(p)!==p)p=up.get(p);return p}
  for(const t of back)for(let k=0;k<3;k++){const p=tris[t*3+k];if(!up.has(p))up.set(p,p);if(k)up.set(find(p),find(tris[t*3]))}
  const size=new Map(),held=new Set()
  for(const t of back){const r=find(tris[t*3]);size.set(r,(size.get(r)??0)+1);for(let k=0;k<3;k++)if(solid.has(tris[t*3+k]))held.add(r)}
  const tips=new Map()
  for(const t of back){
    const r=find(tris[t*3])
    if(!held.has(r)||size.get(r)>16){stays.push(t);continue}
    for(let k=0;k<3;k++){const p=tris[t*3+k];if(!solid.has(p))tips.set(p,(tips.get(p)??new Set()).add(tris[t*3+(k+1)%3]).add(tris[t*3+(k+2)%3]))}
  }
  stays.sort((a,b)=>a-b)
  return {tris:Uint32Array.from(stays.flatMap(t=>[tris[t*3],tris[t*3+1],tris[t*3+2]])),tips}
}

// Who is next to whom: next[start[p]..start[p+1]] are the places beside p.
function beside(tris,n){
  const start=new Uint32Array(n+1)
  for(let t=0;t<tris.length;t++)start[tris[t]+1]+=2
  for(let i=0;i<n;i++)start[i+1]+=start[i]
  const at=start.slice(),next=new Uint32Array(start[n])
  for(let t=0;t<tris.length;t+=3)for(let k=0;k<3;k++){const a=tris[t+k];next[at[a]++]=tris[t+(k+1)%3];next[at[a]++]=tris[t+(k+2)%3]}
  return {start,next}
}
// Metres from every place to the nearest of some sides, by way of the mesh:
// each place takes over from its neighbours which side is nearest. between
// adds one half way between two others.
export function distances(place,tris,sides){
  const n=place.length,segments=Uint32Array.from([...sides].flatMap(k=>[Math.floor(k/BASE),k%BASE])),near=new Array(n).fill(-1),far=new Array(n).fill(Infinity),its={near,far,between(){near.push(-1);far.push(Infinity)}}
  if(!segments.length)return its
  const E=new Float64Array(segments.length*3)
  segments.forEach((p,i)=>{near[p]=i>>1;far[p]=0;E.set(place[p],i*3)})
  const from=(p,i)=>{
    const o=i*6,ax=E[o],ay=E[o+1],az=E[o+2],dx=E[o+3]-ax,dy=E[o+4]-ay,dz=E[o+5]-az,vx=place[p][0]-ax,vy=place[p][1]-ay,vz=place[p][2]-az,t=Math.min(1,Math.max(0,(vx*dx+vy*dy+vz*dz)/(dx*dx+dy*dy+dz*dz||1))),x=vx-dx*t,y=vy-dy*t,z=vz-dz*t
    return Math.sqrt(x*x+y*y+z*z)
  }
  // An edge is a chain of sides: from one of them go along it while that helps.
  // other[e]: the next end of a side that lies at the same place as the end e.
  const other=new Int32Array(segments.length),last=new Map()
  segments.forEach((p,e)=>{other[e]=last.get(p)??-1;last.set(p,e)})
  segments.forEach((p,e)=>{if(other[e]<0)other[e]=last.get(p)})
  const pull=(p,q)=>{
    if(near[q]<0||near[p]===near[q])return false
    let i=near[q],d=from(p,i)
    for(let was=-1;was!==i;){was=i;for(let e=was*2;e<was*2+2;e++)for(let o=other[e];o!==e;o=other[o]){const j=o>>1,f=j===i?d:from(p,j);if(f<d-1e-9){d=f;i=j}}}
    if(!(d<far[p]-1e-9))return false
    far[p]=d;near[p]=i
    return true
  }
  // Who has learnt something tells those beside it, the first one first.
  const {start,next}=beside(tris,n),line=new Uint32Array(n),waits=new Uint8Array(n)
  let head=0,count=0
  const tell=p=>{if(!waits[p]){waits[p]=1;line[(head+count++)%n]=p}}
  for(const p of last.keys())tell(p)
  while(count){const q=line[head];head=(head+1)%n;count--;waits[q]=0;for(let k=start[q];k<start[q+1];k++)if(pull(next[k],q))tell(next[k])}
  its.between=(a,b)=>{const p=near.length;near.push(-1);far.push(Infinity);pull(p,a);pull(p,b)}
  return its
}

// x where A x = b, by conjugate gradients. A is symmetric: own is its diagonal,
// and times(v,to) writes A v. x: where to begin, and what is returned. Very flat
// triangles can bend it the other way here and there; it finds its way all the same.
function solved(times,own,b,x){
  const n=b.length,r=new Float64Array(n),p=new Float64Array(n),q=new Float64Array(n)
  let left=0
  times(x,q)
  for(let i=0;i<n;i++){r[i]=b[i]-q[i];p[i]=r[i]/own[i];left+=r[i]*p[i]}
  for(let turn=0,first=left;turn<300&&left>first*1e-9&&left>1e-24;turn++){
    let bend=0,now=0
    times(p,q)
    for(let i=0;i<n;i++)bend+=p[i]*q[i]
    if(!bend)break
    const far=left/bend
    for(let i=0;i<n;i++){x[i]+=far*p[i];const v=r[i]-=far*q[i];now+=v*v/own[i]}
    const keep=now/left;left=now
    for(let i=0;i<n;i++)p[i]=r[i]/own[i]+keep*p[i]
  }
  return x
}
// A symmetric matrix from its links, sideOf -> number, as rows: who is next to
// whom, and how strongly.
function rowsOf(links,n){
  const start=new Uint32Array(n+1)
  for(const k of links.keys()){start[Math.floor(k/BASE)+1]++;start[k%BASE+1]++}
  for(let i=0;i<n;i++)start[i+1]+=start[i]
  const at=start.slice(),next=new Uint32Array(start[n]),weight=new Float64Array(start[n])
  for(const [k,w] of links){const a=Math.floor(k/BASE),b=k%BASE;next[at[a]]=b;weight[at[a]++]=w;next[at[b]]=a;weight[at[b]++]=w}
  return {start,next,weight}
}
// Lets vectors spread over a surface as heat does: spread(vectors, metres) is
// what has become of them once they have come that far.
function spreading(place,tris){
  const n=place.length,mass=new Float64Array(n),links=new Map()
  for(let t=0;t<tris.length;t+=3){
    const c=[tris[t],tris[t+1],tris[t+2]],twice=Math.hypot(...cross(sub(place[c[1]],place[c[0]]),sub(place[c[2]],place[c[0]])))
    if(!(twice>1e-14))continue
    for(let k=0;k<3;k++){
      const a=c[k],b=c[(k+1)%3],o=place[c[(k+2)%3]],w=Math.min(50,Math.max(-50,dot(sub(place[a],o),sub(place[b],o))/twice))/2,key=sideOf(a,b)
      mass[a]+=twice/6
      if(w)links.set(key,(links.get(key)??0)+w)
    }
  }
  // All three numbers of a vector lie side by side and are solved at once.
  const {start,next,weight}=rowsOf(links,n),least=Float64Array.from({length:n*3},(_,i)=>mass[i/3|0]||1e-12),beside=next.map(j=>j*3)
  return (vectors,metres)=>{
    // Twice half the way: that leaves less of what is small than once all of it.
    const time=metres*metres/4,pull=weight.map(w=>w*time),own=least.slice(),flat=new Float64Array(n*3)
    for(let i=0;i<n;i++){let w=0;for(let k=start[i];k<start[i+1];k++)w+=pull[k];for(let c=0;c<3;c++)own[i*3+c]+=w}
    const times=(v,to)=>{for(let i=0,o=0;i<n;i++,o+=3){
      const w=own[o];let x=w*v[o],y=w*v[o+1],z=w*v[o+2]
      for(let k=start[i],e=start[i+1];k<e;k++){const w=pull[k],j=beside[k];x-=w*v[j];y-=w*v[j+1];z-=w*v[j+2]}
      to[o]=x;to[o+1]=y;to[o+2]=z
    }}
    vectors.forEach((v,i)=>flat.set(v,i*3))
    const once=v=>solved(times,own,v.map((x,i)=>x*least[i]),v.slice()),all=once(once(flat))
    return vectors.map((_,i)=>[all[i*3],all[i*3+1],all[i*3+2]])
  }
}
// Moves places along the ways they face until a smooth sheet can go from each
// to the next facing those ways: halfway between two it is square to the line
// from one to the other. reach: about how far such a move is felt.
function fitted(place,normal,sides,reach){
  const n=place.length,links=new Map(),own=new Float64Array(n).fill(1/(reach*reach)),b=new Float64Array(n)
  for(const key of sides){
    const i=Math.floor(key/BASE),j=key%BASE,N=normal[i],M=normal[j]
    if(!N||!M)continue
    const half=[0,1,2].map(k=>N[k]+M[k]),h=Math.hypot(...half),d=sub(place[j],place[i]),l=dot(d,d)
    if(!(h>.1)||!(l>1e-14))continue
    const off=dot(d,half)/h,p=dot(N,half)/h,q=dot(M,half)/h
    own[i]+=p*p/l;own[j]+=q*q/l;links.set(key,p*q/l);b[i]+=p*off/l;b[j]-=q*off/l
  }
  const {start,next,weight}=rowsOf(links,n)
  const by=solved((v,to)=>{for(let i=0;i<n;i++){let s=own[i]*v[i];for(let k=start[i];k<start[i+1];k++)s-=weight[k]*v[next[k]];to[i]=s}},own,b,new Float64Array(n))
  return place.map((p,i)=>normal[i]?p.map((v,k)=>v+normal[i][k]*by[i]):p)
}

// The shape without anything smaller than `sigma`: positions spread as heat
// does, along the surface, and what that shrinks put back. A rough stone has
// folds in which much of it is evened out to almost nothing, and which way that
// faces says little: so that spreads once more over the evened shape, and the
// places follow it. Returns the places and which way the surface faces there,
// null where that cannot be told: where nothing is, and where two faces of a
// sheet meet.
export function evened(place,tris,sigma){
  const spread=spreading(place,tris),once=spread(place,sigma),twice=spread(once,sigma),to=place.map((_,i)=>once[i].map((v,k)=>2*v-twice[i][k]))
  const sum=place.map(()=>[0,0,0]),all=new Float64Array(place.length),sides=new Set()
  for(let t=0;t<tris.length;t+=3){
    const c=[tris[t],tris[t+1],tris[t+2]],f=cross(sub(to[c[1]],to[c[0]]),sub(to[c[2]],to[c[0]]))
    for(let k=0;k<3;k++){const i=c[k];all[i]+=Math.hypot(...f);for(let k=0;k<3;k++)sum[i][k]+=f[k];sides.add(sideOf(i,c[(k+1)%3]))}
  }
  const one=(v,least)=>{const l=Math.hypot(...v);return l>least?v.map(x=>x/l):null},rough=sum.map((v,i)=>one(v,Math.max(1e-14,all[i]*.02)))
  const normal=spreading(to,tris)(rough.map(v=>v??[0,0,0]),sigma*.375).map((v,i)=>rough[i]&&(one(v,.2)??rough[i]))
  return {place:fitted(to,normal,sides,sigma),normal}
}

// How the way a smooth shape faces changes along it: for every place the
// symmetric matrix that makes that change out of a step, as six numbers (xx,
// xy, xz, yy, yz, zz), what fits all its neighbours best. normal: length 1.
// most: it cannot bend more than that in a metre.
export function bending(place,normal,tris,most=Infinity){
  const n=place.length,A=new Float64Array(n*6),B=new Float64Array(n*9)
  const see=(i,j)=>{
    const N=normal[i],d=sub(place[j],place[i]),l=dot(d,d)
    if(!(l>1e-18))return
    const up=dot(d,N),t=d.map((v,k)=>v-N[k]*up),m=sub(normal[j],N),off=dot(m,N)
    for(let r=0,a=i*6;r<3;r++)for(let c=0;c<3;c++){B[i*9+r*3+c]+=(m[r]-N[r]*off)*t[c]/l;if(c>=r)A[a++]+=t[r]*t[c]/l}
  }
  for(let i=0;i<tris.length;i+=3)for(let k=0;k<3;k++){const a=tris[i+k],b=tris[i+(k+1)%3];if(normal[a]&&normal[b]){see(a,b);see(b,a)}}
  return place.map((_,i)=>{
    if(!normal[i])return [0,0,0,0,0,0]
    // Nothing is known of what lies above and below it, nor, at a border, of
    // what is beside it: there it does not bend.
    const N=normal[i],keep=.05,[a,b,c,d,e,f]=[0,1,2,3,4,5].map(k=>A[i*6+k]+N[[0,0,0,1,1,2][k]]*N[[0,1,2,1,2,2][k]]+([0,3,5].includes(k)?keep:0))
    const x=d*f-e*e,y=c*e-b*f,z=b*e-c*d,D=a*x+b*y+c*z,I=[x,y,z,y,a*f-c*c,b*c-a*e,z,b*c-a*e,a*d-b*b].map(v=>v/D)
    const S=(r,c)=>B[i*9+r*3]*I[c]+B[i*9+r*3+1]*I[3+c]+B[i*9+r*3+2]*I[6+c]
    const T=[S(0,0),(S(0,1)+S(1,0))/2,(S(0,2)+S(2,0))/2,S(1,1),(S(1,2)+S(2,1))/2,S(2,2)],much=Math.hypot(T[0],T[3],T[5],T[1]*Math.SQRT2,T[2]*Math.SQRT2,T[4]*Math.SQRT2)
    return much>most?T.map(v=>v*most/much):T
  })
}
