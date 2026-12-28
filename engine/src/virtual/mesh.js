// A mesh as the cook makes it (tools/engine/virtual-core): clusters of
// triangles in finer and coarser versions, and for every corner of every
// cluster the place it slides to when its version is replaced. This file
// packs the input, names the fields of the output, and holds the scalar
// reference for the choice of clusters that the graphics card makes.
export const HEADER=16,LEVEL_WORDS=4,CLUSTER_WORDS=12,GROUP_WORDS=8,ROW_WORDS=6,NONE=0xffffffff
export const MAX_TRIANGLES=128,MAX_VERTICES=256
const IN=0x31494756,OUT=0x31474d56

export const virtualModule=()=>new URL('./virtual.wasm',import.meta.url)

// positions, normals, uvs, colours: floats, 3, 3, 2 and 3 a vertex (all
// but the first optional). parts: a material number a triangle. fill: how
// much of a triangle each part's material covers, 1 when it is solid.
// poses: where each vertex is in two poses of a skin, or when its material
// moves it, six floats, so that what bends keeps the rows of vertices it
// needs for that, and what only touches at rest stays apart.
// rest: a whole number for whatever else is painted on each vertex: where
// two at one place differ in it, the edge of a chart runs between them.
// shows: what the pictures of its material show around each vertex, four
// bytes: the roots of its red, green and blue light and how much of the
// surface is there.
// ease: how much a difference between loose pieces (leaves, bricks) counts
// beside one between surfaces; 0 for the usual. single: how many times more it
// counts in a thing that is not one of a crowd, if it has few of them. last: how many times wider
// than the mesh a pixel is when nothing of it is drawn any more; 0 for 4.
// flat: each face is lit as it lies, whatever the normals say.
// room: gives as many words to write into, for a cook that has its own.
export function packSource({positions,normals,uvs,colors,indices,parts,fill,poses,rest,shows,ease=0,last=0,single=0,flat=false},room=n=>new Uint32Array(n)){
  const nv=positions.length/3,nt=indices.length/3
  if(!Number.isInteger(nv)||!Number.isInteger(nt)||!nv||!nt)throw RangeError('Expected whole vertices and triangles')
  let count=fill?.length??1
  if(parts)for(let i=0;i<parts.length;i++)if(parts[i]>=count)count=parts[i]+1
  for(const [a,n,name] of [[normals,3,'normals'],[uvs,2,'texture coordinates'],[colors,3,'colours'],[poses,6,'places in two poses'],[rest,1,'numbers for the rest'],[shows,1,'colours of a picture']])
    if(a&&a.length!==nv*n)throw RangeError('Expected '+n+' '+name+' a vertex')
  if(parts&&parts.length!==nt)throw RangeError('Expected a part a triangle')
  const words=room(8+nv*3+(normals?nv*3:0)+(uvs?nv*2:0)+(colors?nv*3:0)+(poses?nv*6:0)+(rest?nv:0)+(shows?nv:0)+nt*3+(parts?nt:0)+count)
  const f=new Float32Array(words.buffer,words.byteOffset,words.length)
  words.set([IN,nv,nt,(normals?1:0)|(uvs?2:0)|(colors?4:0)|(parts?8:0)|(poses?16:0)|(rest?32:0)|(shows?64:0)|(flat?128:0),count])
  f[5]=ease;f[6]=last;f[7]=single
  let at=8
  for(const a of [positions,normals,uvs,colors,poses])if(a){f.set(a,at);at+=a.length}
  for(const a of [rest,shows])if(a){words.set(a,at);at+=nv}
  words.set(indices,at);at+=indices.length
  if(parts){words.set(parts,at);at+=nt}
  for(let i=0;i<count;i++)f[at+i]=fill?.[i]??1
  return words
}

