// The trunk of a tree: what people and things run into. The crown, branches
// and the roots along the ground are left out. It is found by cutting the model
// at a few heights and looking for the widest rings, so a tree may be one mesh
// or many, lean, or have several stems. All trees of one model have one trunk,
// however large each of them is.

// Where it is cut, as parts of the height that matters: first at the breast,
// where a trunk is nothing but a trunk.
const BREAST=.4,FOOT=.17,ABOVE=[.7,1],UP_TO=3
// Above that, for what is thrown at it, it is followed in steps of so much of
// that height, or so much of the whole tree, until it is only so thick any more
// as part of its breast, or its crown ends.
const STEP=.4,PART=.05,THIN=.3
// A piece is as thick everywhere, and off by at most this part of that.
const OFF=.12

// points, triangles: flat lists; low, high: how far down and up they reach.
// Gives the stems, each a list of rings {x,y,z,r} from below to above.
export function stemsOf({points,triangles},low,high,upTo=UP_TO){
  const top=Math.min(upTo,(high-low)*.8),cut=part=>ringsAt(points,triangles,low+part*top),breast=cut(BREAST),widest=breast.reduce((r,ring)=>Math.max(r,ring.r),0)
  const stems=breast.filter(ring=>ring.r>=widest*.4).map(ring=>[ring])
  // Each goes on to the ring that lies next to it: within its own width, and
  // no more slanting than 45 degrees. A twig may be nearer than that, but it
  // is thinner, and not where the stem has been going. Gives those that do.
  const on=(stems,part,end,add)=>{
    const rings=cut(part)
    return stems.filter(stem=>{
      const [last,before=last]=end(stem),near=ring=>Math.hypot(ring.x-last.x,ring.z-last.z)
      const off=ring=>{const s=before===last?0:(ring.y-last.y)/(last.y-before.y);return Math.hypot(ring.x-last.x-s*(last.x-before.x),ring.z-last.z-s*(last.z-before.z))+Math.abs(ring.r-last.r)}
      const best=rings.filter(ring=>ring.r>last.r*.4&&ring.r<last.r*1.8&&near(ring)<=last.r+Math.abs(ring.y-last.y)).sort((a,b)=>off(a)-off(b))[0]
      if(best){add(stem,best);rings.splice(rings.indexOf(best),1)}
      return best
    })
  }
  // What does not reach the ground is a branch or a bundle of leaves. Down
  // there are roots: the trunk goes on between them as it is above them.
  const rooted=on(stems,FOOT,s=>s,(s,ring)=>s.unshift(ring))
  for(const s of rooted){const [a,b]=s,k=(low-a.y)/(b.y-a.y);s.unshift({x:a.x+k*(b.x-a.x),z:a.z+k*(b.z-a.z),r:a.r,y:low})}
  let going=rooted
  const up=part=>going=on(going,part,s=>[s.at(-1),s.at(-2)],(s,ring)=>s.push(ring))
  ABOVE.forEach(up)
  const wide=new Map(going.map(s=>[s,s[2].r])),step=Math.max(STEP,PART*(high-low)/top)
  for(let part=1+step;going.length&&low+part*top<high;part+=step)going=up(part).filter(s=>s.at(-1).r>THIN*wide.get(s))
  return rooted.map(slim)
}

// As few rings as will do.
function slim(stem){
  const kept=[stem[0]]
  for(let i=0;i<stem.length-1;){
    let j=i+1
    while(j+1<stem.length&&fits(stem,i,j+1))j++
    kept.push(stem[j]);i=j
  }
  return kept
}
function fits(stem,i,j){
  const a=stem[i],b=stem[j],r=(a.r+b.r)/2,off=OFF*r
  for(let k=i;k<=j;k++){
    const c=stem[k],s=(c.y-a.y)/(b.y-a.y)
    if(Math.abs(c.r-r)>off||Math.hypot(a.x+s*(b.x-a.x)-c.x,a.z+s*(b.z-a.z)-c.z)>off)return false
  }
  return true
}

