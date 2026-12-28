// Host side of the scene core: mesh in, cluster DAG pages out, plus the
// scalar reference for cut selection that the GPU pass is checked against.
// Layouts are documented in tools/engine/scene-core/pack.rs.
import {SIZE_CLASSES} from './dag-wgsl.js'
export const CLUSTER_WORDS=32,PAGE_WORDS=8,MAX_TRIS=128
// Built from tools/engine/scene-core by `npm run build:scene -- --wasm`.
export const sceneModule=simd=>simd?new URL('./scene-simd.wasm',import.meta.url):new URL('./scene.wasm',import.meta.url)

// How a level's error joins its children's, for both builders: 'sum' adds
// them, 'square' adds their squares, 'max' keeps the larger (dag.rs `join`).
export const JOINS=['sum','square','max']
export const joinError=(child,own,join='sum')=>join==='max'?Math.max(child,own):join==='square'?Math.max(child,Math.hypot(child,own)):child+own
export function packMesh({positions,normals,uvs,indices,materials,step=0,join='sum',loose=false}){
  const nv=positions.length/3,nt=indices.length/3
  const flags=(normals?1:0)|(uvs?2:0)|(materials?4:0)|Math.max(0,JOINS.indexOf(join))<<5|(loose?128:0)|(loose>1?256:0)
  const words=new Uint32Array(8+nv*3+(normals?nv*3:0)+(uvs?nv*2:0)+nt*3+(materials?nt:0))
  const f=new Float32Array(words.buffer)
  words.set([0x314d5748,nv,nt,flags]);f[4]=step
  let at=8
  f.set(positions,at);at+=nv*3
  if(normals){f.set(normals,at);at+=nv*3}
  if(uvs){f.set(uvs,at);at+=nv*2}
  words.set(indices,at);at+=nt*3
  if(materials)words.set(materials,at)
  return words
}

// One synchronous instance per worker. Memory grows with the mesh and is
// returned to the module's allocator, not the host, after each cook.
export function sceneCore(bytes){
  const {memory,alloc,release,cook,output,clear,encode_page,decode_page,field,pack_dag}=new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports
  // Pages for a DAG built outside the core (dag-meshopt.js) over the same mesh blob.
  const packDag=(mesh,dag)=>{
    const a=alloc(mesh.length),b=alloc(dag.length)
    new Uint32Array(memory.buffer,a,mesh.length).set(mesh)
    new Uint32Array(memory.buffer,b,dag.length).set(dag)
    const n=pack_dag(a,mesh.length,b,dag.length)
    release(a,mesh.length);release(b,dag.length)
    if(!n)throw Error('Scene core rejected the cluster DAG')
    const out=new Uint32Array(memory.buffer,output(),n).slice()
    clear()
    return out
  }
  const call=(fn,what)=>(words,...more)=>{
    const ptr=alloc(words.length)
    new Uint32Array(memory.buffer,ptr,words.length).set(words)
    const n=fn(ptr,words.length,...more)
    release(ptr,words.length)
    if(!n)throw Error('Scene core rejected the '+what)
    const out=new Uint32Array(memory.buffer,output(),n).slice()
    clear()
    return out
  }
  // The function is the cluster cook; the rest hangs off it.
  // field(mesh, voxel, maxDim): distance field of the same mesh blob.
  return Object.assign(call(cook,'mesh'),{encodePage:call(encode_page,'page'),decodePage:call(decode_page,'page'),field:call(field,'mesh'),packDag})
}

