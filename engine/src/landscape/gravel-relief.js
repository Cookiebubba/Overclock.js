// Subdivide a gravel fan with an edge shared by each pair of
// neighbours. At zero weight, positions and colours interpolate the
// original triangles. At full weight the middle of each edge follows
// the cubic whose end tangents lie in the two vertex tangent planes.
export function roundedGravel(patch,{amount,minWidth},height){
  const {index:ids,position:p,normal:n,color:c,burial:b}=patch
  const max=b.length+5*(ids.length/9)
  const position=new Float32Array(max*3),normal=new Float32Array(max*3)
  const color=new Float32Array(max*3),burial=new Float32Array(max)
  const rise=new Float32Array(max*3),raisedNormal=new Float32Array(max*3)
  const Index=max>65535?Uint32Array:Uint16Array,index=new Index(ids.length*4)
  position.set(p);normal.set(n);color.set(c);burial.set(b);raisedNormal.set(n)
  let vertices=b.length,indices=0

  function midpoint(a,d,rim=false){
    const i=3*a,j=3*d,k=3*vertices
    const x=p[j]-p[i],y=p[j+1]-p[i+1],z=p[j+2]-p[i+2]
    const dot=u=>x*n[u]+y*n[u+1]+z*n[u+2]
    const left=dot(i),right=dot(j)
    const slope=(left+right)/(x*x+y*y+z*z)
    let length=0
    for(let t=0;t<3;t++){
      const u=i+t,v=j+t
      position[k+t]=.5*(p[u]+p[v])
      color[k+t]=.5*(c[u]+c[v])
      normal[k+t]=.5*(n[u]+n[v])
      rise[k+t]=amount*.125*(right*n[v]-left*n[u])
      // Blend the two normals, removing the component along the
      // original edge to follow the crest of the curve.
      const q=n[u]+n[v]-amount*slope*(p[v]-p[u])
      raisedNormal[k+t]=q
      length+=q*q
    }
    const inv=1/Math.sqrt(Math.max(1e-20,length))
    for(let t=0;t<3;t++)raisedNormal[k+t]*=inv
    if(rim){
      // Keep the skirt beneath the actual ground, including where
      // it crosses the diagonal of a different terrain triangle.
      const ground=height(position[k]+rise[k],position[k+2]+rise[k+2])
      rise[k+1]=amount*Math.min(0,ground-.00035-position[k+1])
    }else rise[k+1]=Math.min(rise[k+1],.28*b[a])
    burial[vertices]=b[a]
    return vertices++
  }

  function split(a,b,c,ab,bc,ca){
    index[indices++]=a;index[indices++]=ab;index[indices++]=ca
    index[indices++]=b;index[indices++]=bc;index[indices++]=ab
    index[indices++]=c;index[indices++]=ca;index[indices++]=bc
    index[indices++]=ab;index[indices++]=bc;index[indices++]=ca
  }

  // Check the entire morph. The signed projected area is quadratic
  // in weight. Positivity of all three Bernstein coefficients bounds
  // it away from a fold, even when an edge is short after rounding.
  function valid(first){
    for(let q=first;q<indices;q+=3){
      const i=index[q]*3,j=index[q+1]*3,k=index[q+2]*3
      const a=position[j]-position[i],b=position[j+2]-position[i+2]
      const c=position[k]-position[i],d=position[k+2]-position[i+2]
      const u=a+rise[j]-rise[i],v=b+rise[j+2]-rise[i+2]
      const w=c+rise[k]-rise[i],z=d+rise[k+2]-rise[i+2]
      if(b*c-a*d<=0||v*w-u*z<=0||v*c-u*d+b*w-a*z<=0)return false
    }
    return true
  }

  // One sector has a lower pair of triangles and a triangle up
  // to the crown. Retain the coarse fan for very small chips.
  for(let q=0;q<ids.length;){
    const start=ids[q],centre=ids[q+6],m=(centre-start)/2,end=q+9*m
    if(!Number.isInteger(m)||m<3||end>ids.length||centre>=b.length)
      throw Error('Invalid gravel fan')
    let span=0
    for(let i=start;i<centre;i+=2){
      const dx=p[3*i]-p[3*centre],dz=p[3*i+2]-p[3*centre+2]
      span=Math.max(span,dx*dx+dz*dz)
    }
    const first=indices,next=vertices
    if(4*span>=minWidth*minWidth){
      for(let k=0;k<m;k++){
        const a=start+2*k,d=start+2*((k+1)%m)
        midpoint(a,a+1)
        midpoint(a+1,centre)
        midpoint(a,d,true)
        midpoint(a,d+1)
        midpoint(a+1,d+1)
      }
      for(let k=0;k<m;k++){
        const a=start+2*k,d=start+2*((k+1)%m)
        const v=next+5*k,w=next+5*((k+1)%m)
        split(a,d,d+1,v+2,w,v+3)
        split(a,d+1,a+1,v+3,v+4,v)
        split(centre,a+1,d+1,v+1,v+4,w+1)
      }
      if(!valid(first)){vertices=next;indices=first}
    }
    if(vertices===next){
      index.set(ids.subarray(q,end),indices)
      indices+=end-q
    }
    q=end
  }
  // Slice the unused capacity before transferring the buffers.
  const trim=v=>v.slice(0,vertices*3)
  return {index:index.slice(0,indices),position:trim(position),color:trim(color),normal:trim(normal),
    raisedNormal:trim(raisedNormal),rise:trim(rise),burial:burial.slice(0,vertices)}
}
