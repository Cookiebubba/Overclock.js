// What of a drawn mesh is felt, for things that stand still. Both of these
// happen before the form is made, with the engine's own meshoptimizer: the
// same module on every machine, so everybody has the same triangles.
import {SIMPLIFY,meshoptCore,meshoptModule} from '../scene/meshopt-core.js'

// Below that many triangles there is nothing to win. The library keeps its
// error on average: at the worst spots it is up to 2.7 times as much (measured
// on smooth waves and on rough ground), and a form is made at a size up to 9 %
// larger or smaller than it is used at.
const FEW=64,LARGE=3e5,ASKED=.3
let file=null,lib=null

// To be waited for once, before the first call.
export function coarseReady(){
  const url=meshoptModule(),files=url.protocol==='file:'&&globalThis.process?.getBuiltinModule?.('node:fs')
  return file??=(files?Promise.resolve(files.readFileSync(url)):fetch(url).then(r=>{if(!r.ok)throw Error(`No module at ${url}: ${r.status}`);return r.arrayBuffer()})).then(b=>{file=b},e=>{file=null;throw e})
}

// A mesh is drawn with more triangles than anybody can feel: a carved pillar
// has 40,000, and a hand that slides down it notices 3,000. This takes away
// those that change the surface by less than so many metres. Loading gets
// faster by it, not slower, and the world a good deal smaller.
//
// points, triangles: flat lists, matter: a number for each triangle or null,
// off: how far at most the surface may be from where it was; nearly everywhere
// it is less than half of that. All in metres. Gives {points, triangles,
// matter}, or null when nothing is to be won. Triangles of different matter are
// taken each for themselves, and the lines between them stay.
export function coarser(points,triangles,matter,off){
  if(!(off>0)||triangles.length<FEW*3)return null
  // A module can fail although nothing is wrong with what it was given (see
  // rescue.js). So it is done again in a new one: everybody has to have the
  // same triangles. What cannot be done stays as fine as it is.
  for(let i=0;i<2;i++)try{return simpler(points,triangles,matter,off)}catch(e){if(!(e instanceof WebAssembly.RuntimeError))throw e;lib=null}
  return null
}
function simpler(points,triangles,matter,off){
  lib??=meshoptCore(file)
  // Corners on one spot are one, however the picture on the mesh is cut.
  const same=lib.remap(points),lists=[],matters=[]
  let n=0
  const keep=(list,kinds)=>{if(!list.length)return;lists.push(list);matters.push(kinds);n+=list.length}
  finer(points,through(triangles,same),matter,off*ASKED,0,keep)
  // Its memory never gets smaller again.
  if(triangles.length>LARGE*3)lib=null
  if(n>triangles.length*.9)return null
  const place=new Int32Array(points.length/3).fill(-1),used=new Float32Array(Math.min(n,points.length/3)*3),out=new Int32Array(n),made=matter&&new Uint8Array(n/3)
  let at=0,corners=0
  lists.forEach((list,k)=>{
    made?.set(matters[k],at/3)
    for(let j=0;j<list.length;j++){
      const i=list[j]
      if(place[i]<0){place[i]=corners;used[corners*3]=points[i*3];used[corners*3+1]=points[i*3+1];used[corners*3+2]=points[i*3+2];corners++}
      out[at++]=place[i]
    }
  })
  return {points:used.slice(0,corners*3),triangles:out,matter:made}
}
const through=(list,to)=>{const out=new Uint32Array(list.length);for(let i=0;i<out.length;i++)out[i]=to[list[i]];return out}
// The triangles t for which that is so.
function only(list,is){
  const out=new Uint32Array(list.length)
  let n=0
  for(let t=0;t<list.length;t+=3)if(is(t/3)){out[n]=list[t];out[n+1]=list[t+1];out[n+2]=list[t+2];n+=3}
  return out.slice(0,n)
}
// A wire is thinner than what the surface may be off by, and would be gone,
// although nobody gets through a fence of it. So whatever is of some length
// and has lost most of its surface is taken again, up to two times and a third
// as coarse each time. What is lost even then is no thicker than a thread.
const THIN=.12,LOST=.4,AGAIN=2
function finer(points,list,matter,off,times,keep){
  const kinds=matter?[...new Set(matter)].sort((a,b)=>a-b):[null],parts=pieces(list,points.length/3),had=areas(points,list,parts),less=[],has=new Float64Array(parts.count)
  for(const kind of kinds){
    const own=kinds.length<2?list:only(list,t=>matter[t]===kind),l=lib.simplify(own,points,null,0,null,null,0,off,SIMPLIFY.ErrorAbsolute|SIMPLIFY.Prune|(kinds.length>1?SIMPLIFY.LockBorder:0))[0]
    less.push(l);areas(points,l,parts,has)
  }
  const long=lengths(points,parts),lost=Uint8Array.from(had,(a,p)=>has[p]<a*LOST&&long[p]>THIN?1:0),some=lost.includes(1),{of}=parts
  less.forEach((l,k)=>{
    if(some)l=only(l,t=>!lost[of[l[t*3]]])
    keep(l,new Uint8Array(l.length/3).fill(kinds[k]??0))
  })
  if(some&&times<AGAIN){
    const again=only(list,t=>lost[of[list[t*3]]])
    finer(points,again,matter&&matter.filter((_,t)=>lost[of[list[t*3]]]),off/3,times+1,keep)
  }
}
// What hangs together by its corners is a piece. of: the piece of a corner.
function pieces(list,corners){
  const parent=new Int32Array(corners),of=new Int32Array(corners).fill(-1)
  for(let i=0;i<corners;i++)parent[i]=i
  const root=i=>{while(parent[i]!==i)i=parent[i]=parent[parent[i]];return i}
  for(let t=0;t<list.length;t+=3){
    const a=root(list[t]),b=root(list[t+1]);parent[a]=b
    parent[root(list[t+2])]=root(b)
  }
  let count=0
  for(let t=0;t<list.length;t++){const i=list[t];if(of[i]<0){const r=root(i);if(of[r]<0)of[r]=count++;of[i]=of[r]}}
  return {of,count}
}
function areas(points,list,{of,count},into=new Float64Array(count)){
  for(let t=0;t<list.length;t+=3){
    const a=list[t]*3,b=list[t+1]*3,c=list[t+2]*3,ux=points[b]-points[a],uy=points[b+1]-points[a+1],uz=points[b+2]-points[a+2],vx=points[c]-points[a],vy=points[c+1]-points[a+1],vz=points[c+2]-points[a+2]
    const x=uy*vz-uz*vy,y=uz*vx-ux*vz,z=ux*vy-uy*vx
    into[of[list[t]]]+=Math.sqrt(x*x+y*y+z*z)
  }
  return into
}
// The longest side of the box around each piece.
function lengths(points,{of,count}){
  const low=new Float64Array(count*3).fill(Infinity),high=new Float64Array(count*3).fill(-Infinity)
  for(let i=0;i<of.length;i++)if(of[i]>=0)for(let p=of[i]*3,j=0;j<3;j++){const v=points[i*3+j];if(v<low[p+j])low[p+j]=v;if(v>high[p+j])high[p+j]=v}
  return Float64Array.from({length:count},(_,p)=>Math.max(high[p*3]-low[p*3],high[p*3+1]-low[p*3+1],high[p*3+2]-low[p*3+2]))
}

