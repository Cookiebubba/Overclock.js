// Collapse short edges *after* cutting the rock. Each removed vertex
// travels directly to a permanent neighbour. Independent workers can
// reproduce the same end points without exchanging a mesh.
const successor=k=>k%3===2?k-2:k+1

function destinations({position:p,rise,index},cell,record){
  const count=p.length/3
  const head=new Int32Array(count).fill(-1),next=new Int32Array(index.length)
  const locked=new Uint8Array(count),parent=new Uint32Array(count)
  const q=new Float32Array(p.length)
  for(let k=0;k<p.length;k++)q[k]=p[k]+rise[k]
  for(let k=0;k<index.length;k++){
    next[k]=head[index[k]]
    head[index[k]]=k
  }
  // Pin the rims, including holes where buried triangles were skipped.
  // A source cannot serve as a target or move twice.
  for(let v=0;v<count;v++){
    parent[v]=v
    for(let k=head[v];k!==-1;k=next[k]){
      const b=index[successor(k)]
      let j=head[b]
      while(j!==-1&&index[successor(j)]!==v)j=next[j]
      if(j===-1)locked[v]=locked[b]=1
    }
  }
  // Keep motion inside the original terrain triangle. On an edge
  // shared by two terrain faces, slide along that same edge only.
  const epsilon=(Math.max(1,Math.abs(p[0]),Math.abs(p[2]))+16*cell)*1.5e-7
  const same=(a,b)=>Math.abs(a-Math.round(a/cell)*cell)>epsilon||Math.abs(a-b)<=2*epsilon

  // Verify the entire straight path, including other corners already
  // moving to their destinations. Project onto the original face.
  // Signed double area is quadratic in the weight. Its start, middle
  // Bernstein coefficient and end must all have the original sign.
  function cost(v,to){
    const a=v*3,d=to*3
    if(!same(p[a],p[d])||!same(p[a+2],p[d+2])||!same(p[a]+p[a+2],p[d]+p[d+2]))return Infinity
    const x=q[d]-q[a],y=q[d+1]-q[a+1],z=q[d+2]-q[a+2]
    const length2=x*x+y*y+z*z
    // Limit both travel and distance from each incident face plane.
    // Prefer the flatter move, breaking ties towards the short edge.
    if(length2>.24**2)return Infinity
    let error=0
    for(let k=head[v];k!==-1;k=next[k]){
      const j=successor(k),b=index[j]*3,c=index[successor(j)]*3
      const e=parent[b/3]*3,f=parent[c/3]*3
      const bx=q[b]-q[a],by=q[b+1]-q[a+1],bz=q[b+2]-q[a+2]
      const cx=q[c]-q[a],cy=q[c+1]-q[a+1],cz=q[c+2]-q[a+2]
      const nx=by*cz-bz*cy,ny=bz*cx-bx*cz,nz=bx*cy-by*cx
      const area2=nx*nx+ny*ny+nz*nz
      const normal=x*nx+y*ny+z*nz
      if(!area2||normal*normal>.035**2*area2)return Infinity
      error=Math.max(error,normal*normal/area2)
      const ex=q[e]-q[d],ey=q[e+1]-q[d+1],ez=q[e+2]-q[d+2]
      const fx=q[f]-q[d],fy=q[f+1]-q[d+1],fz=q[f+2]-q[d+2]
      const live=d!==e&&e!==f&&f!==d
      if(live&&(ey*fz-ez*fy)*nx+(ez*fx-ex*fz)*ny+(ex*fy-ey*fx)*nz<=0)return Infinity
      if((ey*cz-ez*cy+by*fz-bz*fy)*nx+(ez*cx-ex*cz+bz*fx-bx*fz)*ny+
        (ex*cy-ey*cx+bx*fy-by*fx)*nz<0)return Infinity
      // The buried footprint winds clockwise in x,z. Keep it a
      // partition of the terrain even when a lip turns underneath.
      const u=p[e]-p[d],w=p[e+2]-p[d+2],r=p[f]-p[d],s=p[f+2]-p[d+2]
      if((live&&w*r<=u*s)||w*(p[c]-p[a])+(p[b+2]-p[a+2])*r<u*(p[c+2]-p[a+2])+(p[b]-p[a])*s)return Infinity
    }
    return error+length2*.01
  }
  for(let v=0;v<count;v++){
    if(locked[v])continue
    let best=Infinity,id=v,edge=-1
    for(let k=head[v];k!==-1;k=next[k]){
      const b=index[successor(k)]
      if(parent[b]!==b)continue
      const score=cost(v,b)
      if(score<best){best=score;id=b;edge=k}
    }
    parent[v]=id
    locked[id]=1
    if(record&&edge!==-1)record[edge>>>5]|=1<<(edge&31)
  }
  return parent
}

