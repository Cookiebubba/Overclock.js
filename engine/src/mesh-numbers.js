// What a mesh is made of, as numbers. Nothing here knows Three beyond the
// fields its attributes have, so it runs in a worker as well as in a page.

// An attribute without Three: {array, size, step (numbers from one vertex to
// the next), offset, count, normalized, half}.
export function plainAttribute(a){
  const data=a.isInterleavedBufferAttribute?a.data:null
  return {array:data?data.array:a.array,size:a.itemSize,step:data?data.stride:a.itemSize,offset:data?a.offset:0,count:a.count,
    normalized:!!a.normalized,half:!!a.isFloat16BufferAttribute}
}
export const fromHalf=h=>{
  const e=h>>10&31,m=h&1023,s=h&0x8000?-1:1
  return e===0?s*m*2**-24:e===31?m?NaN:s*Infinity:s*(1+m/1024)*2**(e-15)
}
// How to read number `k` of vertex `i`, as a shader would see it. (Three's own
// getComponent gives the bits of a half precision number, not its value.)
export function reader({array,step,offset,normalized,half}){
  if(half)return (i,k)=>fromHalf(array[i*step+offset+k])
  if(!normalized||array instanceof Float32Array)return (i,k)=>array[i*step+offset+k]
  const most=2**(8*array.BYTES_PER_ELEMENT-(/^Int/.test(array.constructor.name)?1:0))-1
  return (i,k)=>Math.max(-1,array[i*step+offset+k]/most)
}
export const readerOf=a=>reader(plainAttribute(a))
// All of an attribute as plain numbers. size: only so many of each vertex.
export function valuesOf(a,size=a.itemSize){
  const get=readerOf(a),out=new Float32Array(a.count*size)
  for(let i=0,k=0;i<a.count;i++)for(let j=0;j<size;j++)out[k++]=get(i,j)
  return out
}

// By how much a matrix (column major, from `o` on) can make anything longer,
// at most. For one that turns and scales that is its longest column. One that
// leans over as well can stretch what lies between two of them by more: such a
// matrix comes out where a thing is turned within one that is scaled unevenly.
export function stretchOf(m,o=0){
  const a=m[o],b=m[o+1],c=m[o+2],d=m[o+4],e=m[o+5],f=m[o+6],g=m[o+8],h=m[o+9],i=m[o+10]
  const x=Math.abs(a*d+b*e+c*f),y=Math.abs(a*g+b*h+c*i),z=Math.abs(d*g+e*h+f*i)
  return Math.sqrt(Math.max(a*a+b*b+c*c+x+y,d*d+e*e+f*f+x+z,g*g+h*h+i*i+y+z))
}