// Of a mesh of many parts that are only stuck into each other: those that are
// thinner than so many metres give way. The twigs of a fallen tree are, whoever
// steps on it breaks them, and they have more triangles than all the rest.
//
// Gives {triangles, matter}, or null when nothing is left.
export function withoutTwigs(points,triangles,matter,thin){
  lib??=meshoptCore(file)
  const list=through(triangles,lib.remap(points)),parts=pieces(list,points.length/3),{of,count}=parts,area=areas(points,list,parts),room=new Float64Array(count),first=new Int32Array(count).fill(-1)
  for(let t=0;t<list.length;t+=3){
    // Six times what is in it, seen from one of its own corners.
    const p=of[list[t]],o=(first[p]<0?first[p]=list[t]:first[p])*3,a=list[t]*3,b=list[t+1]*3,c=list[t+2]*3
    const ax=points[a]-points[o],ay=points[a+1]-points[o+1],az=points[a+2]-points[o+2],bx=points[b]-points[o],by=points[b+1]-points[o+1],bz=points[b+2]-points[o+2],cx=points[c]-points[o],cy=points[c+1]-points[o+1],cz=points[c+2]-points[o+2]
    room[p]+=ax*(by*cz-bz*cy)+ay*(bz*cx-bx*cz)+az*(bx*cy-by*cx)
  }
  // Four times what is in a rod for each m2 of its surface is how thick it is.
  // (`area` is twice the surface.)
  const stays=t=>{const p=of[list[t*3]];return Math.abs(room[p])*4/3>=thin*area[p]},left=only(list,stays)
  return left.length?{triangles:Int32Array.from(left),matter:matter&&matter.filter((_,t)=>stays(t))}:null
}