// One synchronous instance a worker. Its memory grows with the largest mesh and
// stays as large: `holds()` says how many bytes that are. It takes a packed
// source, or what writes one into the room that it gives (packSource), so that a
// large one is not there twice.
// divide(source, most): a mesh too large for one worker, in pieces of at most so
// many triangles. Each goes through a core by itself, this one or another, and
// `join` makes of all that comes back, in the same order, what the whole mesh
// would have become (nearly: tools/engine/virtual-core/divide.rs).
// One that has thrown is good for nothing more.
export function virtualCore(bytes){
  const {memory,alloc,cook,divide,piece,output,clear,full}=new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports
  const take=n=>{
    if(!n)throw Error('The virtual geometry core rejected a mesh')
    // An address above two gigabytes comes back as a negative number.
    const out=new Uint32Array(memory.buffer,output()>>>0,n).slice()
    clear()
    return out
  }
  const give=(source,to)=>{
    let at=0
    const room=n=>{at=alloc(n)>>>0;return new Uint32Array(memory.buffer,at,n)}
    if(typeof source==='function')source=source(room)
    else room(source.length).set(source)
    return to(at,source.length)
  }
  // What stops it for want of memory is not only an answer that fails: no list
  // in it can be longer than two gigabytes either.
  const run=f=>{
    try{return f()}catch(cause){
      if(cause instanceof WebAssembly.RuntimeError&&(full()||memory.buffer.byteLength>2**31))throw RangeError('too large for the memory that a cook can have',{cause})
      throw cause
    }
  }
  const core=source=>run(()=>take(give(source,cook)))
  core.divide=(source,most)=>run(()=>{
    const n=give(source,(at,words)=>divide(at,words,most))
    return n?Array.from({length:n},(_,i)=>take(piece(i))):[take(0)]
  })
  // Of each piece: how many words its clusters are, these, and what of it is
  // left for all of them together.
  core.join=cooked=>{
    const left=cooked.map(words=>words.subarray(1+words[0]))
    const last=core(room=>{
      const all=room(left.reduce((n,words)=>n+words.length,0))
      let at=0
      for(const words of left){all.set(words,at);at+=words.length}
      return all
    })
    return joined([...cooked.map(words=>words.subarray(1,1+words[0])),last])
  }
  core.holds=()=>memory.buffer.byteLength
  return core
}

// The clusters of all pieces and, last, those made of what they left. Each piece
// counts its groups, vertices, triangles and rows from 0, the last its groups
// after all of theirs. What was made in one step comes to lie together again.
function joined(parts){
  const all=parts.map(readVirtual),last=all.at(-1),{given,parts:kinds}=last,steps=Math.max(...all.map(v=>v.levels.length)),bases=[]
  const sum=f=>all.reduce((n,v)=>n+f(v),0),rowsOf=v=>v.rows.length/ROW_WORDS
  const count=[sum(v=>v.count),sum(v=>v.groups.length/GROUP_WORDS),sum(v=>v.vertices.length/2),sum(v=>v.triangles.length),sum(rowsOf)]
  const words=new Uint32Array(HEADER+steps*LEVEL_WORDS+count[0]*CLUSTER_WORDS+count[1]*GROUP_WORDS+count[2]*2+count[3]+count[4]*ROW_WORDS),floats=new Float32Array(words.buffer)
  words.set([OUT,1,...count,steps,given,sum(v=>v.dropped),kinds,steps])
  const out=readVirtual(words),called=new Uint32Array(count[1]),order=[]
  let row=0,vertex=0,triangle=0,groups=0
  for(const v of all){
    v.vertices.forEach((r,i)=>{out.vertices[vertex*2+i]=r<given?r:r+row})
    out.triangles.set(v.triangles,triangle)
    out.rows.set(v.rows,row*ROW_WORDS)
    bases.push({vertex,triangle,groups})
    row+=rowsOf(v);vertex+=v.vertices.length/2;triangle+=v.triangles.length;groups+=v.groups.length/GROUP_WORDS
  }
  for(let s=0;s<steps;s++){
    const at=HEADER+s*LEVEL_WORDS,first=order.length
    let own=Infinity,up=0
    all.forEach((v,p)=>{
      const l=v.levels[s]
      if(!l?.count)return
      for(let g=l.first;g<l.first+l.count;g++){called[bases[p].groups+g]=order.length;order.push([v,g,bases[p]])}
      own=Math.min(own,l.own);up=Math.max(up,l.up)
    })
    words.set([first,order.length-first],at);floats.set([own,up],at+2)
  }
  let c=0
  order.forEach(([v,g,base],now)=>{
    const from=v.groups.subarray(g*GROUP_WORDS,(g+1)*GROUP_WORDS),first=from[7]&0xffffff,n=from[7]>>>24,name=x=>x===NONE?x:called[v===last?x:x+base.groups]
    out.groups.set(from,now*GROUP_WORDS)
    out.groups[now*GROUP_WORDS+7]=(c|n<<24)>>>0
    for(let k=first;k<first+n;k++,c++){
      const at=c*CLUSTER_WORDS
      out.clusters.set(v.clusters.subarray(k*CLUSTER_WORDS,(k+1)*CLUSTER_WORDS),at)
      out.clusters[at+4]+=base.vertex;out.clusters[at+5]+=base.triangle
      out.clusters[at+8]=name(out.clusters[at+8]);out.clusters[at+9]=name(out.clusters[at+9])
    }
  })
  const [x,y,z]=[0,1,2].map(k=>(Math.min(...all.map(v=>v.sphere[k]-v.sphere[3]))+Math.max(...all.map(v=>v.sphere[k]+v.sphere[3])))/2)
  floats.set([x,y,z,Math.max(...all.map(({sphere:s})=>Math.hypot(s[0]-x,s[1]-y,s[2]-z)+s[3]))*1.0001],12)
  return words
}

