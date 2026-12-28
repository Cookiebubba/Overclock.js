import {Data3DTexture,NearestFilter} from "../../node_modules/three/build/three.webgpu.js"
import {Fn,If,sampler,texture3D,vec4,wgslFn} from "../../node_modules/three/build/three.tsl.js"
import {hash} from './noise.js'

// Filter the same random field at several scales on a torus. Three
// box filters approximate a round kernel. A sliding sum keeps the
// cost independent of radius. Rotate the axes on every pass.
function cloudy(n){
  const seed=Float32Array.from({length:n**3},(_,k)=>(hash(k,71,1143)/2**32-.5))
  const work=new Float32Array(seed.length),mask=n-1
  function blur(src,dst,r){
    for(let row=0;row<n*n;row++){
      const start=row*n
      let sum=0
      for(let j=-r;j<=r;j++)sum+=src[start+(j&mask)]
      for(let i=0;i<n;i++){
        dst[row+i*n*n]=sum/(2*r+1)
        sum+=src[start+((i+r+1)&mask)]-src[start+((i-r)&mask)]
      }
    }
  }
  function scale(source,r){
    const a=new Float32Array(seed.length)
    blur(source,a,r)
    blur(a,work,r)
    blur(work,a,r)
    return a
  }
  const small=scale(seed,1)
  const medium=scale(scale(small,1),1)
  const large=scale(scale(scale(medium,3),2),2)
  return {small,medium,large}
}

// A section through folds in a continuous solid. A sharp change in
// relief at the edge of a lens leaves a bright lip over a darker hollow.
// Store all three gradient components for a face in any orientation.
export function iceField(){
  const n=64,cells=8,stride=n/cells,mask=n-1
  const {small,medium,large}=cloudy(n)
  const heights=new Float32Array(n**3)
  for(let k=0;k<heights.length;k++){
    const base=large[k]*96+medium[k]*14
    const cut=Math.min(1,Math.max(0,(base+.48)*1.3))
    const lip=cut*cut*(3-2*cut)
    heights[k]=.5+base*.075+lip*.18+medium[k]*2.9+small[k]*.31
  }
  const bytes=new Uint8Array(n**3*4),byte=x=>Math.max(0,Math.min(255,Math.round(x*255)))
  const sample=(x,y,z)=>heights[((z&mask)*n+(y&mask))*n+(x&mask)]
  for(let z=0,k=0;z<n;z++)for(let y=0;y<n;y++)for(let x=0;x<n;x++,k++){
    const s=.155*stride
    bytes[4*k]=byte(.5+s*(sample(x-1,y,z)-sample(x+1,y,z)))
    bytes[4*k+1]=byte(.5+s*(sample(x,y-1,z)-sample(x,y+1,z)))
    bytes[4*k+2]=byte(.5+s*(sample(x,y,z-1)-sample(x,y,z+1)))
    bytes[4*k+3]=byte((heights[k]-.58)*1.18+.5)
  }
  return {bytes,n,cells}
}

const read=wgslFn(`
fn iceCell(field: texture_3d<f32>, linearRepeat: sampler, at: vec3f) -> vec4f {
  return textureSampleLevel(field, linearRepeat, at, 0.0) - vec4f(0.5);
}`)

// Share the repeat sampler used for the mountain grain. The native
// binding needs no sampler of its own, even at the 16 sampler limit.
export function iceVolume(noise){
  const {bytes,n,cells}=iceField()
  const map=new Data3DTexture(bytes,n,n,n)
  map.name='Glacier relief'
  map.minFilter=map.magFilter=NearestFilter
  map.needsUpdate=true
  const field=texture3D(map),linearRepeat=sampler(noise)
  function sample(p,size,weight,visible){
    return Fn(()=>{
      const result=vec4(0).toVar()
      If(visible.and(weight.greaterThan(0)),()=>{
        result.assign(read({field,linearRepeat,at:p.div(size*cells)}).mul(weight))
      })
      return result
    })()
  }
  return {sample,dispose:()=>map.dispose()}
}