// Of a mesh that is cut out of cards and does not say what it is: leaves,
// flowers and blades of grass are small thin sheets, each for itself, or tiny,
// and nobody runs into them. All else in such a mesh is as hard as it looks: a
// trunk, a pot, a railing, a lamp. Large sheets are too: a fence, a sign.
//
// Gives {triangles, matter}, or null when it is leaves and nothing else.
const LEAF={long:1.5,wide:.8,flat:.6,tiny:.12}
export function withoutLeaves(points,triangles,matter){
  lib??=meshoptCore(file)
  const same=lib.remap(points),n=triangles.length/3,which=new Int32Array(n)
  const {of,count}=pieces(through(triangles,same),same.length)
  for(let t=0;t<n;t++)which[t]=of[same[triangles[t*3]]]
  // How far each reaches, and which ways it faces.
  const low=new Float64Array(count*3).fill(Infinity),high=new Float64Array(count*3).fill(-Infinity),ways=new Float64Array(count*6)
  for(let t=0;t<n;t++){
    const p=which[t],a=triangles[t*3]*3,b=triangles[t*3+1]*3,c=triangles[t*3+2]*3
    for(let j=0;j<3;j++)for(const i of [a,b,c]){const v=points[i+j];if(v<low[p*3+j])low[p*3+j]=v;if(v>high[p*3+j])high[p*3+j]=v}
    const ux=points[b]-points[a],uy=points[b+1]-points[a+1],uz=points[b+2]-points[a+2],vx=points[c]-points[a],vy=points[c+1]-points[a+1],vz=points[c+2]-points[a+2]
    const x=uy*vz-uz*vy,y=uz*vx-ux*vz,z=ux*vy-uy*vx,area=Math.sqrt(x*x+y*y+z*z);if(!(area>0))continue
    const o=p*6;ways[o]+=x*x/area;ways[o+1]+=x*y/area;ways[o+2]+=x*z/area;ways[o+3]+=y*y/area;ways[o+4]+=y*z/area;ways[o+5]+=z*z/area
  }
  const felt=new Uint8Array(count)
  let left=0
  for(let p=0;p<count;p++){
    const [,wide,long]=[0,1,2].map(j=>high[p*3+j]-low[p*3+j]).sort((a,b)=>a-b)
    felt[p]=long>LEAF.tiny&&(long>LEAF.long||wide>LEAF.wide||flatness(ways,p*6)<LEAF.flat)?1:0
  }
  for(let t=0;t<n;t++)left+=felt[which[t]]
  if(!left)return null
  const out=new Int32Array(left*3),made=matter&&new Uint8Array(left)
  for(let t=0,i=0;t<n;t++)if(felt[which[t]]){out.set(triangles.subarray(t*3,t*3+3),i*3);if(made)made[i]=matter[t];i++}
  return {triangles:out,matter:made}
}
// 1 when all of it faces one way (or that way and the opposite one), 1/3 when
// it faces all ways alike.
function flatness(m,o){
  const all=m[o]+m[o+3]+m[o+5]
  if(!(all>0))return 1
  let x=m[o]>=m[o+3]&&m[o]>=m[o+5]?1:.1,y=m[o+3]>m[o]&&m[o+3]>=m[o+5]?1:.1,z=x<1&&y<1?1:.1,long=0
  for(let i=0;i<12;i++){
    const a=m[o]*x+m[o+1]*y+m[o+2]*z,b=m[o+1]*x+m[o+3]*y+m[o+4]*z,c=m[o+2]*x+m[o+4]*y+m[o+5]*z
    long=Math.sqrt(a*a+b*b+c*c);if(!(long>0))return 0
    x=a/long;y=b/long;z=c/long
  }
  return long/all
}
