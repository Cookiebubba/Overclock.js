// The shape a layered surface lies on, cut into patches the graphics card
// divides further each frame, and the rules by which it does.
//
// A patch is a triangle. Halving its sides again and again puts a lattice on
// it: at level m a place is (p,q), two whole numbers from 0 to 2^m with
// p+q<=2^m. A vertex that comes in at some level stands half way between two
// that were there before, its parents. It starts on the straight line between
// them and moves to its own place as the eye comes closer, so nothing pops,
// and a neighbour that does not have it yet has the same straight line there,
// so nothing opens. All of this depends on the place alone and never on the
// patch, the part of it that is being worked on, or the frame before.
import {SIMPLIFY} from '../scene/meshopt-core.js'
import {readerOf} from '../mesh-numbers.js'
import {bending,distances,evened,sharpSides,sideOf,withoutFins} from './around.js'
import {rounder} from './rounder.js'

export const FINEST=4                      // levels a last piece still has
export const SIDE=1<<FINEST                // its segments along a side
export const CORNERS=(SIDE+1)*(SIDE+2)/2   // and its vertices
export const DEEPEST=15
export const ROUND=4                      // sides that can meet at a corner
export const SEAM=6+3*ROUND               // rows of four a seam's record has
const LEAST=32                            // triangles nobody needs fewer than
export const PART=.08                     // metres, shorter than which nothing is cut only to be rounder
const TURNED=.02                          // metres of being off that facing the other way round counts as

// ---- the lattice, in numbers (the card does the same: tessellate.js)
// The vertices of a piece n segments wide, row by row, and back.
export const vertexAt=(n,p,q)=>q*(2*n+3-q)/2+p
export function vertexOf(n,i){
  const a=2*n+3,q=Math.floor((a-Math.sqrt(a*a-8*i))/2+1e-3)
  return [i-q*(a-q)/2,q]
}
// Its triangles, as three places each, all turning the same way.
export function triangleOf(n,t){
  const q=Math.floor(n-Math.sqrt(n*n-t)+1e-3),j=t-q*(2*n-q),p=j>>1
  return j&1?[[p+1,q],[p+1,q+1],[p,q+1]]:[[p,q],[p+1,q],[p,q+1]]
}
const trailing=v=>v?31-Math.clz32(v&-v):32
// At which level a place came in, and its parents. The first parent is where
// it lies as long as it is not there: chosen so that a triangle whose three
// middles are missing is left with its own three corners. On the sides of a
// patch it is the one nearer to the corner that comes first in its order, as
// that is the same for the patch next door: a vertex can be there without its
// parents, and then the two would fold their common side in different ways.
export function originOf(p,q,m){
  const t=trailing(p|q)
  if(t>=m)return {level:0,parents:null}
  const s=1<<t,odd=(p>>t&1)|(q>>t&1)<<1
  return {level:m-t,parents:odd===1?[[p-s,q],[p+s,q]]:odd===2?p?[[p,q+s],[p,q-s]]:[[p,q-s],[p,q+s]]:[[p+s,q-s],[p-s,q+s]]}
}
// How much of a vertex is there: the side that it halves is `half` long, and none
// longer than `spacing` is wanted. Complete at EASE times that, so sides come out
// between half as long and one and a half times as long as that.
export const EASE=1.5
// How many times as close they may lie at most where what is pressed into the
// surface has steep walls.
export const WALLS=4
export const presence=(half,spacing)=>Math.min(1,Math.max(0,(half/spacing-1)/(EASE-1)))