// Views into the cooked words. Per cluster (CLUSTER_WORDS): sphere that
// holds it now and on its way, first vertex, first triangle, vertices |
// triangles << 16, part | level << 16, the group it was made from (NONE
// for the source itself) and the group that replaces it.
// Per group: sphere and error by which both sides choose, the largest and
// the smallest error among what it replaces (-1 for the source itself),
// and those clusters: first | count << 24. Per level: its first group and
// their number, the smallest error in it and the largest that replaces it.
// Per vertex: the row it is and the row it becomes. Rows below `given` are
// the source's vertices; later ones have a place of their own (x, y, z) and
// name three source vertices: the one whose place it was, which says how it
// moves, the one that is painted there, and the one with its normal.
export function readVirtual(words){
  if(words[0]!==OUT||words[1]!==1)throw Error('Invalid virtual geometry')
  const floats=new Float32Array(words.buffer,words.byteOffset,words.length)
  const [,,clusters,groups,vertices,triangles,rows,levels,given,dropped,parts]=words
  let at=HEADER
  const take=n=>{const a=at;at+=n;return [a,at]}
  const l=take(levels*LEVEL_WORDS),c=take(clusters*CLUSTER_WORDS),g=take(groups*GROUP_WORDS),v=take(vertices*2),t=take(triangles),r=take(rows*ROW_WORDS)
  if(at!==words.length)throw Error('Truncated virtual geometry')
  return {count:clusters,given,dropped,parts,sphere:Array.from(floats.subarray(12,16)),words,
    levels:Array.from({length:levels},(_,i)=>({first:words[l[0]+i*4],count:words[l[0]+i*4+1],own:floats[l[0]+i*4+2],up:floats[l[0]+i*4+3]})),
    clusters:words.subarray(...c),clusterFloats:floats.subarray(...c),groups:words.subarray(...g),groupFloats:floats.subarray(...g),
    vertices:words.subarray(...v),triangles:words.subarray(...t),rows:words.subarray(...r),rowFloats:floats.subarray(...r)}
}

// Close to a lamp the light on a surface changes with every centimetre: the
// bulb of a lantern hangs so near its housing that a version a pixel off
// already loses the glow. So nothing may be off by more than this share of
// its distance to a lamp, down to this share of what is allowed elsewhere.
export const LAMP_SHARE=1/8,LAMP_LEAST=1/16
export const byLamp=(allowed,distance,weight=1)=>Math.min(allowed,Math.max(distance*LAMP_SHARE,allowed*(1-weight*(1-LAMP_LEAST))))