// The outlines where a mesh is cut at height y, each as the circle that fits
// it best.
function ringsAt(points,triangles,y){
  // Corners on one spot are one: a mesh is torn along the seams of its texture.
  const spots=new Map(),same=i=>{const k=points[i*3]+','+points[i*3+1]+','+points[i*3+2];if(!spots.has(k))spots.set(k,i);return spots.get(k)}
  const parent=new Map(),root=k=>{let r=k;while(parent.get(r)!==r)r=parent.get(r);while(parent.get(k)!==r){const n=parent.get(k);parent.set(k,r);k=n}return r}
  const lines=[]
  for(let t=0;t<triangles.length;t+=3){
    const c=[triangles[t],triangles[t+1],triangles[t+2]],up=c.map(i=>points[i*3+1]>=y)
    if(up[0]===up[1]&&up[1]===up[2])continue
    const ends=[]
    for(let i=0;i<3;i++){
      const a=c[i],b=c[(i+1)%3]
      if(up[i]===up[(i+1)%3])continue
      const p=same(a),q=same(b),key=p<q?p+':'+q:q+':'+p,ya=points[a*3+1],s=(y-ya)/(points[b*3+1]-ya)
      if(!parent.has(key))parent.set(key,key)
      ends.push([key,points[a*3]+s*(points[b*3]-points[a*3]),points[a*3+2]+s*(points[b*3+2]-points[a*3+2])])
    }
    const [[k,ax,az],[l,bx,bz]]=ends,long=Math.hypot(bx-ax,bz-az)
    parent.set(root(k),root(l))
    if(long>0)lines.push({key:k,x:(ax+bx)/2,z:(az+bz)/2,long})
  }
  const loops=new Map()
  for(const line of lines){const r=root(line.key);if(!loops.has(r))loops.set(r,[]);loops.get(r).push(line)}
  return [...loops.values()].map(circle).filter(Boolean).map(c=>({...c,y}))
}

// The circle through some short lines. What sticks out of it, the beginning
// of a branch or a root, is left out the next time.
function circle(lines){
  let used=lines,ring=null
  for(let i=0;i<4;i++){
    let w=0,mx=0,mz=0
    for(const {x,z,long} of used){w+=long;mx+=x*long;mz+=z*long}
    mx/=w;mz/=w
    // Least squares of x*x+z*z = a*x+b*z+c around the middle.
    let xx=0,zz=0,xz=0,xq=0,zq=0,q=0
    for(const l of used){const x=l.x-mx,z=l.z-mz,s=x*x+z*z;xx+=l.long*x*x;zz+=l.long*z*z;xz+=l.long*x*z;xq+=l.long*x*s;zq+=l.long*z*s;q+=l.long*s}
    const d=xx*zz-xz*xz
    if(!(d>1e-9*xx*zz))return ring
    const a=(xq*zz-zq*xz)/d,b=(zq*xx-xq*xz)/d,r=Math.sqrt(q/w+a*a/4+b*b/4)
    // Half a ring says little about where its middle is.
    if(!(r>0)||w<3*r)return ring
    ring={x:mx+a/2,z:mz+b/2,r}
    const kept=used.filter(l=>Math.abs(Math.hypot(l.x-ring.x,l.z-ring.z)-ring.r)<=.3*ring.r)
    if(kept.length===used.length||kept.length<3)break
    used=kept
  }
  return ring
}

// The stems as capsules, stretched like the tree.
export function trunk(stems,[sx,sy,sz]){
  const wide=(Math.abs(sx)+Math.abs(sz))/2,pieces=[]
  for(const stem of stems)for(let i=1;i<stem.length;i++){
    const [a,b]=[stem[i-1],stem[i]].map(p=>[p.x*sx,p.y*sy,p.z*sz]),d=b.map((v,j)=>v-a[j]),long=Math.hypot(...d),radius=(stem[i-1].r+stem[i].r)/2*wide
    // From straight up to where the next ring is.
    const [x,y,z]=d.map(v=>v/long),n=Math.sqrt(2+2*y),turn=n>1e-6?[z/n,0,-x/n,n/2]:[1,0,0,0]
    pieces.push({type:'capsule',radius,height:long+2*radius,at:a.map((v,j)=>(v+b[j])/2),...Math.abs(turn[0])+Math.abs(turn[2])>1e-9?{turn}:{}})
  }
  return pieces
}
