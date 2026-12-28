// The ground a thing stands on, as seen from above: how high its bare shape
// is, for layers that have to know where the thing comes out of it, such as
// soil that has gathered at the foot of a wall. What relief the ground itself
// has comes on top of that (evaluate.js).
import {DataTexture,FloatType,NearestFilter,RedFormat,Vector2,Vector4} from "../../node_modules/three/build/three.webgpu.js"
import {If,ivec2,mix,texture,uniform,vec2} from "../../node_modules/three/build/three.tsl.js"

// things: [{shape,matrix}], shapes from patchesOf. Returns the highest place of
// them over every cell of a grid, and nothing (NaN) where there is none.
export function fromAbove(things,{cell=.125,most=1024}={}){
  let lo=[Infinity,Infinity],hi=[-Infinity,-Infinity],low=Infinity,high=-Infinity
  const faces=[]
  for(const {shape,matrix} of things){
    const e=matrix.elements,at=i=>{const [x,y,z]=shape.corners.subarray(i*16,i*16+3);return [e[0]*x+e[4]*y+e[8]*z+e[12],e[1]*x+e[5]*y+e[9]*z+e[13],e[2]*x+e[6]*y+e[10]*z+e[14]]}
    for(let i=0;i<shape.count;i++){
      const t=[0,1,2].map(k=>at(shape.patches[i*4+k]));faces.push(t)
      for(const [x,y,z] of t){lo=[Math.min(lo[0],x),Math.min(lo[1],z)];hi=[Math.max(hi[0],x),Math.max(hi[1],z)];low=Math.min(low,y);high=Math.max(high,y)}
    }
  }
  if(!faces.length)return null
  const size=Math.max(cell,(hi[0]-lo[0])/(most-1),(hi[1]-lo[1])/(most-1),1e-6)
  // One height everywhere needs no picture.
  if(high-low<1e-4)return {flat:high,lo,hi,at:()=>high}
  const w=Math.ceil((hi[0]-lo[0])/size)+1,h=Math.ceil((hi[1]-lo[1])/size)+1,data=new Float32Array(w*h).fill(NaN)
  for(const [a,b,c] of faces){
    const d=(b[2]-c[2])*(a[0]-c[0])+(c[0]-b[0])*(a[2]-c[2]);if(Math.abs(d)<1e-12)continue
    const range=(k,o,n)=>[Math.max(0,Math.floor((Math.min(a[k],b[k],c[k])-o)/size)),Math.min(n-1,Math.ceil((Math.max(a[k],b[k],c[k])-o)/size))],[x0,x1]=range(0,lo[0],w),[z0,z1]=range(2,lo[1],h)
    for(let j=z0;j<=z1;j++)for(let i=x0;i<=x1;i++){
      const x=lo[0]+i*size,z=lo[1]+j*size,u=((b[2]-c[2])*(x-c[0])+(c[0]-b[0])*(z-c[2]))/d,v=((c[2]-a[2])*(x-c[0])+(a[0]-c[0])*(z-c[2]))/d,k=-1e-4
      if(u<k||v<k||1-u-v<k)continue
      const y=a[1]*u+b[1]*v+c[1]*(1-u-v)
      if(!(data[j*w+i]>=y))data[j*w+i]=y
    }
  }
  // Holes take over from what is next to them.
  for(let turn=0;turn<w+h&&data.some(Number.isNaN);turn++){
    const old=data.slice()
    for(let j=0;j<h;j++)for(let i=0;i<w;i++)if(Number.isNaN(old[j*w+i])){
      let s=0,n=0;for(const [x,z] of [[1,0],[-1,0],[0,1],[0,-1]]){const p=i+x,q=j+z,v=p<0||q<0||p>=w||q>=h?NaN:old[q*w+p];if(!Number.isNaN(v)){s+=v;n++}}
      if(n)data[j*w+i]=s/n
    }
    if(turn>8&&!old.some((v,i)=>Number.isNaN(v)&&!Number.isNaN(data[i])))break
  }
  for(let i=0;i<data.length;i++)if(Number.isNaN(data[i]))data[i]=low
  const get=(i,j)=>data[Math.min(h-1,Math.max(0,j))*w+Math.min(w-1,Math.max(0,i))]
  return {flat:null,lo,hi,size,w,h,data,at(x,z){const p=(x-lo[0])/size,q=(z-lo[1])/size,i=Math.floor(p),j=Math.floor(q),u=Math.min(1,Math.max(0,p-i)),v=Math.min(1,Math.max(0,q-j));return (get(i,j)*(1-u)+get(i+1,j)*u)*(1-v)+(get(i,j+1)*(1-u)+get(i+1,j+1)*u)*v}}
}

// The same for shaders. things(): what the ground is made of now; asked again
// whenever `refresh` is called.
export function footing(things){
  const level=uniform(0),place=uniform(new Vector4(0,0,1,0)),last=uniform(new Vector2()),blank=new DataTexture(new Float32Array(1),1,1,RedFormat,FloatType),map=texture(blank)
  let its=null,made=null
  blank.needsUpdate=true
  const next={
    refresh(){
      its=fromAbove(things());made?.dispose();made=null
      if(!its||its.flat!==null){level.value=its?.flat??0;map.value=blank;place.value.set(0,0,1,0);last.value.set(0,0);return}
      made=new DataTexture(its.data,its.w,its.h,RedFormat,FloatType);made.minFilter=made.magFilter=NearestFilter;made.unpackAlignment=4;made.needsUpdate=true
      map.value=made;level.value=0;place.value.set(its.lo[0],its.lo[1],its.size,1);last.value.set(its.w-1,its.h-1)
    },
    at(x,z){return its?its.at(x,z):0},
    // xz: a vec2 in the world.
    height(xz){
      const p=xz.sub(place.xy).div(place.z).clamp(vec2(0),last).toVar(),b=p.floor().toVar(),f=p.sub(b).toVar(),read=(i,j)=>map.load(ivec2(b.add(vec2(i,j)).min(last))).x
      return level.add(mix(mix(read(0,0),read(1,0),f.x),mix(read(0,1),read(1,1),f.x),f.y).mul(place.w)).toVar()
    },
    // How much it rises along x and along z.
    tilt(xz){
      const out=vec2(0).toVar(),e=place.z,rise=(x,z)=>next.height(xz.add(vec2(x,z))).sub(next.height(xz.sub(vec2(x,z))))
      If(place.w.greaterThan(0),()=>{out.assign(vec2(rise(e,0),rise(0,e)).div(e.mul(2)))})
      return out
    },
    dispose(){made?.dispose();blank.dispose()},
  }
  next.refresh()
  return next
}
