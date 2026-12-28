// Browser worker and Node fixture share the same transform. Inputs are
// RGBA bytes in texture orientation. The output is largest level first.
const linear=Float32Array.from({length:256},(_,i)=>{
  const x=i/255
  return x<=.04045?x/12.92:((x+.055)/1.055)**2.4
})
const srgb=x=>x<=.0031308?x*12.92:1.055*x**(1/2.4)-.055

export function mipBytes(size){
  if(!Number.isInteger(size)||size<1||size>4096||(size&(size-1)))throw RangeError('Expected square power of two')
  return 4*(4*size*size-1)/3
}

export function scanMips(size,diffuse,normal,rough,height){
  const length=mipBytes(size),output=new Uint8ClampedArray(length*2)
  for(const pixels of [diffuse,normal,rough,height]){
    if(pixels.length!==size*size*4)throw Error('Mismatched scan dimensions')
  }
  // Reuse one channel buffer. Each reduced level overwrites the head
  // after the corresponding source row has been consumed.
  function reduce(a,n){
    for(let y=0;y<n;y+=2)for(let x=0;x<n;x+=2){
      const p=y*n+x
      a[(y*n>>2)+(x>>1)]=.25*(a[p]+a[p+1]+a[p+n]+a[p+n+1])
    }
  }
  const a=new Float32Array(size*size)
  for(let c=0;c<3;c++){
    for(let i=0;i<a.length;i++)a[i]=linear[diffuse[4*i+c]]
    let base=0
    for(let n=size;n>=1;n>>=1){
      for(let i=0;i<n*n;i++){
        output[base+4*i+c]=255*srgb(a[i])
        if(!c)output[base+4*i+3]=255
      }
      base+=4*n*n
      if(n>1)reduce(a,n)
    }
  }
  const x=a,y=new Float32Array(a.length),z=new Float32Array(a.length)
  const r=new Float32Array(a.length),h=new Float32Array(a.length)
  for(let i=0;i<a.length;i++){
    x[i]=normal[4*i]/127.5-1;y[i]=normal[4*i+1]/127.5-1;z[i]=normal[4*i+2]/127.5-1
    r[i]=rough[4*i]/255;h[i]=height[4*i]/255
  }
  let base=length
  for(let n=size;n>=1;n>>=1){
    for(let i=0;i<n*n;i++){
      const d=Math.max(1e-6,Math.sqrt(x[i]*x[i]+y[i]*y[i]+z[i]*z[i]))
      output[base++]=127.5*(x[i]/d+1)
      output[base++]=127.5*(y[i]/d+1)
      output[base++]=255*Math.sqrt(r[i]**2+Math.max(0,1-d)*.3)
      output[base++]=255*h[i]
    }
    if(n>1)for(const channel of [x,y,z,r,h])reduce(channel,n)
  }
  return output
}
