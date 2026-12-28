// What the splat shaders read of each mesh field that reaches into a part of
// a level: rows of 64 words, 256 bytes apart (`Splat` in field-wgsl.js).
export const SPLAT_WORDS=64
const FIRST=24,COUNT=28
// Rows are tested in groups of so many first.
const GROUP=64

// How much a placement stretches its shape. (Math.hypot also guards against
// overflow, which takes several times as long.)
const longest=(x,y,z)=>Math.sqrt(x*x+y*y+z*z)
const samples=(voxel,reach)=>Math.min(4,Math.max(1,Math.ceil(voxel/(reach*.6)))),LOOK=6

// The placed instances ({mesh, matrix}) in typed rows, a row each for as long
// as it is placed. An instance that is the same object in the next list keeps
// its row and costs nothing, so neither a list nor what is in it may be changed
// once it was given.
export function placedFields(fields,at){
  // Of each row: the twelve numbers of its matrix that say where it is, the
  // world box of its field, how far the band around it reaches, and how much
  // it is stretched. Of each group: what it cannot reach beyond.
  let room=0,top=0,mesh=new Int32Array(0),where=new Float64Array(0),box=new Float64Array(0),bounds=new Float64Array(0)
  let list=[]
  const rows=new Map(),free=[],retired=[],shrunk=new Set()
  function reserve(n){
    if(n<=room)return
    room=Math.ceil(Math.max(n,room*1.5)/GROUP)*GROUP
    const grown=(Type,old,each)=>{const a=new Type(room*each);a.set(old);return a}
    mesh=grown(Int32Array,mesh,1);where=grown(Float64Array,where,12);box=grown(Float64Array,box,8)
    const all=new Float64Array(room/GROUP*6).fill(-Infinity)
    all.set(bounds)
    bounds=all
  }
  // Row i widens the bounds of its group.
  function widen(i){
    const b=i*8,g=Math.floor(i/GROUP)*6,reach=box[b+6]
    for(let a=0;a<3;a++){
      // (The low side is kept with its sign turned: -Infinity is none on either.)
      const low=reach-box[b+a],high=box[b+3+a]+reach
      if(low>bounds[g+a])bounds[g+a]=low
      if(high>bounds[g+3+a])bounds[g+3+a]=high
    }
  }
  function fill(i,{mesh:g,matrix:m}){
    const s=i*12,b=i*8,{origin,dims,voxel,range}=fields[g]
    mesh[i]=g
    where[s]=m[0];where[s+1]=m[1];where[s+2]=m[2];where[s+3]=m[4];where[s+4]=m[5];where[s+5]=m[6]
    where[s+6]=m[8];where[s+7]=m[9];where[s+8]=m[10];where[s+9]=m[12];where[s+10]=m[13];where[s+11]=m[14]
    const x0=origin[0],y0=origin[1],z0=origin[2],x1=x0+dims[0]*voxel,y1=y0+dims[1]*voxel,z1=z0+dims[2]*voxel
    // Each axis takes the smaller and the larger of two products three times.
    // Rounding never changes which of two sums is the larger, so this is what
    // the eight corners give, to the last bit.
    for(let a=0;a<3;a++){
      const x=where[s+a],y=where[s+3+a],z=where[s+6+a],o=where[s+9+a]
      const px=x*x0,qx=x*x1,py=y*y0,qy=y*y1,pz=z*z0,qz=z*z1
      box[b+a]=(px<qx?px:qx)+(py<qy?py:qy)+(pz<qz?pz:qz)+o
      box[b+3+a]=(px<qx?qx:px)+(py<qy?qy:py)+(pz<qz?qz:pz)+o
    }
    const scale=Math.max(longest(where[s],where[s+1],where[s+2]),longest(where[s+3],where[s+4],where[s+5]),longest(where[s+6],where[s+7],where[s+8]))
    box[b+6]=range*voxel*scale;box[b+7]=scale
    widen(i)
  }
  // What is new in a list and what is gone since the last one, for a list that
  // does not say so itself.
  function apart(next){
    const came=[],left=[],kept=new Uint8Array(top)
    for(const e of next){
      const r=rows.get(e)
      if(r===undefined)came.push(e)
      else kept[r]=1
    }
    for(const [e,r] of rows)if(!kept[r])left.push(e)
    return {came,left}
  }
  // The list is this one from now on. `came` and `left` are told the row of
  // every instance that came and that is about to go. A list that was made from
  // the one before may say what they are: list.news={from,came,left}.
  function take(next,{came=null,left=null}={}){
    if(next===list)return
    const news=next.news?.from===list?next.news:apart(next)
    for(const e of news.left){
      const r=rows.get(e)
      if(r===undefined)continue
      left?.(r)
      rows.delete(e)
      // It reaches nowhere any more. Its row is not used again before `reuse`.
      for(let a=0;a<3;a++){box[r*8+a]=Infinity;box[r*8+3+a]=-Infinity}
      retired.push(r)
      shrunk.add(Math.floor(r/GROUP))
    }
    for(const g of shrunk){
      bounds.fill(-Infinity,g*6,g*6+6)
      for(let i=g*GROUP,n=Math.min(top,i+GROUP);i<n;i++)widen(i)
    }
    shrunk.clear()
    reserve(top+Math.max(0,news.came.length-free.length))
    for(const e of news.came){
      if(rows.has(e))continue
      const r=free.length?free.pop():top++
      rows.set(e,r)
      fill(r,e)
      came?.(r)
    }
    list=next
  }
  // The rows of instances that are gone can be given to others: nothing is in
  // work any more that was begun when they were there.
  function reuse(){
    for(const r of retired)free.push(r)
    retired.length=0
  }
  // Whether row i is written into a level of `size` voxels at `origin`, or
  // within so many voxels of it.
  function touches(i,origin,size,beside=0){
    const b=i*8,w=origin[3],grow=box[b+6]+w*(1+beside)
    for(let a=0;a<3;a++)if(!(box[b+a]-grow<origin[a]+size*w&&box[b+3+a]+grow>=origin[a]))return false
    return true
  }
  // The box that these rows reach at most, [x0, y0, z0, x1, y1, z1] in metres,
  // together with `into`; null if there is nothing in it.
  function around(some,into=null){
    for(const i of some){
      const b=i*8,reach=box[b+6]
      if(!(box[b]<=box[b+3]))continue
      into??=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity]
      for(let a=0;a<3;a++){into[a]=Math.min(into[a],box[b+a]-reach);into[3+a]=Math.max(into[3+a],box[b+3+a]+reach)}
    }
    return into
  }
  // Those whose field, grown by its band and a voxel, reaches into `part`
  // ({base, count} in voxels) of a level at `origin`, in the order of their rows,
  // with the voxels of the part they reach; `only` these rows, if it is given.
  // `cost` is told what they cost in each layer of four voxels along `axis`, in
  // samples. They are written into `hits`, which is given back.
  function reaching([ox,oy,oz,w],{base,count},hits={},{axis=0,cost=null,only=null}={}){
    hits.index??=new Int32Array(1024);hits.first??=new Int32Array(1024*3);hits.count??=new Int32Array(1024*3)
    let {index,first,count:size}=hits
    const o=[ox,oy,oz]
    // The thinnest side of the part turns most of them away.
    const [A,B,C]=[0,1,2].sort((a,b)=>count[a]-count[b]),a0=base[A],a1=a0+count[A],b0=base[B],b1=b0+count[B],c0=base[C],c1=c0+count[C],oa=o[A],ob=o[B],oc=o[C]
    let n=0
    function look(i){
      const b=i*8,grow=box[b+6]+w
      const al=(box[b+A]-grow-oa)/w,ah=(box[b+3+A]+grow-oa)/w
      if(!(al<a1&&ah>=a0))return
      const bl=(box[b+B]-grow-ob)/w,bh=(box[b+3+B]+grow-ob)/w
      if(!(bl<b1&&bh>=b0))return
      const cl=(box[b+C]-grow-oc)/w,ch=(box[b+3+C]+grow-oc)/w
      if(!(cl<c1&&ch>=c0))return
      if(n===index.length)for(const key of ['index','first','count']){
        const old=hits[key]
        hits[key]=new Int32Array(old.length*2);hits[key].set(old)
        ;({index,first,count:size}=hits)
      }
      const h=n*3
      index[n++]=i
      first[h+A]=Math.max(a0,Math.floor(al));size[h+A]=Math.min(a1-1,Math.floor(ah))-first[h+A]+1
      first[h+B]=Math.max(b0,Math.floor(bl));size[h+B]=Math.min(b1-1,Math.floor(bh))-first[h+B]+1
      first[h+C]=Math.max(c0,Math.floor(cl));size[h+C]=Math.min(c1-1,Math.floor(ch))-first[h+C]+1
      if(cost){
        const k=samples(w,box[b+6]),from=first[h+axis]-base[axis],to=from+size[h+axis]
        const each=size[h]*size[h+1]*size[h+2]/size[h+axis]*(k*k*k+LOOK)
        for(let l=from>>2;l*4<to;l++)cost[l]+=each*(Math.min(to,l*4+4)-Math.max(from,l*4))
      }
    }
    if(only)for(const i of only)look(i)
    else{
      // What a group cannot reach, none of it can. (A hundredth of a voxel is
      // more than its bounds were rounded by.)
      const slack=1.01*w,lo=[A,B,C].map((a,k)=>o[a]+[a0,b0,c0][k]*w-slack),hi=[A,B,C].map((a,k)=>o[a]+[a1,b1,c1][k]*w+slack)
      for(let g=0,i=0;i<top;g+=6){
        const end=Math.min(top,i+GROUP)
        if(-bounds[g+A]<hi[0]&&bounds[g+3+A]>=lo[0]&&-bounds[g+B]<hi[1]&&bounds[g+3+B]>=lo[1]&&-bounds[g+C]<hi[2]&&bounds[g+3+C]>=lo[2])
          for(;i<end;i++)look(i)
        i=end
      }
    }
    hits.length=n
    return hits
  }
  const about=new Float32Array(fields.length*12)
  fields.forEach((f,g)=>about.set([...f.origin,f.voxel,...at[g],0,...f.dims,f.range],g*12))
  // Row r of the block for instance i: the world to mesh rows of its matrix
  // (inverse of an affine one), its field, and the voxels it covers.
  function write({f32,u32},r,i,level,x,y,z,nx,ny,nz){
    const p=r*SPLAT_WORDS,s=i*12,g=mesh[i]*12
    const a=where[s],d=where[s+1],k=where[s+2],b=where[s+3],e=where[s+4],h=where[s+5],c=where[s+6],f=where[s+7],l=where[s+8],tx=where[s+9],ty=where[s+10],tz=where[s+11]
    const A=e*l-f*h,B=f*k-d*l,C=d*h-e*k,det=a*A+b*B+c*C
    const m0=A/det,m1=(c*h-b*l)/det,m2=(b*f-c*e)/det
    const n0=B/det,n1=(a*l-c*k)/det,n2=(c*d-a*f)/det
    const o0=C/det,o1=(b*k-a*h)/det,o2=(a*e-b*d)/det
    f32[p]=m0;f32[p+1]=m1;f32[p+2]=m2;f32[p+3]=-(m0*tx+m1*ty+m2*tz)
    f32[p+4]=n0;f32[p+5]=n1;f32[p+6]=n2;f32[p+7]=-(n0*tx+n1*ty+n2*tz)
    f32[p+8]=o0;f32[p+9]=o1;f32[p+10]=o2;f32[p+11]=-(o0*tx+o1*ty+o2*tz)
    for(let j=0;j<12;j++)f32[p+12+j]=about[g+j]
    f32[p+19]=box[i*8+7]
    u32[p+FIRST]=x;u32[p+FIRST+1]=y;u32[p+FIRST+2]=z;u32[p+FIRST+3]=level
    u32[p+COUNT]=nx;u32[p+COUNT+1]=ny;u32[p+COUNT+2]=nz;u32[p+COUNT+3]=0
  }
  return {take,reuse,touches,around,reaching,write,get list(){return list},get size(){return rows.size}}
}