// ---- any triangle mesh as patches
// reach: metres a side may have at most. Longer ones are halved, on both
// sides alike. drape: over how many metres a thick layer evens it out. edges:
// whether anybody asks how far a sharp edge is. unit: how many of the mesh's
// own lengths a metre is. Returns
//   corners  16 numbers each: place and scale, the way out and paint (bits),
//            the way it faces evened out (bits), where it moves for that (in
//            halves, beside how far edges are, in bits), uv, tangent and normal
//            (bits)
//   patches  4 each: three corners, and where its seams are described
//   seams    for a patch along a seam or a hard edge, what lies on the other
//            side: SEAM rows of uv, normal and tangent (bits)
//   bends    with a drape, 4 for each corner: how the evened shape turns there
//            (bending, in halves), so that it is smooth between corners too
// scale: how long the sides around a corner are, for telling how fine a
// place already is; the same for all that meet there.
export const patchesOf=(geometry,options)=>levelsOf(geometry,options)[0].shape
// The same, and coarser ones of it for when it is further away: each has about a
// fourth of the triangles of the one before, and error says how far it can be off,
// in the mesh's own lengths. They keep to places and corners of the finest one, so
// what those know of their surroundings holds for all. simplifier: a meshoptCore
// (scene/meshopt-core.js); without one there is nothing coarser. uv: whether any
// layer goes by the mesh's texture places, or where those come apart is no seam.
export function levelsOf(geometry,{reach=1.2,matrix=null,drape=0,edges=false,unit=1,uv:placed=true}={},simplifier=null){
  const {position,normal,color}=geometry.attributes,{uv,tangent}=placed?geometry.attributes:{}
  if(!position)throw Error('A layered surface needs a geometry with positions')
  const index=geometry.index,from=geometry.drawRange?.start??0,to=Math.min(index?index.count:position.count,from+(geometry.drawRange?.count??Infinity))
  const at=readerOf(position),facing=normal&&readerOf(normal),laid=uv&&readerOf(uv),along=tangent&&readerOf(tangent),painted=color&&readerOf(color)
  // Same place, same number, whatever else differs there.
  const n0=position.count,place=[],weld=new Int32Array(n0),known=numbered(3)
  let lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity]
  const P=[]
  for(let i=0;i<n0;i++){
    let v=[at(i,0),at(i,1),at(i,2)]
    if(matrix)v=apply(matrix,v,1)
    P.push(v)
    for(let k=0;k<3;k++){lo[k]=Math.min(lo[k],v[k]);hi[k]=Math.max(hi[k],v[k])}
  }
  const grain=Math.max(1e-7,Math.hypot(hi[0]-lo[0],hi[1]-lo[1],hi[2]-lo[2])*2e-6)
  for(let i=0;i<n0;i++){
    const p=P[i],w=known(Math.round(p[0]/grain),Math.round(p[1]/grain),Math.round(p[2]/grain))
    if(w===place.length)place.push(p)
    weld[i]=w
  }
  // Corners: a place with one set of attributes.
  const corners=[],same=numbered(14),flip=matrix&&det(matrix)<0,q=v=>Math.round(v*4096),b=v=>Math.round(v*255)
  const corner=c=>{
    const {w,n,uv,t,paint:d}=c,i=same(w,q(n[0]),q(n[1]),q(n[2]),q(uv[0]),q(uv[1]),q(t[0]),q(t[1]),q(t[2]),q(t[3]),b(d[0]),b(d[1]),b(d[2]),b(d[3]))
    if(i===corners.length)corners.push(c)
    return i
  }
  const faces=[]
  for(let i=from;i+2<to;i+=3){
    let ids=[0,1,2].map(k=>index?index.getX(i+k):i+k)
    if(flip)ids=[ids[0],ids[2],ids[1]]
    const w=ids.map(j=>weld[j])
    if(w[0]===w[1]||w[1]===w[2]||w[2]===w[0])continue
    const face=normed(cross(sub(place[w[1]],place[w[0]]),sub(place[w[2]],place[w[0]])))
    if(!face)continue
    faces.push({n:face,c:ids.map((j,k)=>{
      let n=normal?[facing(j,0),facing(j,1),facing(j,2)]:face
      if(normal&&matrix)n=normed(turned(matrix,n))??face
      let t=tangent?[along(j,0),along(j,1),along(j,2),along(j,3)]:[0,0,0,0]
      if(tangent&&matrix)t=[...(normed(apply(matrix,t,0))??[1,0,0]),flip?-t[3]:t[3]]
      return corner({w:w[k],n:normed(n)??face,uv:uv?[laid(j,0),laid(j,1)]:[0,0],t,paint:color?[0,1,2,3].map(k=>k<color.itemSize?painted(j,k):1):[1,1,1,1]})
    })})
  }
  // Which way a corner moves when the surface rises by one: so that every
  // face around it rises by one, which at the edge of a box is outward along
  // the diagonal and further than one.
  const around=place.map(()=>[])
  for(const f of faces)for(let k=0;k<3;k++){
    const [a,b,c]=[0,1,2].map(j=>place[corners[f.c[(k+j)%3]].w]),e=normed(sub(b,a)),g=normed(sub(c,a))
    around[corners[f.c[k]].w].push([...f.n,Math.acos(Math.min(1,Math.max(-1,dot(e,g))))])
  }
  const raised=list=>{
    const mean=normed(list.reduce((s,f)=>[s[0]+f[0]*f[3],s[1]+f[1]*f[3],s[2]+f[2]*f[3]],[0,0,0]))??[0,1,0]
    const total=list.reduce((s,f)=>s+f[3],0)||1,keep=.02,A=[keep,0,0,keep,0,keep],b=mean.map(v=>v*keep)
    for(const [x,y,z,w] of list){const k=w/total;A[0]+=k*x*x;A[1]+=k*x*y;A[2]+=k*x*z;A[3]+=k*y*y;A[4]+=k*y*z;A[5]+=k*z*z;b[0]+=k*x;b[1]+=k*y;b[2]+=k*z}
    const d=solve(A,b)??mean,l=Math.hypot(...d)
    return l>1.9?d.map(v=>v*1.9/l):dot(d,mean)>.2?d:mean
  },out=around.map(raised),given=place.length
  if(uv&&!tangent)tangents(faces,corners,place)
  const rounded=rounder(faces,{place,out,corners,corner,least:PART*unit})
  if(rounded!==faces){faces.length=0;for(const f of rounded)faces.push(f)}
  // Near a sharp edge the pieces are small where somebody wants to know how
  // near, or wants it rounded, and grow with the distance.
  const whole=()=>{const tris=new Uint32Array(faces.length*3);faces.forEach(({c},i)=>{for(let k=0;k<3;k++)tris[i*3+k]=corners[c[k]].w});return withoutFins(tris)},special=drape>0||edges,before=special?whole():null
  const sharp=special?sharpSides(place,before.tris):null,both=special?new Set([...sharp.out,...sharp.into]):null
  const fine=Math.min(reach,drape?drape*.75:Infinity,edges?.1:Infinity)*unit,apart=(a,b)=>Math.hypot(place[a][0]-place[b][0],place[a][1]-place[b][1],place[a][2]-place[b][2])
  // How near they are matters only to what may have to be halved.
  const near=special&&(edges||faces.some(({c})=>c.some((i,k)=>apart(corners[i].w,corners[c[(k+1)%3]].w)>fine)))?distances(place,before.tris,both):null,uncut=faces.length
  // Halve what is too long, on both sides of it alike.
  for(let turn=0;turn<20;turn++){
    const halves=new Map(),long=(a,b)=>{
      const [i,j]=a<b?[a,b]:[b,a],key=sideOf(i,j)
      let m=halves.get(key)
      if(m===undefined){
        const l=apart(a,b),on=both?.has(key),close=near?Math.min(near.far[i],near.far[j]):Infinity
        // From edge to edge, but not along one: the middle is away from both.
        m=l>Math.min(reach*unit,Math.max(fine,close))||edges&&!on&&near.far[i]===0&&near.far[j]===0&&l>1e-3*unit?place.length:-1
        if(m>=0){
          place.push(mid(place[i],place[j]));out.push(mid(out[i],out[j]))
          near?.between(i,j)
          for(const s of special?[both,sharp.out,sharp.into]:[])if(s.has(key)){s.add(sideOf(i,m));s.add(sideOf(j,m))}
        }
        halves.set(key,m)
      }
      return m
    }
    let more=false
    const next=[]
    for(const f of faces){
      const c=f.c,w=c.map(i=>corners[i].w),m=[0,1,2].map(k=>long(w[k],w[(k+1)%3])),cut=m.filter(v=>v>=0).length
      if(!cut){next.push(f);continue}
      more=true
      const half=k=>{const a=corners[c[k]],b=corners[c[(k+1)%3]];return corner({w:m[k],n:normed(mid(a.n,b.n))??a.n,uv:mid(a.uv,b.uv),t:[...(normed(mid(a.t,b.t).slice(0,3))??[0,0,0]),a.t[3]],paint:mid(a.paint,b.paint)})}
      const h=m.map((v,k)=>v>=0?half(k):-1),add=(...c)=>next.push({n:f.n,c})
      if(cut===3){add(c[0],h[0],h[2]);add(h[0],c[1],h[1]);add(h[2],h[1],c[2]);add(h[0],h[1],h[2])}
      else if(cut===1){const k=m.findIndex(v=>v>=0);add(c[k],h[k],c[(k+2)%3]);add(h[k],c[(k+1)%3],c[(k+2)%3])}
      else{
        // Two of three: the corner between them, and the shorter diagonal.
        const k=m.findIndex(v=>v<0),a=c[k],b=c[(k+1)%3],o=c[(k+2)%3],hb=h[(k+1)%3],ha=h[(k+2)%3]
        add(ha,hb,o)
        const d=(i,j)=>Math.hypot(...sub(place[corners[i].w],place[corners[j].w]))
        if(d(a,hb)<=d(b,ha)){add(a,b,hb);add(a,hb,ha)}else{add(a,b,ha);add(b,hb,ha)}
      }
    }
    faces.length=0;for(const f of next)faces.push(f)
    if(!more)break
  }
  // What has come in between two places goes the way between theirs, as the thing
  // looks round there. But where faces look as flat as they are it goes straight
  // out from them: relief on a wall would lean over towards the wall's ends.
  const flat=new Map()
  for(const f of faces)for(const i of f.c){
    const {w,n}=corners[i]
    if(w>=given)flat.set(w,flat.get(w)!==null&&dot(n,f.n)>.99995?[...flat.get(w)??[],[...f.n,1]]:null)
  }
  for(const [w,list] of flat)if(list)out[w]=raised(list)
  const {tris:list,tips}=special?faces.length===uncut?before:whole():{},round=drape?evened(place,list,drape*unit):null
  // Of a side that was halved only the halves are there.
  const left=edges&&faces.length!==uncut?new Set(faces.flatMap(f=>f.c.map((i,k)=>sideOf(corners[i].w,corners[f.c[(k+1)%3]].w)))):null,ends=edges?[sharp.out,sharp.into].map(s=>distances(place,list,left?new Set([...s].filter(k=>left.has(k))):s).far):null
  const data=new Float32Array(corners.length*16)
  corners.forEach((c,i)=>{
    data.set([...place[c.w],0,...out[c.w],0,0,0,0,0,...c.uv,0,0],i*16)
  })
  const words=new Uint32Array(data.buffer)
  let moves=null,bends=null
  if(round){
    moves=place.map((p,i)=>{const v=sub(round.place[i],p),k=Math.min(1,1.5*drape*unit/(Math.hypot(...v)||1));return v.map(x=>x*k)})
    // The tip of a fin goes along with what is next to it.
    for(let turn=0,left=[...tips];left.length&&turn<8;turn++){
      const now=left.map(([p,by])=>[p,[...by].filter(q=>round.normal[q])]).filter(([,by])=>by.length)
      if(!now.length)break
      const told=now.map(([p,by])=>[p,by.reduce((s,q)=>s.map((v,k)=>v+moves[q][k]/by.length),[0,0,0]),normed(by.reduce((s,q)=>s.map((v,k)=>v+round.normal[q][k]),[0,0,0]))])
      for(const [p,move,n] of told){moves[p]=move;round.normal[p]=n}
      left=left.filter(([p])=>!now.some(([q])=>q===p))
    }
    // What is evened out over so many metres does not bend more sharply than that.
    const turn=bending(place.map((p,i)=>p.map((v,k)=>v+moves[i][k])),round.normal,list,2.5/(drape*unit))
    bends=new Uint32Array(corners.length*4)
    corners.forEach((c,i)=>{const h=turn[c.w].map(half);bends.set([(h[0]|h[1]<<16)>>>0,(h[2]|h[3]<<16)>>>0,(h[4]|h[5]<<16)>>>0],i*4)})
  }
  // Distances in sixteenths of a millimetre, up to four metres.
  const step=v=>Math.min(65535,Math.round(Math.min(5,v/unit)*16000))
  corners.forEach((c,i)=>{
    words[i*16+7]=c.paint.reduce((s,v,k)=>s|Math.round(Math.min(1,Math.max(0,v))*255)<<8*k,0)>>>0
    words[i*16+8]=octa(round?round.normal[c.w]??c.n:c.n);words[i*16+10]=ends?(step(ends[0][c.w])|step(ends[1][c.w])<<16)>>>0:0xffffffff
    // Where the shape goes when it is evened out.
    if(round){
      const h=moves[c.w].map(half)
      words[i*16+9]=(h[0]|h[1]<<16)>>>0;words[i*16+11]=h[2]
    }
    words[i*16+14]=frame(c.t,true);words[i*16+15]=octa(c.n)
  })
  // How many metres of surface one step of its texture places is.
  let ground=0,sheet=0
  if(uv)for(const f of faces){
    const [a,b,c]=f.c.map(i=>corners[i])
    ground+=Math.hypot(...cross(sub(place[b.w],place[a.w]),sub(place[c.w],place[a.w])))
    sheet+=Math.abs((b.uv[0]-a.uv[0])*(c.uv[1]-a.uv[1])-(c.uv[0]-a.uv[0])*(b.uv[1]-a.uv[1]))
  }
  // ---- a lot of faces as numbers for the card
  const patched=faces=>{
    // How long the sides around a place are. Next to one another at most
    // twice, or a vertex could come before its parents.
    const scale=new Float32Array(place.length),sides=[]
    for(const f of faces)for(let k=0;k<3;k++){
      const a=corners[f.c[k]].w,b=corners[f.c[(k+1)%3]].w,l=Math.hypot(...sub(place[a],place[b]))
      scale[a]=Math.max(scale[a],l);scale[b]=Math.max(scale[b],l)
      sides.push(a,b)
    }
    for(let changed=true,i=0;changed&&i<40;i++){
      changed=false
      for(let k=0;k<sides.length;k+=2){
        const a=sides[k],b=sides[k+1]
        if(scale[a]<scale[b]/2){scale[a]=scale[b]/2;changed=true}
        if(scale[b]<scale[a]/2){scale[b]=scale[a]/2;changed=true}
      }
    }
    // The corners of a patch in the order of their places: then a side that two
    // patches share is worked out by the same sums, to the last bit.
    //
    // across: which sides lie on one another, as a chain from the first to the last.
    const patches=new Uint32Array(faces.length*4),seams=[],pairs=numbered(2),head=[],tail=[],onward=new Int32Array(faces.length*3).fill(-1),sideAt=(a,b)=>a<b?pairs(a,b):pairs(b,a)
    faces.forEach((f,i)=>{for(let k=0;k<3;k++){
      const id=sideAt(corners[f.c[k]].w,corners[f.c[(k+1)%3]].w),at=i*3+k
      if(id===head.length)head.push(at);else onward[tail[id]]=at
      tail[id]=at
    }})
    // The first of another face than this.
    const across=(id,i)=>{for(let at=head[id];at>=0;at=onward[at])if((at/3|0)!==i){const {c}=faces[at/3|0],k=at%3;return [c[k],c[(k+1)%3]]}return null}
    // What differs on the two sides of a seam or a hard edge: the texture place
    // and which way it faces. Both sides then take the mean of the two heights,
    // from the same numbers in the same order, and so meet.
    const alike=(a,b)=>Math.abs(a.uv[0]-b.uv[0])+Math.abs(a.uv[1]-b.uv[1])<1e-5&&dot(a.n,b.n)>.99995
    const places=new Map()
    // Only the corners it has are in there, in their order.
    const kept=new Uint8Array(corners.length),now=new Uint32Array(corners.length);let many=0
    for(const f of faces)for(const i of f.c)kept[i]=1
    corners.forEach((c,i)=>{if(!kept[i])return;now[i]=many++;if(!places.has(c.w))places.set(c.w,[]);const l=places.get(c.w);if(!l.some(o=>alike(o,c)))l.push(c)})
    let open=0,record=0
    const side=(c,extra)=>{F[0]=c.uv[0];F[1]=c.uv[1];seams.push(I[0],I[1],octa(c.n),frame(c.t,extra))},none=()=>seams.push(0,0,0,0)
    faces.forEach((f,i)=>{
      const c=[...f.c].sort((a,b)=>corners[a].w-corners[b].w)
      // Did sorting turn it over?
      const j=f.c.indexOf(c[0]),over=f.c[(j+1)%3]!==c[1]
      patches.set([now[c[0]],now[c[1]],now[c[2]],over?1:0],i*4)
      const twins=[0,1,2].map(k=>{
        const a=corners[c[k]],b=corners[c[(k+1)%3]],id=sideAt(a.w,b.w),other=across(id,i)
        if(head[id]===tail[id])open++
        if(!other)return null
        const pair=[a,b].map(o=>corners[corners[other[0]].w===o.w?other[0]:other[1]])
        return alike(pair[0],a)&&alike(pair[1],b)?null:pair
      })
      const ends=c.map(j=>places.get(corners[j].w)).map(l=>l.length>1?l.slice(0,ROUND):null)
      if(!twins.some(Boolean)&&!ends.some(Boolean))return
      patches[i*4+3]|=++record<<1
      for(const t of twins)if(t){side(t[0],true);side(t[1],true)}else{none();none()}
      for(const l of ends)for(let m=0;m<ROUND;m++)if(l?.[m])side(l[m],true);else none()
    })
    const rows=many===corners.length?data.slice():new Float32Array(many*16),turns=bends&&(many===corners.length?bends:new Uint32Array(many*4));let longest=0
    // By this and how far apart vertices should lie: how many triangles it comes to.
    const squares=faces.reduce((s,{c})=>s+Math.max(scale[corners[c[0]].w],scale[corners[c[1]].w],scale[corners[c[2]].w])**2,0)
    corners.forEach((c,i)=>{
      if(!kept[i])return
      if(many<corners.length){rows.set(data.subarray(i*16,i*16+16),now[i]*16);turns?.set(bends.subarray(i*4,i*4+4),now[i]*4)}
      rows[now[i]*16+3]=scale[c.w];longest=Math.max(longest,scale[c.w])
    })
    return {corners:rows,patches,bends:turns,seams:new Uint32Array(seams),count:faces.length,squares,cornerCount:many,places:places.size,open,longest,box:{min:lo,max:hi},hasUV:!!uv,perUV:sheet>1e-12?Math.sqrt(ground/sheet):1}
  }
  const levels=[{shape:patched(faces),error:0}]
  if(!simplifier)return levels
  // What it is not to lose: where it is, which way it faces and where its texture
  // lies, and what all its places know of their surroundings, each as metres.
  const extent=Math.max(1e-9,...hi.map((v,k)=>v-lo[k])),METRE=unit/extent,per1=[...[1,1,1].map(()=>TURNED*METRE),...uv?[1,1].map(()=>Math.sqrt(ground/Math.max(sheet,1e-12))/extent):[],...round?[1,1,1].map(()=>1/extent):[],...ends?[.25/extent,.25/extent]:[],...color?[1,1,1,1].map(()=>TURNED*METRE):[]]
  const positions=new Float32Array(corners.length*3),told=new Float32Array(corners.length*per1.length)
  corners.forEach((c,i)=>{positions.set(place[c.w],i*3);told.set([...c.n,...uv?c.uv:[],...round?moves[c.w]:[],...ends?ends.map(e=>Math.min(e[c.w],.4*unit)):[],...color?c.paint:[]],i*per1.length)})
  const all=Uint32Array.from(faces.flatMap(f=>f.c))
  for(let want=all.length/4;want>=3*LEAST;want/=4){
    // What is off by a tenth of its size is another thing.
    const less=options=>simplifier.simplify(all,positions,told,per1.length,per1,null,Math.floor(want/3)*3,extent*.1,SIMPLIFY.ErrorAbsolute|options)
    let [index,error]=less(0)
    // Where the texture comes apart all over there is no other way than across.
    if(index.length>want*1.5){const [i,e]=less(SIMPLIFY.Permissive);if(i.length<index.length*.8){index=i;error=e}}
    if(!index.length||index.length>levels.at(-1).shape.count*3*.7)break
    levels.push({shape:patched(Array.from({length:index.length/3},(_,i)=>({c:[index[i*3],index[i*3+1],index[i*3+2]]}))),error})
  }
  return levels
}

