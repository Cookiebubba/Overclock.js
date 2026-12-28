// Each worker owns one synchronous, fixed-memory instance. A page contains
// whole rows of blocks; only the last page of a level can have a short row.
const blocks=4096
export const bc7Module=new URL('./bc7-core/encoder.wasm',import.meta.url)

export function wasmEncoder(bytes){
  const {memory,INPUT,OUTPUT,encode}=new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports
  const input=new Uint8Array(memory.buffer,INPUT.value,blocks*64)
  const output=new Uint8Array(memory.buffer,OUTPUT.value,blocks*16)
  return (levels,width,height,material)=>{
    if(width>blocks*4)return null
    return levels.map(({levelData},i)=>{
      const w=Math.max(1,width>>i),h=Math.max(1,height>>i)
      const columns=Math.ceil(w/4),rows=4*Math.floor(blocks/columns)
      const dst=new Uint8Array(columns*Math.ceil(h/4)*16)
      for(let y=0,offset=0;y<h;y+=rows){
        const n=Math.min(rows,h-y)
        input.set(levelData.subarray(y*w*4,(y+n)*w*4))
        const size=encode(w,n,+material)
        if(size!==columns*Math.ceil(n/4)*16)throw Error('Invalid BC7 page size')
        dst.set(output.subarray(0,size),offset)
        offset+=size
      }
      return dst
    })
  }
}

let pending
export function browserEncoder(){
  return pending??=fetch(bc7Module).then(async response=>{
    if(!response.ok)throw Error('Missing BC7 module')
    return wasmEncoder(await response.arrayBuffer())
  }).catch(()=>null)
}