// A growing block of such rows. `put` adds those of the hits that reach into
// `part` and returns which rows they became.
export function splatBlock(){
  const block={length:0,buffer:null,f32:null,u32:null,room:0}
  function reserve(rows){
    if(rows<=block.room)return
    const old=block.u32
    block.room=Math.max(64,rows,block.room*2)
    block.buffer=new ArrayBuffer(block.room*SPLAT_WORDS*4)
    block.f32=new Float32Array(block.buffer);block.u32=new Uint32Array(block.buffer)
    if(old)block.u32.set(old.subarray(0,block.length*SPLAT_WORDS))
  }
  block.put=(placed,{length,index,first,count:size},level,{base,count})=>{
    const from=block.length,[x0,y0,z0]=base,x1=x0+count[0],y1=y0+count[1],z1=z0+count[2]
    for(let n=0;n<length;n++){
      const h=n*3,x=Math.max(first[h],x0),y=Math.max(first[h+1],y0),z=Math.max(first[h+2],z0)
      const nx=Math.min(first[h]+size[h],x1)-x,ny=Math.min(first[h+1]+size[h+1],y1)-y,nz=Math.min(first[h+2]+size[h+2],z1)-z
      if(!(nx>0&&ny>0&&nz>0))continue
      reserve(block.length+1)
      placed.write(block,block.length++,index[n],level,x,y,z,nx,ny,nz)
    }
    return [from,block.length]
  }
  return block
}