// How many vertices a mesh has for each distinct position. Close to one
// is a welded, smooth surface; flat-shaded models that keep a vertex per
// face corner reach three and more.
export function vertexSharing({positions}){
  const nv=positions.length/3,bits=new Uint32Array(positions.buffer,positions.byteOffset,positions.length)
  let size=16
  while(size<nv*2)size*=2
  const table=new Int32Array(size).fill(-1)
  let unique=0
  for(let i=0;i<nv;i++){
    // -0 and 0 are one place.
    const x=bits[i*3]===0x80000000?0:bits[i*3],y=bits[i*3+1]===0x80000000?0:bits[i*3+1],z=bits[i*3+2]===0x80000000?0:bits[i*3+2]
    let h=(Math.imul(x,0x9e3779b1)^Math.imul(y,0x85ebca6b)^Math.imul(z,0xc2b2ae35))>>>0&size-1
    for(;;){
      const j=table[h]
      if(j<0){table[h]=i;unique++;break}
      const a=bits[j*3]===0x80000000?0:bits[j*3],b=bits[j*3+1]===0x80000000?0:bits[j*3+1],c=bits[j*3+2]===0x80000000?0:bits[j*3+2]
      if(a===x&&b===y&&c===z)break
      h=h+1&size-1
    }
  }
  return nv/Math.max(1,unique)
}
export const WELDED=1.25
// 'meshopt-position' and 'auto-position' are the same choice with
// meshoptimizer's levels claiming their positional error only (dagClaim).
export const dagBuilder=(mesh,core='rust',name=core.replace(/-relaxed$/,'').replace(/-(square|max)$/,'').replace(/-position$/,''))=>name==='meshopt'||name==='auto'&&vertexSharing(mesh)<=WELDED?'meshopt':'rust'
export const dagClaim=(core='rust')=>/-position(-|$)/.test(core)?'position':'total'
export const dagJoin=(core='rust')=>/-(square|max)(-relaxed)?$/.exec(core)?.[1]??'sum'
export const dagLoose=(core='rust')=>/-relaxed$/.test(core)?2:0

// What a cook worker answers for one mesh: the cluster DAG split into its
// hierarchy and plain pages and, when the message asks with
// field: {voxel, maxDim}, the distance field of the same triangles for
// the lighting (field.rs; readField reads it).
// `build` replaces the core's own DAG builder: (core, mesh) -> words
// (cookMeshopt of dag-meshopt.js).
export function cookOne(core,{field,core:_,...mesh},build){
  const blob=packMesh({...mesh,join:dagJoin(_),loose:dagLoose(_)}),start=performance.now()
  const {hierarchy,pages}=splitDag(build?build(core,mesh):core(blob)),ms=performance.now()-start
  if(!field)return {hierarchy,pages,ms}
  const words=core.field(blob,field.voxel,field.maxDim)
  return {hierarchy,pages,ms,field:words,fieldMs:performance.now()-start-ms}
}

// Split a cooked mesh into what streams. The hierarchy keeps the layout
// of the whole (readDag reads it) with no vertex or triangle words; its
// cluster records address vertices and triangles relative to their page.
// Each plain page is: n, n words (vertices | triangles << 16), 3 words per
// vertex, 1 per triangle. See tools/engine/scene-core/page.rs.
export function splitDag(words){
  const dag=readDag(words),n=dag.count*CLUSTER_WORDS
  const hierarchy=new Uint32Array(16+n+dag.pages.length+dag.deps.length+dag.groupErr.length)
  hierarchy.set(words.subarray(0,16));hierarchy[3]=hierarchy[4]=0
  hierarchy.set(dag.clusters,16)
  hierarchy.set(dag.pages,16+n);hierarchy.set(dag.deps,16+n+dag.pages.length)
  hierarchy.set(new Uint32Array(dag.groupErr.buffer,dag.groupErr.byteOffset,dag.groupErr.length),16+n+dag.pages.length+dag.deps.length)
  const pages=[]
  for(let p=0;p<dag.pages.length;p+=PAGE_WORDS){
    const [c0,count,v0,nv,t0,nt]=dag.pages.subarray(p,p+6)
    const plain=new Uint32Array(1+count+nv*3+nt)
    plain[0]=count
    for(let i=0;i<count;i++){
      const b=(c0+i)*CLUSTER_WORDS
      plain[1+i]=dag.clusters[b+23]|dag.clusters[b+21]<<16
      hierarchy[16+b+20]-=t0;hierarchy[16+b+22]-=v0
    }
    plain.set(dag.verts.subarray(v0*3,(v0+nv)*3),1+count)
    plain.set(dag.tris.subarray(t0,t0+nt),1+count+nv*3)
    pages.push(plain)
  }
  return {hierarchy,pages}
}

