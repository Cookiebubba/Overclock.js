import {DataTexture,DataUtils,HalfFloatType,LinearFilter,RedFormat} from "../../node_modules/three/build/three.webgpu.js"

export function pressMap(width,height,name='marks'){
  const map=new DataTexture(new Uint16Array(width*height),width,height,RedFormat,HalfFloatType)
  return Object.assign(map,{name,minFilter:LinearFilter,magFilter:LinearFilter})
}

// A picture of one number to a texel, size metres wide, its middle at the
// middle of the ground. 1: pressed in as far as it goes. Less than 0: pushed up.
export function sheet(size,n=2048){
  const values=new Float32Array(n*n),map=pressMap(n,n),half=map.image.data
  const per=n/size
  return {map,values,n,size,
    // f(x,z): what is pressed in at a place, metres from the middle of the mark
    // and turned with it. What is deeper stays, and what is pushed up lies on it.
    press(x,z,turn,reach,f){
      const c=Math.cos(turn),s=Math.sin(turn),i0=Math.max(0,Math.floor((x-reach)*per+n/2)),i1=Math.min(n-1,Math.ceil((x+reach)*per+n/2)),j0=Math.max(0,Math.floor((z-reach)*per+n/2)),j1=Math.min(n-1,Math.ceil((z+reach)*per+n/2))
      for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
        const p=(i+.5-n/2)/per-x,q=(j+.5-n/2)/per-z,v=f(p*c+q*s,q*c-p*s),k=j*n+i,old=values[k]
        if(v)values[k]=v>0?Math.max(old,v):old>0?old:Math.min(old,v)
      }
    },
    done(){for(let i=0;i<half.length;i++)half[i]=DataUtils.toHalfFloat(values[i]);map.needsUpdate=true;return map}}
}
export {boot,tyre} from './tread.js'