// The two streams cut the same triangles in the same order. Each set
// bit marks a directed edge of the original index buffer. Its first
// vertex moves to its second, which must be a permanent neighbour.
function replay({index,position},moves){
  if(!(moves instanceof Uint32Array)||moves.length!==Math.ceil(index.length/32))
    throw Error('Mismatched shelf collapse record')
  const parent=new Uint32Array(position.length/3)
  for(let v=0;v<parent.length;v++)parent[v]=v
  for(let i=0;i<moves.length;i++){
    let bits=moves[i]
    while(bits){
      const bit=31-Math.clz32(bits),k=i*32+bit
      if(k>=index.length)throw Error('Invalid shelf collapse edge')
      parent[index[k]]=index[successor(k)]
      bits^=1<<bit
    }
  }
  return parent
}

export function collapseShelves(patch,cell,targets=false,{record=false,moves,indexed=false}={}){
  const {index}=patch
  const saved=record&&!targets?new Uint32Array(Math.ceil(index.length/32)):null
  const parent=targets&&moves?replay(patch,moves):destinations(patch,cell,saved)
  const channels=['position','rise','color','normal']
  if(targets&&indexed){
    // A destination is always a vertex in this very mesh. Group each
    // vertex into three vec4s so a shader can read either endpoint.
    const vertices=new Float32Array(parent.length*12)
    for(let k=0;k<channels.length;k++){
      const src=patch[channels[k]]
      for(let i=0,j=k*3;i<src.length;i+=3,j+=12){
        vertices[j]=src[i];vertices[j+1]=src[i+1];vertices[j+2]=src[i+2]
      }
    }
    return {asset:patch.asset,faces:patch.faces,index,vertices,farIndex:parent}
  }
  if(targets){
    for(const key of channels){
      const src=patch[key],dst=new Float32Array(src.length)
      for(let v=0;v<parent.length;v++)for(let j=0;j<3;j++)dst[3*v+j]=src[3*parent[v]+j]
      patch['far'+key[0].toUpperCase()+key.slice(1)]=dst
    }
    return patch
  }
  let n=0
  const remap=new Uint32Array(parent.length)
  for(let v=0;v<parent.length;v++)if(v===parent[v])remap[v]=n++
  const coarse={asset:patch.asset,faces:patch.faces}
  if(saved)coarse.moves=saved
  for(const key of channels){
    const src=patch[key],dst=coarse[key]=new Float32Array(n*3)
    for(let v=0;v<parent.length;v++)if(v===parent[v])
      for(let j=0;j<3;j++)dst[3*remap[v]+j]=src[3*v+j]
  }
  let end=0
  for(let i=0;i<index.length;i+=3){
    const a=remap[parent[index[i]]],b=remap[parent[index[i+1]]],c=remap[parent[index[i+2]]]
    if(a===b||b===c||a===c)continue
    index[end++]=a;index[end++]=b;index[end++]=c
  }
  const Index=n>65535?Uint32Array:Uint16Array
  coarse.index=new Index(index.subarray(0,end))
  return coarse
}
