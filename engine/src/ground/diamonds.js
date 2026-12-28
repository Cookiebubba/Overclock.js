// Incremental longest-edge bisection for regular terrain. Each new sample
// bisects a shared hypotenuse. Split BOTH incident triangles together so
// there is never a T junction. The unedited root grid is implicit. Entries
// in waiting are the children which might be split again, by midpoint.
export function diamonds(cols,rows,step,vertex,face){
  const width=cols*step,height=rows*step,stride=width+1
  if(!Number.isSafeInteger(stride*(height+1))||step<1||step>2**26||step&(step-1))
    throw RangeError('Invalid ground grid spacing')
  const added=new Map(),waiting=new Map()
  let points=(cols+1)*(rows+1),triangles=cols*rows*2
  const key=(x,z)=>x+z*stride
  function index(k){
    const x=k%stride,z=(k-x)/stride
    return x%step||z%step?added.get(k):x/step+z/step*(cols+1)
  }
  function child(slot,a,b,c){
    face(slot,index(a),index(b),index(c))
    const delta=Math.abs(b-c)
    // Unit square diagonals are terminal. All other hypotenuses have
    // integer midpoints (the grid power of two halves at every level).
    if((delta===stride-1||delta===stride+1)&&Math.abs(b%stride-c%stride)===1)return
    const mid=(b+c)/2,prior=waiting.get(mid)
    waiting.set(mid,{slot,a,b,c,prior})
  }
  function ensure(x,z){
    if(x<0||x>width||z<0||z>height)return
    const k=key(x,z)
    if(added.has(k)||!(x%step||z%step))return
    // The low bit identifies the parent squares without traversing the
    // tree from its root. An edge needs the two adjacent square centres.
    // A centre needs the two edge midpoints opposite its diagonal.
    const bits=x|z,h=bits&-bits
    let halves
    if((x&h)&&(z&h)){
      if(2*h===step){
        const slot=2*(Math.floor(x/step)+Math.floor(z/step)*cols)
        const nw=k-h*(1+stride),ne=nw+step,sw=nw+step*stride,se=sw+step
        halves={slot,a:nw,b:sw,c:ne,prior:{slot:slot+1,a:se,b:ne,c:sw}}
      }else{
        const d=((x^z)&(h*2))?-h:h
        ensure(x-h,z+d);ensure(x+h,z-d)
      }
    }else if(x&h){
      ensure(x,z-h);ensure(x,z+h)
    }else{
      ensure(x-h,z);ensure(x+h,z)
    }
    halves??=waiting.get(k)
    waiting.delete(k)
    const id=points++
    added.set(k,id)
    vertex(id,index(halves.b),index(halves.c),x,z)
    for(let f=halves;f;f=f.prior){
      child(f.slot,k,f.a,f.b)
      child(triangles++,k,f.c,f.a)
    }
  }
  return {ensure,lookup:(x,z)=>index(key(x,z)),
    get points(){return points},get triangles(){return triangles}}
}
