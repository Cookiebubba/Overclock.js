// Long thin triangles, as columns, beams and the narrow sides of boards are made
// of, cut into rounder ones that grow from small to large a little at a time.
//
// The card divides whatever meets at a corner as finely as the longest side there
// needs it (patches.js: scale), and a triangle by as many steps across as along. A
// column of 32 strips came out with sixty times the triangles that were wanted.
//
// For each place it is worked out how long sides may be there. Every side is cut
// into parts by that alone, so both of its triangles agree. What lies between the
// sides of a triangle is filled by turning and halving until nothing in there is
// much longer than it may be (Delaunay 1934; Rivara 1997: on the way across ever
// longer sides, halve the last one, which is the longest of both next to it).
import {sideOf} from './around.js'
import {readerOf} from '../mesh-numbers.js'

const GROWS=.35                           // how much longer they may be for each metre further on
const NARROW=1.5                          // times its height: how long parts of a thin triangle are
const SLIM=3                              // times its height: how long a side of a thin one is
const MOST=20000                          // cuts in one mesh

// Where a side is cut, as shares of it. l: how long it is, a and b: how long parts
// may be at its two ends, most: anywhere. In between they grow away from the ends.
export function partsOf(l,a,b,most=Infinity){
  a=Math.min(a,most);b=Math.min(b,most)
  // Up to p they grow, from q on they shrink again, and between those all are as
  // long as they may be. Counted in parts, that is a logarithm, a line and another.
  const g=GROWS,meet=Math.min(l,Math.max(0,(b-a+g*l)/(2*g))),p=Math.min(meet,(most-a)/g),q=Math.max(meet,l-(most-b)/g)
  const up=Math.log(1+g*p/a)/g,flat=q>p?(q-p)/most:0,down=Math.log(1+g*(l-q)/b)/g,all=up+flat+down,n=Math.max(1,Math.ceil(all-.5))
  return Array.from({length:n-1},(_,i)=>{
    const t=all*(i+1)/n
    return (t<up?a*(Math.exp(t*g)-1)/g:t<up+flat?p+(t-up)*most:l-b*(Math.exp((all-t)*g)-1)/g)/l
  })
}