// Where the texture's right points, per corner, when the mesh does not say.
function tangents(faces,corners,place){
  const sum=corners.map(()=>[0,0,0,0,0,0])
  for(const f of faces){
    const [a,b,c]=f.c.map(i=>corners[i]),e=sub(place[b.w],place[a.w]),g=sub(place[c.w],place[a.w])
    const u1=b.uv[0]-a.uv[0],v1=b.uv[1]-a.uv[1],u2=c.uv[0]-a.uv[0],v2=c.uv[1]-a.uv[1],d=u1*v2-u2*v1
    if(Math.abs(d)<1e-14)continue
    const s=d<0?-1:1,t=[0,1,2].map(k=>(e[k]*v2-g[k]*v1)*s),y=[0,1,2].map(k=>(g[k]*u1-e[k]*u2)*s)
    for(const i of f.c)for(let k=0;k<3;k++){sum[i][k]+=t[k];sum[i][k+3]+=y[k]}
  }
  corners.forEach((c,i)=>{
    const s=sum[i],d=dot(s,c.n),t=normed([s[0]-c.n[0]*d,s[1]-c.n[1]*d,s[2]-c.n[2]*d])??normed(cross(Math.abs(c.n[1])<.9?[0,1,0]:[1,0,0],c.n))
    // +1: its down (v grows) is the normal crossed with its right.
    c.t=[...t,dot(cross(c.n,t),s.slice(3))<0?-1:1]
  })
}