// Scalar twin of page.rs `decode`, for parity tests and as the fallback
// when the module cannot be compiled.
export function decodePage(packed){
  if(packed[0]!==0x32505748)throw Error('Invalid packed page')
  const [,n,nv,nt,np,nn,nu]=packed
  const sizes=[n*4,nv,nv,nv,nv,np,np,np,np,np,np,nn,nn,nu,nu,nu,nu,nt,nt,nt,nt],starts=[]
  let at=8
  for(const s of sizes){starts.push(at*4);at+=Math.ceil(s/4)}
  if(at!==packed.length)throw Error('Truncated packed page')
  const bytes=new Uint8Array(packed.buffer,packed.byteOffset,packed.length*4)
  const out=new Uint32Array(1+n+nv*3+nt)
  out[0]=n
  out.set(packed.subarray(8,8+n),1)
  const zag=z=>(z>>>1^-(z&1))&65535
  // Distinct values of the cluster so far, as the fields they decode to:
  // position x y z, normal a b, uv u v.
  const seen=[new Uint16Array(1024*3),new Uint8Array(1024*2),new Uint16Array(1024*2)],width=[3,2,2]
  const first=[5,11,13],used=[0,0,0],value=[[0,0,0],[0,0],[0,0]]
  let v=0,o=1+n
  for(let c=0;c<n;c++){
    const count=[0,0,0],prev=[[0,0,0],[0,0],[0,0]]
    for(const end=v+(packed[8+c]&65535);v<end;v++){
      const hi=bytes[starts[4]+v]
      for(let g=0;g<3;g++){
        const code=bytes[starts[1+g]+v]|(hi>>>2*g&3)<<8,w=width[g]
        if(code){
          if(code>count[g])throw Error('Damaged packed page')
          for(let k=0;k<w;k++)value[g][k]=seen[g][(count[g]-code)*w+k]
          continue
        }
        const j=used[g]++
        for(let k=0;k<w;k++){
          const p=g===1?starts[11+k]:starts[first[g]+2*k]
          const d=g===1?bytes[p+j]:zag(bytes[p+j]|bytes[starts[first[g]+2*k+1]+j]<<8)
          prev[g][k]=prev[g][k]+d&(g===1?255:65535)
          value[g][k]=seen[g][count[g]*w+k]=prev[g][k]
        }
        count[g]++
      }
      out[o++]=(value[0][0]|value[0][1]<<16)>>>0
      out[o++]=(value[0][2]|value[1][0]<<16|value[1][1]<<24)>>>0
      out[o++]=(value[2][0]|value[2][1]<<16)>>>0
    }
  }
  let t=0
  for(let c=0;c<n;c++){
    let next=0
    for(const end=t+(packed[8+c]>>>16);t<end;t++){
      const hi=bytes[starts[20]+t]
      let w=hi>>>6<<30
      for(let k=0;k<3;k++){
        const code=bytes[starts[17+k]+t]|(hi>>>2*k&3)<<8
        w|=(next-code&1023)<<10*k
        next+=code===0
      }
      out[o++]=w>>>0
    }
  }
  return out
}

// SIMD128 is a fixed-width proposal every WebGPU browser ships; probe
// anyway so an old engine takes the scalar module.
const probe=new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11])
let pending
export function browserSceneCore(){
  return pending??=fetch(sceneModule(WebAssembly.validate(probe))).then(async r=>{
    if(!r.ok)throw Error('Missing scene module')
    return sceneCore(await r.arrayBuffer())
  })
}

// A mesh distance field as cooked by field.rs: `distance(i)` in voxels
// (negative inside), `material[i]` the nearest triangle's slot or 255.
export function readField(words){
  if(words[0]!==0x31465748||words[1]!==1)throw Error('Invalid distance field')
  const f=new Float32Array(words.buffer,words.byteOffset,16),[,,nx,ny,nz,flags]=words,n=nx*ny*nz,run=Math.ceil(n/4)
  if(words.length!==16+run*2)throw Error('Truncated distance field')
  const bytes=new Uint8Array(words.buffer,words.byteOffset+64,run*8)
  return {dims:[nx,ny,nz],unsigned:!!(flags&1),voxel:f[6],origin:[f[7],f[8],f[9]],range:f[10],
    distance:bytes.subarray(0,n),material:bytes.subarray(run*4,run*4+n)}
}