// A triangle whose sides have been cut, filled. loop: the points around it in
// order, each {x,y,on,size}. on: which of its sides that lies on, one bit each;
// size: how long sides may be there. least: shorter than this nothing is cut only
// for being thin. Returns the places that came in between, {x,y}, and all triangles,
// each as the numbers of three points: first those of the loop, then those.
export function filled(loop,least=0){
  const P=loop.map(({x,y})=>({x,y})),T=[],rough=[],given=P.length
  // Twice how large a triangle is, and the square of how far two points are apart.
  const area=(a,b,c)=>(P[b].x-P[a].x)*(P[c].y-P[a].y)-(P[c].x-P[a].x)*(P[b].y-P[a].y),far=(a,b)=>(P[a].x-P[b].x)**2+(P[a].y-P[b].y)**2
  const none=Math.max(...loop.map((_,i)=>far(0,i)))*1e-9
  // Cut off corner after corner, the roundest first, but none that would leave
  // only points in a line. A triangle is three points and what lies across each side.
  for(const left=loop.map((_,i)=>i);left.length>2;){
    const n=left.length;let best=-1,most=-1
    for(let i=0;i<n;i++){
      const a=left[(i+n-1)%n],b=left[i],c=left[(i+1)%n],both=loop[a].on&loop[c].on
      if(both&loop[b].on||both&&n>3)continue
      const round=area(a,b,c)/Math.max(far(a,b),far(b,c),far(c,a))
      if(round>most){most=round;best=i}
    }
    if(best<0)break
    T.push([left[(best+n-1)%n],left[best],left[(best+1)%n],-1,-1,-1]);left.splice(best,1)
  }
  const open=new Map()
  T.forEach((t,i)=>{for(let k=0;k<3;k++){const a=t[k],b=t[(k+1)%3],o=open.get(b+','+a);if(o){t[3+k]=o[0];T[o[0]][3+o[1]]=i}else open.set(a+','+b,[i,k])}})
  const link=(t,from,to)=>{if(t>=0)for(let k=3;k<6;k++)if(T[t][k]===from){T[t][k]=to;return}},put=(t,...its)=>{T[t]=its;rough[t]=undefined}
  // Side a to b of triangle t with c across, and d on the other side of it, in u.
  // ta, tb, ua, ub: what lies across the outer side at a or b of either.
  const pair=(t,k)=>{const u=T[t][3+k];if(u<0)return null;const j=T[u].indexOf(t,3)-3;return {u,a:T[t][k],b:T[t][(k+1)%3],c:T[t][(k+2)%3],d:T[u][(j+2)%3],tb:T[t][3+(k+1)%3],ta:T[t][3+(k+2)%3],ua:T[u][3+(j+1)%3],ub:T[u][3+(j+2)%3]}}
  // Turn a side that two share where that makes them rounder.
  const wide=(o,a,b)=>((P[a].x-P[o].x)*(P[b].x-P[o].x)+(P[a].y-P[o].y)*(P[b].y-P[o].y))/Math.abs(area(o,a,b))
  function settle(todo){
    for(let n=0;todo.length&&n<20000;n++){
      const t=todo.pop()
      for(let k=0;k<3;k++){
        const s=pair(t,k);if(!s)continue
        const {u,a,b,c,d,ta,tb,ua,ub}=s
        if(!(area(a,d,c)>none&&area(d,b,c)>none&&wide(c,a,b)+wide(d,a,b)<-1e-7))continue
        put(t,a,d,c,ua,u,ta);put(u,d,b,c,ub,tb,t);link(ua,u,t);link(tb,t,u);todo.push(t,u);break
      }
    }
  }
  settle(T.map((_,i)=>i))
  const longest=t=>{const [a,b,c]=T[t],l=[far(a,b),far(b,c),far(c,a)],k=l[0]>=l[1]&&l[0]>=l[2]?0:l[1]>=l[2]?1:2;return [k,l[k]]}
  // How many times too long or too thin a triangle is.
  const may=(x,y)=>{let s=Infinity;for(const q of loop)s=Math.min(s,q.size+GROWS*Math.sqrt((q.x-x)**2+(q.y-y)**2));return s}
  const wrong=t=>{const [a,b,c]=T[t],l=longest(t)[1],long=Math.sqrt(l)/1.5;return Math.max(long/may((P[a].x+P[b].x+P[c].x)/3,(P[a].y+P[b].y+P[c].y)/3),least?Math.min(l/(4*Math.max(none,area(a,b,c))),long/least):0)}
  for(let n=0;n<4000;n++){
    let at=0
    for(let t=0;t<T.length;t++)if((rough[t]??=wrong(t))>rough[at])at=t
    if(!(rough[at]>1))break
    let t=at,k=-1
    for(let i=0;i<100;i++){const [j,l]=longest(t),u=T[t][3+j];if(u<0)break;if(longest(u)[1]<=l*(1+1e-9)){k=j;break}t=u}
    // The way ends at a side of the whole, which is not to be cut any more.
    if(k<0){rough[at]=0;continue}
    const {u,a,b,c,d,ta,tb,ua,ub}=pair(t,k),m=P.length,t2=T.length,u2=t2+1
    P.push({x:(P[a].x+P[b].x)/2,y:(P[a].y+P[b].y)/2})
    put(t,a,m,c,u2,t2,ta);put(t2,m,b,c,u,tb,t);put(u2,m,a,d,t,ua,u);put(u,b,m,d,t2,u2,ub);link(tb,t,t2);link(ua,u,u2)
    settle([t,t2,u,u2])
  }
  return {inside:P.slice(given),triangles:T.map(t=>t.slice(0,3))}
}

// About how many triangles come of a mesh, {position,index} as Three has them:
// told by looking at each only once. least: as for rounder.
export function partsIn({attributes:{position},index},least){
  const p=readerOf(position),at=index?i=>index.getX(i):i=>i,apart=(a,b)=>Math.hypot(...[0,1,2].map(k=>p(a,k)-p(b,k)));let n=0
  for(let i=0,to=(index??position).count;i+2<to;i+=3){
    const [a,b,c]=[at(i),at(i+1),at(i+2)],l=[apart(a,b),apart(b,c),apart(c,a)],long=Math.max(...l),half=(l[0]+l[1]+l[2])/2
    const high=2*Math.sqrt(Math.max(0,half*(half-l[0])*(half-l[1])*(half-l[2])))/(long||1)
    n+=long>Math.max(least*1.5,SLIM*high)?2*long/Math.max(least,high*NARROW):1
  }
  return n
}

const mix=(a,b,x)=>a.map((v,k)=>v+(b[k]-v)*x),normed=a=>{const l=Math.hypot(...a);return l>1e-12?a.map(v=>v/l):null}