// The error of a group as seen from `eye`: pixels it can be off by. lamps:
// [x, y, z, weight from 0 to 1], with scale for what is allowed. sight,
// soft: planes around what is seen of its shadow, and how much error there
// may be for every unit it is outside.
export function seen(v,group,{eye,scale,near=.05,flat=false,lamps=[],sight=null,soft=0},err=v.groupFloats[group*GROUP_WORDS+4]){
  const f=v.groupFloats,b=group*GROUP_WORDS,from=p=>Math.hypot(f[b]-p[0],f[b+1]-p[1],f[b+2]-p[2])-f[b+3]
  const e=(flat?1:Math.max(near,from(eye)))/scale
  const away=sight?Math.max(...sight.map(p=>-p[0]*f[b]-p[1]*f[b+1]-p[2]*f[b+2]-p[3]))-f[b+3]:0
  return err/Math.max(away*soft,Math.min(e,...lamps.map(p=>byLamp(e,Math.max(0,from(p)),p[3]))))
}

// How far a group has gone towards the version that replaces it, 0 to 1.
// It starts at `room` times the error allowed, or as late as the finest
// thing it is made of was itself switched in: both ends of the slide are
// then exactly the surfaces that were shown before and after.
export const MORPH_ROOM=2
export function slide(pixels,tau,ratio,room=MORPH_ROOM){
  const k=Math.min(room,Math.max(1.0001,ratio))
  return Math.min(1,Math.max(0,1-Math.log(pixels/tau)/Math.log(k)))
}

// The clusters to draw: good enough themselves, and what would replace
// them is not. Both sides of every border decide by the same group.
export function chooseClusters(v,view){
  const {tau=1}=view,out=[]
  for(let i=0;i<v.count;i++){
    const own=v.clusters[i*CLUSTER_WORDS+8],up=v.clusters[i*CLUSTER_WORDS+9]
    if(own!==NONE&&!(seen(v,own,view)<=tau))continue
    let t=0
    if(up!==NONE){
      const p=seen(v,up,view)
      if(!(p>tau))continue
      const f=v.groupFloats,b=up*GROUP_WORDS
      t=slide(p,tau,f[b+5]>0?f[b+4]/f[b+5]:Infinity)
    }
    out.push({cluster:i,slide:t})
  }
  return out
}

// Where a row stands, in the units of the mesh.
export function rowPlace(v,row,positions,out=[0,0,0]){
  const from=row<v.given?positions:v.rowFloats,at=row<v.given?row*3:(row-v.given)*ROW_WORDS
  for(let k=0;k<3;k++)out[k]=from[at+k]
  return out
}

// The triangle corners a choice of clusters shows, nine floats each.
export function shownTriangles(v,chosen,positions){
  let n=0
  for(const {cluster:c} of chosen)n+=v.clusters[c*CLUSTER_WORDS+6]>>>16
  const out=new Float32Array(n*9),a=[0,0,0],b=[0,0,0]
  let at=0
  for(const {cluster,slide:t} of chosen){
    const c=cluster*CLUSTER_WORDS,first=v.clusters[c+4],from=v.clusters[c+5],count=v.clusters[c+6]>>>16
    for(let i=0;i<count;i++)for(let k=0;k<3;k++){
      const at2=(first+(v.triangles[from+i]>>>8*k&255))*2
      rowPlace(v,v.vertices[at2],positions,a);rowPlace(v,v.vertices[at2+1],positions,b)
      for(let e=0;e<3;e++)out[at++]=a[e]+(b[e]-a[e])*t
    }
  }
  return out
}

let pending
export function browserVirtualCore(){
  return pending??=fetch(virtualModule()).then(async r=>{
    if(!r.ok)throw Error('Missing the virtual geometry module')
    return virtualCore(await r.arrayBuffer())
  })
}
