// Anything a worker can answer with, as few bytes, and back.
//
//   const bytes=await pressed(value)   numbers, texts, lists, plain objects and typed arrays in any order
//   const same=await opened(bytes)     every number the same to the bit, every array a buffer of its own
//
// Deflate alone finds little in heights, corners and weights: their bytes hardly
// ever repeat. So each array is first written as what its neighbours do not
// already say, and its bytes are sorted by how much they tell: all highest
// bytes, then the next. Which neighbours, that is tried out for each array. A
// tile of ground ends up at a fifth of its size, trees at two thirds.
const TYPES=[Int8Array,Uint8Array,Uint8ClampedArray,Int16Array,Uint16Array,Int32Array,Uint32Array,Float32Array,Float64Array]
// How an array is guessed: nothing, the number `each` before, the plane through
// the three neighbours in a grid, or the middle one of those three guesses.
const NOTHING=0,BEFORE=1,PLANE=2,MIDDLE=3

// Of an array as whole numbers of its own width (a Float64 as two of 32 bits).
const words=a=>{
  const n=a.BYTES_PER_ELEMENT,Kind=n===1?Uint8Array:n===2?Uint16Array:Uint32Array
  return new Kind(a.buffer,a.byteOffset,a.byteLength/Kind.BYTES_PER_ELEMENT)
}
const middle=(a,b,c)=>{const s=a+b-c;return c>=(a>b?a:b)?(a<b?a:b):c<=(a<b?a:b)?(a>b?a:b):s}

// each: numbers that belong together (the columns of a table). wide: rows of a grid, in groups of `each`.
function split(from,{how,each,wide},out,at){
  const n=from.length,bytes=from.BYTES_PER_ELEMENT,rows=n/each,shift=32-8*bytes,line=wide*each
  for(let c=0;c<each;c++)for(let r=0,i=c;r<rows;r++,i+=each){
    let guess=0
    if(how===BEFORE)guess=r?from[i-each]:0
    else if(how!==NOTHING){
      const x=r%wide,left=x?from[i-each]:0,up=r>=wide?from[i-line]:0
      if(!x)guess=up
      else if(r<wide)guess=left
      else{const corner=from[i-line-each];guess=how===PLANE?left+up-corner:middle(left,up,corner)}
    }
    // Small steps up and down are small numbers.
    const d=from[i]-guess<<shift>>shift
    let v=(d<<1^d>>31)>>>0
    for(let b=0;b<bytes;b++){out[at+(c*bytes+b)*rows+r]=v&255;v>>>=8}
  }
  return at+n*bytes
}
function join(to,{how,each,wide},from,at){
  const n=to.length,bytes=to.BYTES_PER_ELEMENT,rows=n/each,line=wide*each
  for(let c=0;c<each;c++){
    const p=at+c*bytes*rows
    for(let r=0,i=c;r<rows;r++,i+=each){
      let v=from[p+r]
      if(bytes>1)v|=from[p+rows+r]<<8
      if(bytes>2)v|=from[p+2*rows+r]<<16|from[p+3*rows+r]<<24
      const d=v>>>1^-(v&1)
      let guess=0
      if(how===BEFORE)guess=r?to[i-each]:0
      else if(how!==NOTHING){
        const x=r%wide,left=x?to[i-each]:0,up=r>=wide?to[i-line]:0
        if(!x)guess=up
        else if(r<wide)guess=left
        else{const corner=to[i-line-each];guess=how===PLANE?left+up-corner:middle(left,up,corner)}
      }
      to[i]=guess+d
    }
  }
  return at+n*bytes
}

