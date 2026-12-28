// The physics module (tools/engine/physics-core): Box3D and our layer around
// it. One of these is one world. Everything else in this folder talks to the
// world through sim.js; this file only loads it and shows its memory. When the
// module gives up, rescue.js brings it back before anybody notices.
import {createRescue,putter} from './rescue.js'

export const physicsModule=new URL('./physics.wasm',import.meta.url)

// As in heap.h of the module's source.
const PAGE=65536,SHAPES=2,SCRATCH=3,TOLD=4

// Compiled once, however many worlds there are.
let compiled=null

// Whether the module itself has given up, for good. The world in it is lost
// then; after every other error it goes on as if nothing had been said.
export const stopped=e=>e?.stopped===true||e instanceof WebAssembly.RuntimeError
const stop=message=>Object.assign(Error(message),{stopped:true})

// bytes: the module's file, for those who have it already. alive: is called now
// and then while a tick runs, about ten times in each. rescued: whether it is
// brought back when it gives up.
export async function physicsCore({bytes=null,module=null,alive=null,rescued=true}={}){
  module??=bytes?await WebAssembly.compile(bytes):await(compiled??=compileFile().catch(e=>{compiled=null;throw e}))
  let memory
  const text=(at,length)=>new TextDecoder().decode(new Uint8Array(memory.buffer,at,length).slice())
  // Box3D can write files and wait for threads. Nothing here does.
  const none=()=>52
  const instance=await WebAssembly.instantiate(module,{
    env:{
      // Time would make two machines differ, so there is none.
      now:()=>{alive?.();return 0},
      fail(at,length){throw stop(text(at,length))},
      say(at,length){console.warn('Physics: '+text(at,length))}
    },
    wasi_snapshot_preview1:{fd_close:none,fd_fdstat_get:none,fd_prestat_get:()=>8,fd_prestat_dir_name:none,fd_seek:none,fd_write:none,poll_oneoff:none,
      proc_exit(code){throw stop('exit with code '+code)}}
  })
  const raw=instance.exports
  memory=raw.memory
  raw.__wasm_call_ctors()
  // The older modules, and those that check themselves, stay as they are.
  const rescue=rescued?createRescue(raw,what=>core.brought?.(what)):null,x=rescue?.x??raw
  // Views of the memory. They are made anew whenever it has grown.
  let u8,u16,u32,i32,f32,f64,u64
  function look(){
    const b=memory.buffer
    if(u8?.buffer===b)return core
    u8=new Uint8Array(b);u16=new Uint16Array(b);u32=new Uint32Array(b);i32=new Int32Array(b);f32=new Float32Array(b);f64=new Float64Array(b);u64=new BigUint64Array(b)
    return core
  }
  // Calls `use` with the address of a copy of some lists, one after the other.
  function lend(lists,use){
    const sizes=lists.map(l=>l?l.byteLength:0),at=sizes.map(s=>s?x.px_take(s):0)
    try{
      if(at.some((a,i)=>!a&&sizes[i]))throw RangeError('There is no memory for lists of so many bytes: '+sizes.join(', '))
      lists.forEach((l,i)=>{if(at[i])write(at[i],new Uint8Array(l.buffer,l.byteOffset,l.byteLength))})
      return use(...at)
    }finally{for(let i=at.length;i--;)if(at[i])x.px_give(at[i],sizes[i])}
  }
  // For whoever puts old content back. The marks (save.c) say nothing about
  // working memory, nor about shapes if they were not asked to. If such a page
  // was something else at the time that comes back, then it has to be empty
  // wherever nothing is put into it. Call this before: it gives what to call
  // after, with the size of a block and a function that says of each block
  // whether it was empty.
  function unmarked(shapes){
    const uses=x.px_uses?.()??look().u32[(x.px_head()>>2)+8],unseen=page=>{const use=u8[uses+page]&7;return use===SCRATCH||use===TOLD||use===SHAPES&&!shapes},pages=[]
    look()
    for(let i=0,n=u8.length/PAGE;i<n;i++)if(unseen(i))pages.push(i)
    return (block,empty)=>{
      look()
      for(const page of pages)if(!unseen(page))for(let at=page*PAGE;at<(page+1)*PAGE;at+=block)if(empty(at/block))u8.fill(0,at,at+block)
    }
  }
  // Puts bytes into the memory. Nobody else may: rescue.js has to know of it.
  const write=rescue?.write??putter(raw)
  const core={x,look,lend,unmarked,write,
    // What the host writes at a place for these calls to read.
    area:rescue?.area??(()=>{}),
    // What is in the memory now was put there from outside: `keep` when nobody
    // knows it yet, `back` when the world is what it was at a `line` again.
    keep:rescue?.keep??(()=>{}),back:rescue?.back??(()=>{}),get line(){return rescue?.line??0},
    // Is called when the module was brought back, see rescue.js.
    brought:null,
    // Whether what was told of the last ticks is not so any more. Asked once.
    get other(){return rescue?.other??false},
    get copies(){return rescue?.bytes??0},
    get u8(){return look()&&u8},get u16(){return look()&&u16},get u32(){return look()&&u32},get i32(){return look()&&i32},
    get f32(){return look()&&f32},get f64(){return look()&&f64},get u64(){return look()&&u64},
    get bytes(){return memory.buffer.byteLength},grow(pages){memory.grow(pages);look()}}
  return look()
}

async function compileFile(){
  // Node reads files, but does not fetch them.
  const files=physicsModule.protocol==='file:'&&globalThis.process?.getBuiltinModule?.('node:fs')
  if(files)return WebAssembly.compile(files.readFileSync(physicsModule))
  const answer=await fetch(physicsModule)
  if(!answer.ok)throw Error(`No physics module at ${physicsModule}: ${answer.status}`)
  return WebAssembly.compile(await answer.arrayBuffer())
}
