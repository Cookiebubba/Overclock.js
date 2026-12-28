// Some detail levels keep a sample of the branches and enlarge each
// one. Equal total area is a poor match for overlapping needles. Adjust
// only the size of each disconnected piece, preserving its centre,
// the choice of surviving pieces, texture coordinates and normals.
// Non-indexed meshes have one piece per triangle.
export function scalePieces(position,index,scale){
  if(position.length%3||(index?.length??0)%3||!Number.isFinite(scale)||scale<=0)
    throw RangeError('Invalid piece scale or geometry')
  const n=position.length/3,root=new Uint32Array(n)
  for(let i=0;i<n;i++)root[i]=i
  function find(a){
    while(root[a]!==a){root[a]=root[root[a]];a=root[a]}
    return a
  }
  if(index){
    for(let i=0;i<index.length;i+=3){
      const a=index[i],b=index[i+1],c=index[i+2]
      if(!Number.isInteger(a)||!Number.isInteger(b)||!Number.isInteger(c)||Math.min(a,b,c)<0||Math.max(a,b,c)>=n)throw RangeError('Bad piece index')
      const r=find(a)
      root[find(b)]=r
      root[find(c)]=r
    }
  }else{
    if(n%3)throw RangeError('Expected whole triangles')
    for(let i=0;i<n;i++)root[i]=i-i%3
  }
  const sum=new Float64Array(n*4),result=new Float32Array(n*3)
  for(let i=0;i<n;i++){
    const r=root[i]=find(i)
    for(let j=0;j<3;j++)sum[r*4+j]+=position[i*3+j]
    sum[r*4+3]++
  }
  for(let i=0;i<n;i++)for(let j=0;j<3;j++){
    const c=sum[root[i]*4+j]/sum[root[i]*4+3]
    result[i*3+j]=c+(position[i*3+j]-c)*scale
  }
  return result
}