// faces: {n,c}, c the numbers of three corners; corners: {w,n,uv,t,paint}, w the
// number of a place; place and out: where that is and which way it moves. What comes
// in is added to those. corner(c): the number of such a corner. least: shorter than
// this nothing is cut. Returns the faces, the same ones if there is nothing to do.
export function rounder(faces,{place,out,corners,corner,least}){
  const apart=(a,b)=>Math.hypot(place[a][0]-place[b][0],place[a][1]-place[b][1],place[a][2]-place[b][2]),placesOf=f=>f.c.map(i=>corners[i].w),keyOf=(a,b)=>a<b?sideOf(a,b):sideOf(b,a)
  // Laid flat, with its first side along x.
  const laid=([a,b,c])=>{const [A,B,C]=[place[a],place[b],place[c]],e=B.map((v,k)=>v-A[k]),g=C.map((v,k)=>v-A[k]),l=Math.hypot(...e),along=(e[0]*g[0]+e[1]*g[1]+e[2]*g[2])/l;return [[0,0],[l,0],[along,Math.hypot(...g.map((v,k)=>v-e[k]/l*along))]]}
  // How long parts of those are that are thin and have a side worth cutting.
  const thin=faces.map(f=>{
    const w=placesOf(f),long=Math.max(apart(w[0],w[1]),apart(w[1],w[2]),apart(w[2],w[0]));if(long<=least*1.5)return 0
    const [,[l],[,h]]=laid(w),high=l*h/long;return long>SLIM*high?high*NARROW:0
  })
  if(!thin.some(Boolean))return faces
  const sides=new Map(),short=place.map(()=>Infinity)
  faces.forEach((f,at)=>{
    const w=placesOf(f),most=thin[at]||Infinity
    for(let k=0;k<3;k++){
      const [i,j]=w[k]<w[(k+1)%3]?[w[k],w[(k+1)%3]]:[w[(k+1)%3],w[k]],key=sideOf(i,j),l=apart(i,j)
      const s=sides.get(key)??sides.set(key,{i,j,l,most:Infinity,at:[],ids:[]}).get(key)
      s.most=Math.min(s.most,most);short[i]=Math.min(short[i],l,most);short[j]=Math.min(short[j],l,most)
    }
  })
  // No more of them than the card can well be asked to look at each time.
  let many=0
  for(;;least*=1.4){
    const size=short.map(v=>Math.max(v,least));many=0
    for(let changed=true,n=0;changed&&n<60;n++){
      changed=false
      for(const {i,j,l} of sides.values()){const more=l*GROWS;if(size[i]>size[j]+more){size[i]=size[j]+more;changed=true}if(size[j]>size[i]+more){size[j]=size[i]+more;changed=true}}
    }
    for(const s of sides.values()){s.at=partsOf(s.l,size[s.i],size[s.j],Math.max(least,s.most));many+=s.at.length}
    if(many<=MOST)break
  }
  if(!many)return faces
  for(const s of sides.values())s.ids=s.at.map(x=>{place.push(mix(place[s.i],place[s.j],x));out.push(mix(out[s.i],out[s.j],x));return place.length-1})
  const done=[]
  for(const f of faces){
    const w=placesOf(f),own=[0,1,2].map(k=>sides.get(keyOf(w[k],w[(k+1)%3])))
    if(!own.some(s=>s.at.length)){done.push(f);continue}
    // b: how much of each of its three corners is in a point.
    const flat=laid(w),around=[],told=f.c.map(i=>corners[i])
    own.forEach((s,k)=>{
      const n=s.at.length,there=s.i===w[k];around.push({b:[0,1,2].map(j=>+(j===k)),w:w[k],c:f.c[k],on:1<<k|1<<(k+2)%3})
      for(let i=0;i<n;i++){const j=there?i:n-1-i,x=there?s.at[j]:1-s.at[j],b=[0,0,0];b[k]=1-x;b[(k+1)%3]=x;around.push({b,w:s.ids[j],c:-1,on:1<<k})}
    })
    for(const p of around)[p.x,p.y]=[0,1].map(k=>p.b[0]*flat[0][k]+p.b[1]*flat[1][k]+p.b[2]*flat[2][k])
    around.forEach((p,i)=>{const n=around.length,to=q=>Math.hypot(p.x-q.x,p.y-q.y);p.size=Math.min(to(around[(i+1)%n]),to(around[(i+n-1)%n]))})
    const {inside,triangles}=filled(around,least),of=(b,list)=>list[0].map((_,k)=>b[0]*list[0][k]+b[1]*list[1][k]+b[2]*list[2][k])
    for(const {x,y} of inside){
      const c=y/flat[2][1],q=(x-c*flat[2][0])/flat[1][0],b=[1-q-c,q,c]
      place.push(of(b,w.map(i=>place[i])));out.push(of(b,w.map(i=>out[i])));around.push({b,w:place.length-1,c:-1})
    }
    const ids=around.map(({b,w,c})=>c>=0?c:corner({w,n:normed(of(b,told.map(o=>o.n)))??f.n,uv:of(b,told.map(o=>o.uv)),t:[...normed(of(b,told.map(o=>o.t.slice(0,3))))??[0,0,0],told[0].t[3]],paint:of(b,told.map(o=>o.paint))}))
    for(const t of triangles)done.push({n:f.n,c:t.map(i=>ids[i])})
  }
  return done
}