export function readDag(words){
  if(words[0]!==0x31445748||words[1]!==1)throw Error('Invalid cluster pages')
  const f=new Float32Array(words.buffer,words.byteOffset,words.length)
  const [,,clusters,verts,tris,pages,deps,groups]=words
  let at=16
  const take=n=>{at+=n;return [at-n,at]}
  const c=take(clusters*CLUSTER_WORDS),v=take(verts*3),t=take(tris),p=take(pages*PAGE_WORDS),d=take(deps),g=take(groups)
  if(at!==words.length)throw Error('Truncated cluster pages')
  return {count:clusters,step:f[8],uv:[f[9],f[10],f[11],f[12]],levels:words[13],dropped:words[14],flags:words[15],
    clusters:words.subarray(...c),clusterFloats:f.subarray(...c),verts:words.subarray(...v),tris:words.subarray(...t),
    pages:words.subarray(...p),deps:words.subarray(...d),groupErr:f.subarray(...g)}
}

// Decoded triangle corners of one cluster, in mesh units.
export function clusterTriangles(dag,i,out=new Float32Array(dag.clusters[i*CLUSTER_WORDS+21]*9)){
  const c=dag.clusters,b=i*CLUSTER_WORDS,tri=c[b+20],n=c[b+21],vert=c[b+22]
  const min=new Int32Array(c.buffer,c.byteOffset+(b+24)*4,3)
  for(let k=0;k<n;k++){
    const word=dag.tris[tri+k]
    for(let e=0;e<3;e++){
      const v=(vert+(word>>>10*e&1023))*3,a=dag.verts[v],z=dag.verts[v+1]&65535
      out[k*9+e*3]=(min[0]+(a&65535))*dag.step
      out[k*9+e*3+1]=(min[1]+(a>>>16))*dag.step
      out[k*9+e*3+2]=(min[2]+z)*dag.step
    }
  }
  return out
}

// Error in pixels of a sphere-bound deviation. Leaves carry -1 and roots
// an infinite parent, so the same comparison serves every cluster.
const fround=Math.fround
export function projected(f,at,err,eye,scale,near){
  if(!(err>=0))return -1
  if(err===Infinity)return Infinity
  const x=fround(f[at]-eye[0]),y=fround(f[at+1]-eye[1]),z=fround(f[at+2]-eye[2])
  const d=fround(Math.sqrt(fround(fround(fround(x*x)+fround(y*y))+fround(z*z))))
  return fround(fround(err*scale)/Math.max(fround(d-f[at+3]),near))
}

// A cluster is drawn when it is good enough and its parent is not. All
// clusters made from one group share that group's sphere and error, and
// those bounds grow towards the root, so the answer is consistent across
// every border without walking the graph. `errors` substitutes group
// errors (streaming clamps them); `resident` filters by page.
export function selectCut(dag,{eye,scale,tau=1,near=0.05,errors,resident}){
  const c=dag.clusters,f=dag.clusterFloats,out=[]
  for(let i=0;i<dag.count;i++){
    const b=i*CLUSTER_WORDS
    if(resident&&!resident[c[b+28]])continue
    const own=c[b+19]===0xffffffff?-1:errors?errors[c[b+19]]:f[b+12]
    const up=c[b+27]===0xffffffff?Infinity:errors?errors[c[b+27]]:f[b+13]
    if(projected(f,b+4,own,eye,scale,near)<=tau&&projected(f,b+8,up,eye,scale,near)>tau)out.push(i)
  }
  return out
}

// Group errors for a set of loaded pages. A group reports -1 (its coarse
// side always passes, its children never do) when a cluster that refines
// it is not in memory, or when a group above it is clamped: a group may
// only split if everything it could hand over to is also free to choose.
// Without the second rule a loaded fine patch can be drawn under a coarse
// one that a sibling's missing page forced (overlap and open borders).
export function residentErrors(dag,resident){
  const c=dag.clusters,errors=Float32Array.from(dag.groupErr)
  for(let i=0;i<dag.count;i++){
    const g=c[i*CLUSTER_WORDS+27]
    if(g!==0xffffffff&&!resident[c[i*CLUSTER_WORDS+28]])errors[g]=-1
  }
  // Clusters are stored coarsest first: every parent group is final
  // before the clusters below it are visited.
  for(let i=0;i<dag.count;i++){
    const own=c[i*CLUSTER_WORDS+19],up=c[i*CLUSTER_WORDS+27]
    if(own!==0xffffffff&&up!==0xffffffff&&errors[up]<0)errors[own]=-1
  }
  return errors
}

