import {DataTexture,RepeatWrapping,LinearMipmapLinearFilter,LinearFilter} from "../../node_modules/three/build/three.webgpu.js"

// Tiled grains. The first two channels describe the slope of a fractured
// grain, the third its shade, the last the voids where fines collect.
// Prefilter together so that an unresolved grain loses its highlight.
export function grains(seed){
  const n=256,cells=32
  let state=seed>>>0
  function draw(){
    state=(Math.imul(state,1664525)+1013904223)>>>0
    return state/4294967296
  }
  const values=Float32Array.from({length:cells*cells*5},draw)
  const data=new Uint8ClampedArray(n*n*4)
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const u=x*cells/n,v=y*cells/n,ix=Math.floor(u),iy=Math.floor(v)
    let r=10,s=10,a=0,b=0,id=0
    for(let j=iy-1;j<=iy+1;j++)for(let i=ix-1;i<=ix+1;i++){
      const k=5*((i+cells)%cells+cells*((j+cells)%cells))
      const dx=u-i-values[k],dy=v-j-values[k+1]
      const d=dx*dx+dy*dy
      if(d<r){s=r;r=d;a=dx;b=dy;id=k}
      else if(d<s)s=d
    }
    const k=(y*n+x)*4,edge=Math.min(1,(s-r)*8)
    const grit=draw()-.5
    data[k]=128+a*109+(values[id+3]-.5)*75+grit*55
    data[k+1]=128+b*109+(values[id+4]-.5)*75+(draw()-.5)*55
    data[k+2]=67+values[id+2]*118+grit*66
    data[k+3]=255*edge*(1-.34*r)
  }
  return Object.assign(new DataTexture(new Uint8Array(data.buffer),n,n),{
    name:'Ground grains',wrapS:RepeatWrapping,wrapT:RepeatWrapping,generateMipmaps:true,
    minFilter:LinearMipmapLinearFilter,magFilter:LinearFilter,anisotropy:4,needsUpdate:true})
}
