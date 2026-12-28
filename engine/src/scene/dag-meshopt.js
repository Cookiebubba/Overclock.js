// The cluster DAG built with meshoptimizer (its clusterizer and its
// attribute-aware simplifier) in place of the Rust core's own builder
// (tools/engine/scene-core/dag.rs). The loop is the one of meshoptimizer's
// demo/nanite.cpp: clusters, groups of neighbouring clusters, every group
// simplified to half with the vertices it shares with other groups locked,
// the result clustered again. The core still quantizes and pages the
// result (pack.rs cook_external), so the runtime reads the same format.
// The library is the engine's own build of meshoptimizer's source
// (meshopt-core.js: SIMD, and the cluster partitioner the npm package
// does not carry); anything with the same five calls will do.
import {joinError,packMesh} from './dag.js'
import {SIMPLIFY} from './meshopt-core.js'

const NONE=0xffffffff

// A vertex used by triangles of two materials is given a copy per
// material: a cluster holds one material, and the simplifier keeps a
// seam where it finds two vertices at one position.
function splitMaterials({positions,normals,uvs,indices,materials}){
  const nv=positions.length/3,vmat=new Int32Array(nv).fill(-1)
  if(!materials)return {positions,normals,uvs,indices,vmat:null}
  const copies=new Map(),from=[],out=Uint32Array.from(indices)
  for(let i=0;i<indices.length;i++){
    const v=indices[i],m=materials[i/3|0]
    if(vmat[v]<0)vmat[v]=m
    else if(vmat[v]!==m){
      const key=v+'/'+m
      let copy=copies.get(key)
      if(copy===undefined){copy=nv+from.length/2;copies.set(key,copy);from.push(v,m)}
      out[i]=copy
    }
  }
  if(!from.length)return {positions,normals,uvs,indices,vmat}
  const n=nv+from.length/2
  const grow=(a,size)=>{
    if(!a)return a
    const b=new Float32Array(n*size);b.set(a)
    for(let i=0;i<from.length;i+=2)for(let k=0;k<size;k++)b[(nv+i/2)*size+k]=a[from[i]*size+k]
    return b
  }
  const all=new Int32Array(n);all.set(vmat)
  for(let i=0;i<from.length;i+=2)all[nv+i/2]=from[i+1]
  return {positions:grow(positions,3),normals:grow(normals,3),uvs:grow(uvs,2),indices:out,vmat:all}
}

function welded({positions,normals,uvs,indices,vmat}){
  const nv=positions.length/3,parts=[[positions,3],[normals,3],[uvs,2]].filter(p=>p[0]).map(([a,n])=>[new Uint32Array(a.buffer,a.byteOffset,a.length),n])
  let size=16
  while(size<nv*2)size*=2
  const table=new Int32Array(size).fill(-1),first=new Uint32Array(nv)
  const same=(i,j)=>{
    if(vmat&&vmat[i]!==vmat[j])return false
    for(const [bits,n] of parts)for(let k=0;k<n;k++)if(bits[i*n+k]!==bits[j*n+k])return false
    return true
  }
  for(let i=0;i<nv;i++){
    let h=vmat?vmat[i]:0
    for(const [bits,n] of parts)for(let k=0;k<n;k++)h=Math.imul(h^bits[i*n+k],0x9e3779b1)
    h=(h^h>>>15)>>>0&size-1
    for(;;){
      const j=table[h]
      if(j<0){table[h]=i;first[i]=i;break}
      if(same(i,j)){first[i]=j;break}
      h=h+1&size-1
    }
  }
  return indices.map(i=>first[i])
}