// The GPU page pool is cut into blocks of this many words. A page takes
// whole blocks, any blocks: each cluster's vertices and triangles sit
// together inside one, so the pool cannot fragment and a budget in blocks
// is exact. A cluster is at most 384 vertices and 128 triangles: 1,280 words.
export const BLOCK_WORDS=4096
// Per cluster: block within its page and word within that block. Per
// page: blocks. Largest cluster first into the fullest block that takes it.
export function pageLayout(dag){
  const np=dag.pages.length/PAGE_WORDS,layout=new Uint32Array(dag.count*2),blocks=new Uint32Array(np)
  const size=i=>dag.clusters[i*CLUSTER_WORDS+23]*3+dag.clusters[i*CLUSTER_WORDS+21]
  for(let p=0;p<np;p++){
    const c0=dag.pages[p*PAGE_WORDS],count=dag.pages[p*PAGE_WORDS+1],fill=[]
    const order=Array.from({length:count},(_,i)=>c0+i).sort((a,b)=>size(b)-size(a)||a-b)
    for(const i of order){
      let best=-1
      for(let b=0;b<fill.length;b++)if(fill[b]+size(i)<=BLOCK_WORDS&&(best<0||fill[b]>fill[best]))best=b
      if(best<0){best=fill.length;fill.push(0)}
      layout[i*2]=best;layout[i*2+1]=fill[best]
      fill[best]+=size(i)
    }
    blocks[p]=fill.length
  }
  return {layout,blocks}
}

// For each page, every other page that must be resident before its
// clusters can be drawn: all children of each cluster's parent group, and
// of every group above that (the two clamping rules of residentErrors).
// The pages its parents live in, which the cook lists, are a subset.
export function pageNeeds(dag){
  const c=dag.clusters,np=dag.pages.length/PAGE_WORDS,ng=dag.groupErr.length,w=Math.ceil(np/32)
  const need=new Uint32Array(ng*w),above=Array.from({length:ng},()=>[])
  for(let i=0;i<dag.count;i++){
    const own=c[i*CLUSTER_WORDS+19],up=c[i*CLUSTER_WORDS+27],page=c[i*CLUSTER_WORDS+28]
    if(up===0xffffffff)continue
    need[up*w+(page>>>5)]|=1<<(page&31)
    if(own!==0xffffffff&&!above[own].includes(up))above[own].push(up)
  }
  // Groups are numbered in creation order, so a parent has the larger id.
  for(let g=ng-1;g>=0;g--)for(const up of above[g])for(let k=0;k<w;k++)need[g*w+k]|=need[up*w+k]
  const out=[]
  for(let p=0;p<np;p++){
    const bits=new Uint32Array(w),c0=dag.pages[p*PAGE_WORDS],count=dag.pages[p*PAGE_WORDS+1]
    for(let i=c0;i<c0+count;i++){
      const up=c[i*CLUSTER_WORDS+27]
      if(up!==0xffffffff)for(let k=0;k<w;k++)bits[k]|=need[up*w+k]
    }
    const list=[]
    for(let q=0;q<np;q++)if(q!==p&&bits[q>>>5]>>>(q&31)&1)list.push(q)
    out.push(list)
  }
  return out
}

export function pageClosure(dag,pages){
  const on=new Uint8Array(dag.pages.length/PAGE_WORDS)
  const visit=p=>{
    if(on[p])return
    on[p]=1
    const b=p*PAGE_WORDS
    for(let k=0;k<dag.pages[b+7];k++)visit(dag.deps[dag.pages[b+6]+k])
  }
  for(const p of pages)visit(p)
  return on
}

// Count of directed edges without an opposite partner, over the lattice
// positions of a cut. Zero for a closed, consistently wound surface.
export function openEdges(dag,ids){
  const c=dag.clusters,edges=new Map()
  let triangles=0
  for(const i of ids){
    const b=i*CLUSTER_WORDS,tri=c[b+20],n=c[b+21],vert=c[b+22]
    const min=new Int32Array(c.buffer,c.byteOffset+(b+24)*4,3)
    triangles+=n
    for(let k=0;k<n;k++){
      const word=dag.tris[tri+k],key=[]
      for(let e=0;e<3;e++){
        const v=(vert+(word>>>10*e&1023))*3,a=dag.verts[v]
        key.push((min[0]+(a&65535))+','+(min[1]+(a>>>16))+','+(min[2]+(dag.verts[v+1]&65535)))
      }
      for(let e=0;e<3;e++){
        const back=key[(e+1)%3]+'|'+key[e],n=edges.get(back)
        if(n)n===1?edges.delete(back):edges.set(back,n-1)
        else{const fwd=key[e]+'|'+key[(e+1)%3];edges.set(fwd,(edges.get(fwd)??0)+1)}
      }
    }
  }
  let open=0
  for(const n of edges.values())open+=n
  return {open,triangles}
}

