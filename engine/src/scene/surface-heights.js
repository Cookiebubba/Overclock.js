function checkMesh({xs,zs,y}){
  if(y.length!==xs.length*zs.length||!y.every(Number.isFinite)||
    [xs,zs].some(lines=>lines.length<2||!lines.every((v,i)=>Number.isFinite(v)&&(!i||v>lines[i-1]))))
    throw RangeError('Invalid surface mesh')
}

function onFace(y,k,stride,u,v){
  const a=y[k],b=y[k+1],c=y[k+stride],d=y[k+stride+1]
  return u+v<=1?a+(b-a)*u+(c-a)*v:d+(c-d)*(1-u)+(b-d)*(1-v)
}

// Sparse positions such as roots or decals must land on the same faces
// as the lighting grid. Search non-uniform axes without resampling them.
export function surfaceHeightAt({xs,zs,y}){
  checkMesh({xs,zs,y})
  function index(lines,v){
    let lo=0,hi=lines.length-1
    if(!Number.isFinite(v)||v<lines[lo]||v>lines[hi])throw RangeError('Point outside surface mesh')
    while(hi-lo>1){
      const m=Math.floor((lo+hi)/2)
      if(lines[m]<=v)lo=m
      else hi=m
    }
    return lo
  }
  return (x,z)=>{
    const i=index(xs,x),j=index(zs,z)
    return onFace(y,i+j*xs.length,xs.length,(x-xs[i])/(xs[i+1]-xs[i]),(z-zs[j])/(zs[j+1]-zs[j]))
  }
}

// A regular lighting height map, sampled from a rectilinear mesh. The
// diagonal runs from (x+1,z) to (x,z+1), so each sample belongs to one
// of the two rendered triangles. Do not smooth a ledge or call the
// function that originally produced the vertices a second time.
export function surfaceHeights({xs,zs,y},{origin,cell,nx,nz}){
  checkMesh({xs,zs,y})
  if(!Number.isFinite(cell)||cell<=0||![nx,nz].every(n=>Number.isSafeInteger(n)&&n>=2)||
     !origin||origin.length!==2||!Array.from(origin).every(Number.isFinite))
    throw RangeError('Invalid lighting height grid')
  function axis(lines,start,count){
    if(start<lines[0]||start+cell*(count-1)>lines.at(-1))
      throw RangeError('Lighting heights must stay on the supplied mesh')
    const lower=new Uint32Array(count),weight=new Float64Array(count)
    for(let i=0,j=0;i<count;i++){
      const x=start+cell*i
      while(j+2<lines.length&&lines[j+1]<=x)j++
      lower[i]=j
      weight[i]=(x-lines[j])/(lines[j+1]-lines[j])
    }
    return {lower,weight}
  }
  const X=axis(xs,origin[0],nx),Z=axis(zs,origin[1],nz),stride=xs.length
  const heights=new Float32Array(nx*nz)
  for(let j=0,o=0;j<nz;j++){
    const row=Z.lower[j]*stride,v=Z.weight[j]
    for(let i=0;i<nx;i++,o++){
      const k=row+X.lower[i],u=X.weight[i]
      heights[o]=onFace(y,k,stride,u,v)
    }
  }
  return {heights,origin:[...origin],cell,nx,nz}
}