// options: groupSize clusters to a group; normalWeight for the
// simplifier's attribute metric; flex > 0 lets the clusterizer end a
// cluster early at a better boundary (the least triangles as a share of
// the most); permissive retries a group that will not halve with
// collapses across attribute seams. stats: an array that receives one
// record per level. lib: the build of meshoptimizer (a meshoptCore of
// meshopt-core.js); grouping: 'partition' is the library's
// partitionClusters, 'greedy' the grouping written here before the
// engine had it (and what a build without a partitioner gets). claim:
// 'position' has a level claim the distance its collapses moved the
// surface, without the normals' share that chose among them (dag.js
// dagClaim).
// The simplifier's positional error is the largest distance one of its
// collapses claimed; the core's is an area-weighted root mean square. Half
// of the first sits where the second does against the distances measured
// (tools/dag-compare.js --measure: both then claim 1 to 2 times the 99th
// percentile at the fine levels).
export const POSITION_CLAIM=.5
export function buildDag(mesh,{lib,maxTriangles=128,maxVertices=256,groupSize=8,normalWeight=.5,flex=0,permissive=true,weld=true,stats=null,claim='total',join='sum',grouping=lib?.partition?'partition':'greedy'}={}){
  if(!lib)throw Error('buildDag needs a build of meshoptimizer: lib')
  if(grouping==='partition'&&!lib.partition)throw Error('This build of meshoptimizer has no cluster partitioner')
  const split=splitMaterials(mesh),{positions,normals,uvs,vmat}=split
  const nv=positions.length/3
  // Vertices that are the same in every attribute are one vertex: files
  // often repeat them, and the simplifier takes each repeat for a seam.
  const indices=weld?welded(split):split.indices
  const remap=lib.remap(positions)
  const clusters=[],groupErr=[],ms={cluster:0,group:0,simplify:0},now=()=>performance.now()
  const local=new Int32Array(nv).fill(-1)
  function compact(tris){
    const idx=new Uint32Array(tris.length),globals=[]
    for(let i=0;i<tris.length;i++){
      const g=tris[i]
      let l=local[g]
      if(l<0){l=local[g]=globals.length;globals.push(g)}
      idx[i]=l
    }
    const pos=new Float32Array(globals.length*3)
    for(let i=0;i<globals.length;i++){
      const g=globals[i]*3
      local[globals[i]]=-1
      pos[i*3]=positions[g];pos[i*3+1]=positions[g+1];pos[i*3+2]=positions[g+2]
    }
    return {idx,globals,pos}
  }
  const sphereOf=lib.sphere
  function clusterize(tris,level,group,sphere,err,out){
    const parts=new Map()
    if(vmat){
      for(let i=0;i<tris.length;i+=3){
        const m=vmat[tris[i]]
        let list=parts.get(m)
        if(!list)parts.set(m,list=[])
        list.push(tris[i],tris[i+1],tris[i+2])
      }
    }else parts.set(0,tris)
    for(const [mat,list] of parts){
      const {idx,globals,pos}=compact(list)
      const b=lib.meshlets(idx,pos,maxVertices,maxTriangles,flex>0?Math.max(1,Math.round(maxTriangles*flex)):maxTriangles,2)
      for(let m=0;m<b.count;m++){
        const from=b.records[m*4],tri=b.records[m*4+1]
        const vertices=b.vertices.subarray(from,from+b.records[m*4+2]),triangles=b.triangles.subarray(tri,tri+b.records[m*4+3]*3)
        const t=new Uint32Array(triangles.length)
        for(let k=0;k<t.length;k++)t[k]=globals[vertices[triangles[k]]]
        let own=sphere
        if(!own){
          const p=new Float32Array(vertices.length*3)
          for(let k=0;k<vertices.length;k++)p.set(pos.subarray(vertices[k]*3,vertices[k]*3+3),k*3)
          own=sphereOf(p)
        }
        out.push(clusters.length)
        clusters.push({tris:t,mat,level,sphere:own,err,group,psphere:[0,0,0,0],perr:Infinity,pgroup:NONE})
      }
    }
  }
  let current=[],t0=now()
  clusterize(indices,0,NONE,null,-1,current)
  ms.cluster+=now()-t0
  const owner=new Int32Array(nv),locked=new Uint8Array(nv),stamp=new Int32Array(nv).fill(-1)
  // The library's partitioner: clusters by the positions they share,
  // then by nearness.
  function partitioned(list){
    let n=0
    for(const c of list)n+=clusters[c].tris.length
    const all=new Uint32Array(n),counts=new Uint32Array(list.length)
    n=0
    list.forEach((c,i)=>{
      const t=clusters[c].tris
      for(let k=0;k<t.length;k++)all[n+k]=remap[t[k]]
      n+=counts[i]=t.length
    })
    const {groups,of}=lib.partition(all,counts,positions,nv,groupSize),out=Array.from({length:groups},()=>[])
    list.forEach((c,i)=>out[of[i]].push(c))
    return out.filter(g=>g.length)
  }
  // Groups of clusters that share the most vertices; islands by position.
  function partition(list){
    const n=list.length,verts=new Array(n),count=new Uint32Array(nv+1)
    for(let c=0;c<n;c++){
      const own=[]
      for(const w of clusters[list[c]].tris){const p=remap[w];if(stamp[p]!==c){stamp[p]=c;own.push(p);count[p+1]++}}
      verts[c]=own
    }
    for(let c=0;c<n;c++)for(const p of verts[c])stamp[p]=-1
    for(let p=0;p<nv;p++)count[p+1]+=count[p]
    const fill=count.slice(0,nv),users=new Uint32Array(count[nv])
    for(let c=0;c<n;c++)for(const p of verts[c])users[fill[p]++]=c
    const adj=verts.map((own,c)=>{
      const m=new Map()
      for(const p of own)if(count[p+1]-count[p]>1)for(let k=count[p];k<count[p+1];k++){const o=users[k];if(o!==c)m.set(o,(m.get(o)??0)+1)}
      return m
    })
    const of=new Int32Array(n).fill(-1),groups=[]
    for(let seed=0;seed<n;seed++){
      if(of[seed]>=0)continue
      const g=groups.length,members=[seed],score=new Map()
      of[seed]=g
      const add=c=>{for(const [o,w] of adj[c])if(of[o]<0)score.set(o,(score.get(o)??0)+w)}
      add(seed)
      while(members.length<groupSize&&score.size){
        let best=-1,most=0
        for(const [o,w] of score)if(w>most){most=w;best=o}
        score.delete(best);of[best]=g;members.push(best);add(best)
      }
      groups.push(members)
    }
    // A group left short joins the neighbour it shares most with.
    for(let g=0;g<groups.length;g++){
      const members=groups[g]
      if(!members.length||members.length*2>=groupSize)continue
      const score=new Map()
      for(const c of members)for(const [o,w] of adj[c])if(of[o]!==g)score.set(of[o],(score.get(of[o])??0)+w)
      let best=-1,most=0
      for(const [o,w] of score)if(w>most&&groups[o].length+members.length<=groupSize*1.5){most=w;best=o}
      if(best<0)continue
      for(const c of members){of[c]=best;groups[best].push(c)}
      groups[g]=[]
    }
    // What still stands alone has no neighbour: group those by position.
    const alone=[],kept=[]
    for(const members of groups){
      if(members.length===1&&!adj[members[0]].size)alone.push(members[0])
      else if(members.length)kept.push(members)
    }
    if(alone.length>1){
      let lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity]
      for(const c of alone)for(let a=0;a<3;a++){const v=clusters[list[c]].sphere[a];lo[a]=Math.min(lo[a],v);hi[a]=Math.max(hi[a],v)}
      const part=v=>{v=(v|v<<16)&0x30000ff;v=(v|v<<8)&0x300f00f;v=(v|v<<4)&0x30c30c3;return (v|v<<2)&0x9249249}
      const code=c=>{
        const s=clusters[list[c]].sphere,q=a=>Math.min(1023,Math.floor(1024*(s[a]-lo[a])/Math.max(1e-20,hi[a]-lo[a])))
        return part(q(0))|part(q(1))<<1|part(q(2))<<2
      }
      const keyed=alone.map(c=>[code(c),c]).sort((a,b)=>a[0]-b[0]||a[1]-b[1])
      for(let i=0;i<keyed.length;i+=groupSize)kept.push(keyed.slice(i,i+groupSize).map(k=>k[1]))
    }else if(alone.length)kept.push(alone)
    return kept.map(members=>members.map(c=>list[c]))
  }
  let levels=0,tried=0,crossed=0
  while(current.length&&levels<48){
    t0=now()
    const groups=grouping==='partition'?partitioned(current):partition(current)
    ms.group+=now()-t0
    owner.fill(-1);locked.fill(0)
    groups.forEach((members,g)=>{
      for(const c of members)for(const w of clusters[c].tris){
        const p=remap[w]
        if(owner[p]<0)owner[p]=g
        else if(owner[p]!==g)locked[p]=1
      }
    })
    const next=[],level={level:levels,clusters:current.length,groups:groups.length,triangles:0,vertices:0,locked:0,stuck:0,permissive:0,error:0,simplified:0}
    let progress=false
    for(const members of groups){
      let n=0,child=0
      for(const c of members){n+=clusters[c].tris.length;child=Math.max(child,clusters[c].err)}
      const merged=new Uint32Array(n)
      n=0
      for(const c of members){merged.set(clusters[c].tris,n);n+=clusters[c].tris.length}
      const {idx,globals,pos}=compact(merged)
      const attr=new Float32Array(normals?globals.length*3:0),lock=new Uint8Array(globals.length)
      for(let i=0;i<globals.length;i++){
        const g=globals[i]
        if(normals){attr[i*3]=normals[g*3];attr[i*3+1]=normals[g*3+1];attr[i*3+2]=normals[g*3+2]}
        lock[i]=locked[remap[g]]
        level.locked+=lock[i]
      }
      level.triangles+=n/3;level.vertices+=globals.length
      const target=Math.floor(n/6)*3,weights=normals?[normalWeight,normalWeight,normalWeight]:[]
      // A mesh whose faces do not share vertices (hard normals) is all
      // seams to the simplifier, and only halves when collapses may cross
      // them. Once most groups have needed that, it is tried first.
      t0=now()
      const first=permissive&&tried>=16&&crossed*4>tried*3
      const count=normals?3:0,crossing=SIMPLIFY.ErrorAbsolute|SIMPLIFY.Permissive
      let [out,e,moved]=lib.simplify(idx,pos,attr,count,weights,lock,target,3e38,first?crossing:SIMPLIFY.ErrorAbsolute)
      tried++
      if(first){crossed++;level.permissive++}
      else if(out.length*5>n*4&&permissive){
        [out,e,moved]=lib.simplify(idx,pos,attr,count,weights,lock,target,3e38,crossing)
        if(out.length*5<=n*4){level.permissive++;crossed++}
      }
      if(claim==='position'&&moved!==undefined)e=moved*POSITION_CLAIM
      ms.simplify+=now()-t0
      if(out.length*5>n*4){
        for(const c of members)next.push(c)
        level.stuck+=members.length
        continue
      }
      progress=true
      const g=groupErr.length,centres=new Float32Array(members.length*3),radii=new Float32Array(members.length)
      members.forEach((c,i)=>{centres.set(clusters[c].sphere.slice(0,3),i*3);radii[i]=clusters[c].sphere[3]})
      const sphere=sphereOf(centres,radii),err=joinError(child,e,join)
      groupErr.push(err)
      level.error+=e;level.simplified++
      for(const c of members){const m=clusters[c];m.psphere=sphere;m.perr=err;m.pgroup=g}
      for(let i=0;i<out.length;i++)out[i]=globals[out[i]]
      t0=now()
      if(out.length)clusterize(out,Math.max(...members.map(c=>clusters[c].level))+1,g,sphere,err,next)
      ms.cluster+=now()-t0
    }
    stats?.push(level)
    if(!progress)break
    current=next
    levels++
  }
  return {clusters,groupErr,levels,ms,mesh:{positions,normals,uvs,indices,materials:mesh.materials,step:mesh.step}}
}

// The words pack.rs cook_external reads.
export function packExternal({clusters,groupErr,levels}){
  let size=4+groupErr.length
  for(const c of clusters)size+=16+c.tris.length
  const words=new Uint32Array(size),f=new Float32Array(words.buffer)
  words.set([0x31585748,clusters.length,groupErr.length,levels])
  f.set(groupErr,4)
  let at=4+groupErr.length
  for(const c of clusters){
    words.set([c.mat,c.level,c.group,c.pgroup],at)
    f.set(c.sphere,at+4);f.set(c.psphere,at+8)
    f[at+12]=c.err;f[at+13]=c.perr
    words[at+14]=c.tris.length/3
    words.set(c.tris,at+16)
    at+=16+c.tris.length
  }
  return words
}

// The same answer as the core's own cook, from meshoptimizer's DAG.
// options.lib: a meshoptCore.
export function cookMeshopt(core,mesh,options){
  const dag=buildDag(mesh,options)
  return core.packDag(packMesh(dag.mesh),packExternal(dag))
}