// About how many bits the bytes of each plane need.
function weigh(bytes,planes){
  const rows=bytes.length/planes,count=new Uint32Array(256)
  let bits=0
  for(let p=0;p<planes;p++){
    count.fill(0)
    for(let i=p*rows,end=i+rows;i<end;i++)count[bytes[i]]++
    for(const c of count)if(c)bits+=c*Math.log2(rows/c)
  }
  return bits
}
const EACH=[1,2,3,4,6,8,12,16]
function choose(from){
  const n=from.length,plain={how:NOTHING,each:1,wide:0}
  if(n<16)return plain
  const tries=[plain]
  for(const each of EACH)if(n%each===0&&n/each>=8){
    tries.push({how:NOTHING,each,wide:0},{how:BEFORE,each,wide:0})
    const wide=Math.sqrt(n/each)
    if(each<=4&&Number.isInteger(wide)&&wide>=8)tries.push({how:PLANE,each,wide},{how:MIDDLE,each,wide})
  }
  const out=new Uint8Array(from.byteLength)
  let best=plain,least=Infinity
  for(const t of tries){
    split(from,t,out,0)
    // (A few bytes for each plane, or a short array would be split for nothing.)
    const bits=weigh(out,t.each*from.BYTES_PER_ELEMENT)+64*t.each*from.BYTES_PER_ELEMENT
    if(bits<least){least=bits;best=t}
  }
  return best
}

// What JSON has no word for.
const MARK='\u0001',odd=v=>v===undefined?'u':typeof v==='number'?Number.isNaN(v)?'n':v===Infinity?'+':v===-Infinity?'-':Object.is(v,-0)?'0':null:null
const ODD={u:undefined,n:NaN,'+':Infinity,'-':-Infinity,0:-0}
function write(v,arrays){
  const o=odd(v)
  if(o)return {[MARK]:o}
  if(v===null||typeof v==='number'||typeof v==='boolean'||typeof v==='string')return v
  if(ArrayBuffer.isView(v)&&TYPES.includes(v.constructor)){arrays.push(v);return {[MARK]:arrays.length-1}}
  if(Array.isArray(v))return Array.from(v,x=>write(x,arrays))
  const kind=typeof v==='object'?Object.getPrototypeOf(v):0
  if(kind!==Object.prototype&&kind!==null)throw TypeError('Only plain values and typed arrays can be pressed')
  return Object.fromEntries(Object.entries(v).map(([k,x])=>{
    if(k===MARK)throw TypeError('A name that cannot be pressed')
    return [k,write(x,arrays)]
  }))
}
function read(v,arrays){
  if(v===null||typeof v!=='object')return v
  if(Array.isArray(v)){for(let i=0;i<v.length;i++)v[i]=read(v[i],arrays);return v}
  const m=v[MARK]
  if(m!==undefined)return typeof m==='number'?arrays[m]:ODD[m]
  for(const k in v)v[k]=read(v[k],arrays)
  return v
}

const through=async(bytes,stream)=>new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer())

// The same without the last step, which has to be waited for: before the arrays
// of `value` are given away.
export function flat(value){
  const arrays=[],tree=write(value,arrays),ways=arrays.map(a=>choose(words(a)))
  const head=new TextEncoder().encode(JSON.stringify([tree,arrays.map((a,i)=>[TYPES.indexOf(a.constructor),a.length,ways[i].how,ways[i].each,ways[i].wide])]))
  const out=new Uint8Array(4+head.length+arrays.reduce((n,a)=>n+a.byteLength,0))
  new DataView(out.buffer).setUint32(0,head.length,true)
  out.set(head,4)
  let at=4+head.length
  arrays.forEach((a,i)=>{at=split(words(a),ways[i],out,at)})
  return out
}
export const deflated=bytes=>through(bytes,new CompressionStream('deflate-raw'))
export const pressed=value=>deflated(flat(value))

export async function opened(bytes){
  const all=await through(bytes,new DecompressionStream('deflate-raw')),size=new DataView(all.buffer).getUint32(0,true)
  const [tree,list]=JSON.parse(new TextDecoder().decode(all.subarray(4,4+size))),arrays=[]
  let at=4+size
  for(const [type,length,how,each,wide] of list){
    const a=new TYPES[type](length)
    at=join(words(a),{how,each,wide},all,at)
    arrays.push(a)
  }
  if(at!==all.length)throw Error('Pressed bytes of the wrong length')
  return read(tree,arrays)
}

// The buffers of all arrays in a value, to hand it over without a copy.
export function buffersOf(value,out=new Set()){
  if(ArrayBuffer.isView(value))out.add(value.buffer)
  else if(value&&typeof value==='object')for(const v of Object.values(value))buffersOf(v,out)
  return out
}