// The compute rasterizer's coverage rule (softShader in dag-wgsl.js), for
// one triangle given in pixels with a depth per corner: [x, y, z] of the
// pixels it owns. Front faces are counter-clockwise on screen (y down);
// corners snap to 1/256 pixel; a pixel is in when its centre is inside or
// on a top or left edge. Integer arithmetic, as in the shader, so the two
// agree to the bit while a triangle spans under 80 pixels.
export function softCover(corners,width,height){
  const snap=c=>[Math.round(Math.fround(c[0]*256)),Math.round(Math.fround(c[1]*256))]
  const edge=(a,b,p)=>(b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0])
  const bias=(a,b)=>b[1]-a[1]<0||(b[1]===a[1]&&b[0]-a[0]>0)?0:-1
  const p0=snap(corners[0])
  let p1=snap(corners[1]),p2=snap(corners[2]),z1=corners[1][2],z2=corners[2][2]
  const area=-edge(p0,p1,p2),out=[]
  if(area<=0)return out
  ;[p1,p2,z1,z2]=[p2,p1,z2,z1]
  const lo=[0,1].map(a=>Math.max(0,Math.min(p0[a],p1[a],p2[a])+127>>8))
  const hi=[0,1].map(a=>Math.min([width,height][a]-1,Math.max(p0[a],p1[a],p2[a])-128>>8))
  if(hi[0]-lo[0]>80||hi[1]-lo[1]>80)return out
  const b0=bias(p1,p2),b1=bias(p2,p0),b2=bias(p0,p1)
  for(let y=lo[1];y<=hi[1];y++)for(let x=lo[0];x<=hi[0];x++){
    const p=[x*256+128,y*256+128],e0=edge(p1,p2,p),e1=edge(p2,p0,p),e2=edge(p0,p1,p)
    if((e0+b0|e1+b1|e2+b2)<0)continue
    const z=(e0*corners[0][2]+e1*z1+e2*z2)/area
    if(z>=0&&z<=1)out.push([x,y,z])
  }
  return out
}
// The cull's choice of rasterizer (soft_cluster in dag-wgsl.js): depth w of
// the sphere's centre, its radius, pixels per unit at distance one.
export const softCluster=(w,radius,scale,near,soft)=>soft>0&&w-radius>near*2&&radius*scale<soft*(w-radius)

// The size class (SIZE_CLASSES of dag-wgsl.js) a cluster of so many
// triangles is drawn in: the smallest that holds it.
export function sizeClass(triangles,classes=SIZE_CLASSES){
  const i=classes.findIndex(t=>triangles<=t)
  return i<0?classes.length-1:i
}
export function classMaps(items,bins,{share=.05,instanced=16,fold=true,worth=0,classes=SIZE_CLASSES}={}){
  const C=classes.length,tally=Array.from({length:bins},()=>new Float64Array(C)),forced=Array.from({length:bins},()=>new Uint8Array(C))
  for(const {bin=0,instances=1,triangles} of items){
    let least=Infinity
    for(const t of triangles){tally[bin][sizeClass(t,classes)]+=instances;least=Math.min(least,t)}
    if(least<Infinity&&instances>=instanced)forced[bin][sizeClass(least,classes)]=1
  }
  const words=new Uint32Array(bins),used=[]
  for(let b=0;b<bins;b++){
    const total=tally[b].reduce((s,x)=>s+x,0)
    let top=C-1
    while(top>0&&!tally[b][top])top--
    const draws=new Uint8Array(C)
    if(fold==='all'||!total)draws[C-1]=1
    else for(let c=0;c<=top;c++)draws[c]=c===top||(tally[b][c]>0&&(fold===false||forced[b][c]||tally[b][c]>=share*total)&&
      tally[b][c]*(classes[top]-classes[c])*3>=worth)?1:0
    let word=0
    for(let c=0;c<C;c++){
      let to=c
      while(to<C-1&&!draws[to])to++
      word|=to<<c*4
    }
    words[b]=word>>>0
    used.push([...draws].flatMap((d,c)=>d?[c]:[]))
  }
  return {words,used}
}
