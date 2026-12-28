// The cluster packer uses a power-of-two grid per mesh. A wide cluster
// may need a larger cell for its 16-bit offsets. Round *shared* positions
// to a grid that will fit either part, even if the cook changes the split.
// Operate on private world-space cook copies, never on the field or asset.
// No welding by proximity. In particular two close sheets stay separate.
const UNIT=1/1024,CHUNK=65536
const grid=(x,s)=>Math.floor(x/s+.5)*s
function hash(a,b,c){
  const x=Math.imul(a,73856093)^Math.imul(b,19349663)^Math.imul(c,83492791)
  return Math.imul(x^(x>>>16),0x7feb352d)
}

export async function alignSeams(shapes,breathe){
  const stats={meshes:0,vertices:0,maxStep:0}
  const parts=[]
  let largest=UNIT
  for(const {geometry:g,local} of shapes){
    if(local)continue
    const p=g.attributes.position.array,indices=g.index.array
    let x=Infinity,y=x,z=x,X=-x,Y=X,Z=X
    for(let start=0;start<indices.length;start+=CHUNK){
      for(let j=start,end=Math.min(start+CHUNK,indices.length);j<end;j++){
        const i=indices[j]*3,a=p[i],b=p[i+1],c=p[i+2]
        x=Math.min(x,a);y=Math.min(y,b);z=Math.min(z,c)
        X=Math.max(X,a);Y=Math.max(Y,b);Z=Math.max(Z,c)
      }
      if(breathe)await breathe()
    }
    const span=Math.max(X-x,Y-y,Z-z),reach=Math.max(X,Y,Z,-x,-y,-z)
    if(!Number.isFinite(span))throw RangeError('Invalid cluster geometry bounds')
    let step=UNIT
    while(span>65534*step||reach>(1e9-1)*step)step*=2
    parts.push({p,indices,span,reach,step})
    largest=Math.max(largest,step)
  }
  if(parts.length<2||largest===UNIT)return stats
  // Reserve the movement of both ends if a third, wider part shares
  // another join. No cluster can have a greater range than its mesh.
  let count=0
  for(const part of parts){
    while(part.span+largest>65535*part.step||part.reach+largest/2>1e9*part.step)part.step*=2
    if(part.step>UNIT)count+=Math.min(part.indices.length,part.p.length/3)
  }

  // Only index the wide parts. Keep the original values for exact matches
  // (including signed zero) until all neighbours have been considered.
  const slots=new Uint32Array(2**Math.ceil(Math.log2(count*2)))
  const partOf=new Uint32Array(count),vertex=new Uint32Array(count),shared=new Uint8Array(count)
  let used=0
  parts.sort((a,b)=>b.step-a.step)
  for(let pass=0;pass<2;pass++){
    for(let n=0;n<parts.length;n++){
      const part=parts[n],{p,indices,step}=part
      if(pass===1&&step===UNIT)break
      const bits=new Uint32Array(p.buffer,p.byteOffset,p.length)
      for(let start=0;start<indices.length;start+=CHUNK){
        for(let j=start,end=Math.min(start+CHUNK,indices.length);j<end;j++){
          const i=indices[j]*3,a=p[i],b=p[i+1],c=p[i+2]
          const h=hash(a===0?0:bits[i],b===0?0:bits[i+1],c===0?0:bits[i+2])
          let at=(h^(h>>>16))&(slots.length-1)
          while(slots[at]){
            const k=slots[at]-1,owner=partOf[k],o=parts[owner],q=o.p,v=vertex[k]
            if(q[v]===a&&q[v+1]===b&&q[v+2]===c){
              if(owner!==n)shared[k]=1
              if(shared[k]&&(pass===0?owner!==n:owner===n)){
                const s=o.step,A=grid(a,s),B=grid(b,s),C=grid(c,s)
                if(A!==a||B!==b||C!==c){
                  if(!part.out){part.out=p.slice();stats.meshes++}
                  const out=part.out
                  if(out[i]===a&&out[i+1]===b&&out[i+2]===c)stats.vertices++
                  out[i]=A;out[i+1]=B;out[i+2]=C
                  stats.maxStep=Math.max(stats.maxStep,s)
                }
              }
              break
            }
            at=(at+1)&(slots.length-1)
          }
          if(!slots[at]&&step>UNIT&&!pass){
            partOf[used]=n;vertex[used]=i;slots[at]=++used
          }
        }
        if(breathe)await breathe()
      }
    }
  }
  for(const {p,out} of parts)if(out)p.set(out)
  return stats
}
