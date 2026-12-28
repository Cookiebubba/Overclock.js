import {Box3,BufferAttribute} from "../node_modules/three/build/three.module.js"

// Fresh generated surfaces use indexed triangles and packed XYZ floats.
// Keep the area weights and order of accumulation of BufferGeometry.
// Round once per addition, then finish the normals and bounds together.
export function finishIndexedSurface(geometry,{bounds=false}={}){
  const position=geometry.attributes.position
  if(geometry.index?.itemSize!==1||geometry.index.isInterleavedBufferAttribute||geometry.index.count%3||
     position?.itemSize!==3||
     !(position.array instanceof Float32Array)||position.isInterleavedBufferAttribute)
    throw TypeError('Expected packed indexed XYZ positions')
  const p=position.array,t=geometry.index.array,n=new Float32Array(p.length)
  for(let i=0;i<t.length;i+=3){
    const a=t[i]*3,b=t[i+1]*3,c=t[i+2]*3
    const x=p[c]-p[b],y=p[c+1]-p[b+1],z=p[c+2]-p[b+2]
    const u=p[a]-p[b],v=p[a+1]-p[b+1],w=p[a+2]-p[b+2]
    const nx=y*w-z*v,ny=z*u-x*w,nz=x*v-y*u
    n[a]+=nx;n[a+1]+=ny;n[a+2]+=nz
    n[b]+=nx;n[b+1]+=ny;n[b+2]+=nz
    n[c]+=nx;n[c+1]+=ny;n[c+2]+=nz
  }
  let lx=Infinity,ly=Infinity,lz=Infinity,hx=-Infinity,hy=-Infinity,hz=-Infinity
  for(let i=0;i<p.length;i+=3){
    const x=n[i],y=n[i+1],z=n[i+2]
    const k=1/(Math.sqrt(x*x+y*y+z*z)||1)
    n[i]=x*k;n[i+1]=y*k;n[i+2]=z*k
    if(bounds){
      lx=Math.min(lx,p[i]);ly=Math.min(ly,p[i+1]);lz=Math.min(lz,p[i+2])
      hx=Math.max(hx,p[i]);hy=Math.max(hy,p[i+1]);hz=Math.max(hz,p[i+2])
    }
  }
  const normal=new BufferAttribute(n,3)
  normal.needsUpdate=true
  geometry.setAttribute('normal',normal)
  if(bounds){
    const box=geometry.boundingBox=new Box3()
    box.min.set(lx,ly,lz)
    box.max.set(hx,hy,hz)
  }
}