// Rows of `width` whole numbers, each told apart by a number of its own, from 0:
// one that has been there before has the same.
function numbered(width){
  let size=2048,slots=new Int32Array(size).fill(-1),rows=new Float64Array(size/2*width),hashes=new Int32Array(size/2),count=0
  return (...row)=>{
    let h=0
    for(let k=0;k<width;k++){h=Math.imul(h^row[k],0x9e3779b1);h^=h>>>15}
    let s=h&size-1
    for(;slots[s]>=0;s=s+1&size-1){
      const i=slots[s]
      if(hashes[i]!==h)continue
      let k=0;while(k<width&&rows[i*width+k]===row[k])k++
      if(k===width)return i
    }
    if(count*2===size){
      size*=2;slots=new Int32Array(size).fill(-1)
      const r=new Float64Array(size/2*width),o=new Int32Array(size/2);r.set(rows);o.set(hashes);rows=r;hashes=o
      for(let i=0;i<count;i++){let s=hashes[i]&size-1;while(slots[s]>=0)s=s+1&size-1;slots[s]=i}
      s=h&size-1;while(slots[s]>=0)s=s+1&size-1
    }
    slots[s]=count;hashes[count]=h;for(let k=0;k<width;k++)rows[count*width+k]=row[k]
    return count++
  }
}
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
const mid=(a,b)=>a.map((v,i)=>(v+b[i])/2)
const normed=a=>{const l=Math.hypot(a[0],a[1],a[2]);return l>1e-12?[a[0]/l,a[1]/l,a[2]/l]:null}
// A 4x4 matrix as three.js keeps it, columns first.
const apply=(m,[x,y,z],w)=>{const e=m.elements;return [0,1,2].map(k=>e[k]*x+e[k+4]*y+e[k+8]*z+e[k+12]*w)}
const det=m=>{const e=m.elements;return dot([e[0],e[1],e[2]],cross([e[4],e[5],e[6]],[e[8],e[9],e[10]]))}
const turned=(m,n)=>{const e=m.elements,x=[e[0],e[1],e[2]],y=[e[4],e[5],e[6]],z=[e[8],e[9],e[10]],a=cross(y,z),b=cross(z,x),c=cross(x,y);return [0,1,2].map(k=>a[k]*n[0]+b[k]*n[1]+c[k]*n[2])}
function solve([a,b,c,d,e,f],[x,y,z]){
  const A=d*f-e*e,B=c*e-b*f,C=b*e-c*d,D=a*A+b*B+c*C
  return Math.abs(D)<1e-12?null:[(A*x+B*y+C*z)/D,(B*x+(a*f-c*c)*y+(b*c-a*e)*z)/D,(C*x+(b*c-a*e)*y+(a*d-b*b)*z)/D]
}
// A direction in 32 bits, 16 each way. Bits and not a number: some of them
// would be no number at all, and those are not kept as they are.
function octa(t){
  const s=Math.abs(t[0])+Math.abs(t[1])+Math.abs(t[2])||1
  let x=t[0]/s,y=t[1]/s
  if(t[2]<0){const a=(1-Math.abs(y))*(x<0?-1:1),b=(1-Math.abs(x))*(y<0?-1:1);x=a;y=b}
  const q=v=>Math.round(Math.min(1,Math.max(-1,v))*32767)&0xffff
  return (q(x)|q(y)<<16)>>>0
}
// The texture's right with a bit less, which way its down goes, and that
// there is something here at all.
function frame(t,here){
  const o=octa(t),x=(o<<16>>16)/32767,y=(o>>16)/32767,q=v=>Math.round((v+1)*16383.5)&0x7fff
  return ((q(x)|q(y)<<15|(t[3]<0?1<<30:0)|(here?1<<31:0))>>>0)
}
// Whether a shape has an inside, or is a sheet, all of which looks one way. A
// stone that is open below has one, a piece of ground has not.
export function hasInside({corners,patches,count}){
  const sum=[0,0,0];let all=0
  for(let i=0;i<count;i++){
    const [a,b,c]=[0,1,2].map(k=>corners.subarray(patches[i*4+k]*16,patches[i*4+k]*16+3)),u=[0,1,2].map(k=>b[k]-a[k]),v=[0,1,2].map(k=>c[k]-a[k]),n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]]
    // Its corners stand in the order of their places, and that may have turned it over.
    n.forEach((x,k)=>{sum[k]+=patches[i*4+3]&1?-x:x});all+=Math.hypot(...n)
  }
  return Math.hypot(...sum)<all*.6
}
// And back, as the card does it.
export function unocta(w){
  const x=(w<<16>>16)/32767,y=(w>>16)/32767,z=1-Math.abs(x)-Math.abs(y),k=Math.max(0,-z)
  return normed([x-Math.sign(x)*k,y-Math.sign(y)*k,z])
}
// Numbers in sixteen bits, and back, as the card has them.
export function half(v){
  const s=v<0?0x8000:0,a=Math.min(65504,Math.abs(v))
  if(a<2**-24)return s
  const e=Math.max(-14,Math.floor(Math.log2(a))),m=Math.round((a/2**e-(a<2**-14?0:1))*1024)
  return s|(a<2**-14?m:(e+15<<10)+m)
}
export const unhalf=h=>{const e=h>>10&31,m=h&1023;return (h&0x8000?-1:1)*(e?2**(e-15)*(1+m/1024):2**-24*m)}
const F=new Float32Array(2),I=new Uint32Array(F.buffer)
