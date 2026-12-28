// The world to the last bit: one number for it, a copy of it, and the way back.
//
// Everything the next tick depends on lies in the module's memory, and the
// same calls in the same order fill that memory in the same way on every
// machine. So a saved world is a copy of the memory, and two machines have
// the same world exactly when their numbers are the same. The module gives a
// number for every block of 4 KB (save.c in the module's source), so only
// what changed is looked at.
const VERSION=3
const PAGE=65536,MOST=65536

// A number for a list of bytes, to see that all of it came through.
function sumOf(bytes){
  let a=0x811c9dc5,b=0x1000193,i=0
  const words=bytes.byteOffset%4?new Uint32Array(bytes.slice(0,bytes.length&~3).buffer):new Uint32Array(bytes.buffer,bytes.byteOffset,bytes.length>>2)
  for(const w of words){a=Math.imul(a^w,0x01000193);b=Math.imul(b+a|0,0x85ebca6b)^b>>>13}
  for(i=words.length*4;i<bytes.length;i++)a=Math.imul(a^bytes[i],0x01000193)
  return ((a^b)>>>0).toString(16)
}

// maps: what lies beside the memory, by name: [Map of numbers, () => those
// that are there now].
export function saving(core,{maps,settings,tick,after}){
  const {x}=core,each=use=>Object.fromEntries(Object.entries(maps).map(([name,m])=>[name,use(m,name)]))
  let base=null
  // The number of every block, and what they were made of.
  function look(shapes){
    const at=x.px_marks(shapes?1:0),head=x.px_head(),{u32,u64}=core
    const block=u32[head>>2],count=u32[(head>>2)+1]
    return {block,count,marks:u64.subarray(at>>3,(at>>3)+count),all:u64[(head>>3)+2]}
  }

  // A world that would not come back whole must not take the place of this
  // one: what can be seen of it is looked at before.
  function check(saved){
    if(saved?.version!==VERSION)throw RangeError('This is no saved world of this version')
    const build=x.px_build()>>>0
    if(saved.build!==build)throw RangeError(`This was saved with another build of the physics module (${(+saved.build).toString(16)}, this one is ${build.toString(16)})`)
    if(saved.settings!==settings)throw RangeError('This was saved in a world with other settings')
    if(saved.base&&saved.base!==base?.all)throw RangeError('This was saved on top of another level, or base() was not called at the same moment')
    const {bytes,block,count,pages,sum}=saved,size=n=>Number.isInteger(n)&&n>=0
    const whole=bytes instanceof Uint8Array&&size(block)&&block>=4096&&block%4096===0&&size(count)&&size(pages)&&pages<=MOST&&bytes.length>=count*8&&sumOf(bytes)===sum&&Object.keys(maps).every(name=>Array.isArray(saved[name])&&saved[name].every(e=>Array.isArray(e)&&size(e[0])))
    if(!whole)throw RangeError('This saved world is damaged')
  }

  return {
    // The same number on two machines means the same world.
    hash(){return look(false).all.toString(16).padStart(16,'0')},

    // From here on a saved world holds only what changed since now. For after
    // a level is loaded: whoever opens such a save must have loaded the same
    // level and called this at the same moment.
    base(){
      const now=look(true),{u8}=core,blocks=new Map()
      for(let i=0;i<now.count;i++)if(now.marks[i])blocks.set(i,u8.slice(i*now.block,(i+1)*now.block))
      base={block:now.block,marks:now.marks.slice(),all:now.all.toString(16),blocks,maps:each(([map])=>new Map(map))}
      return base.all
    },

    // {bytes, things, links, ..}: bytes is a list of blocks, the others what
    // things and joints were made from.
    save(){
      const now=look(true),{u8,u64}=core,from=base&&base.block===now.block?base:null,kept=[]
      for(let i=0;i<now.count;i++)if(now.marks[i]!==(from?.marks[i]??0n))kept.push(i)
      if(from)for(let i=now.count;i<from.marks.length;i++)if(from.marks[i])kept.push(i)
      const bytes=new Uint8Array(kept.length*(now.block+8)),numbers=new Uint32Array(bytes.buffer,0,kept.length*2)
      let at=kept.length*8
      kept.forEach((i,k)=>{
        const full=i<now.count&&now.marks[i]!==0n
        numbers[k*2]=i;numbers[k*2+1]=full?1:0
        if(full){bytes.set(u8.subarray(i*now.block,(i+1)*now.block),at);at+=now.block}
      })
      const own=bytes.slice(0,at)
      return {version:VERSION,build:x.px_build()>>>0,settings,tick:tick(),hash:now.all.toString(16),block:now.block,pages:core.u32[(x.px_head()>>2)+3],base:from?.all??null,count:kept.length,
        bytes:own,sum:sumOf(own),...each(([map,all],name)=>all().filter(ref=>!from||from.maps[name].get(ref)!==map.get(ref)).map(ref=>[ref,map.get(ref)]))}
    },

    load(saved){
      check(saved)
      const from=saved.base?base:null,{block,bytes,count}=saved
      if(core.bytes<saved.pages*PAGE)core.grow(saved.pages-core.bytes/PAGE)
      const now=look(true),clearUnmarked=core.unmarked(true),{u8}=core,numbers=new Uint32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+count*8)),given=new Map()
      for(let k=0,at=count*8;k<count;k++){
        given.set(numbers[k*2],numbers[k*2+1]?at:-1)
        if(numbers[k*2+1])at+=block
      }
      // In the blocks this memory is cut into now, which may be others.
      const blocks=Math.max(Math.ceil(now.count*now.block/block),from?.marks.length??0,count?numbers[count*2-2]+1:0)
      for(let i=0;i<blocks;i++){
        const start=i*block,end=start+block,at=given.get(i)
        if(at>=0)u8.set(bytes.subarray(at,at+block),start)
        else if(at===undefined&&from?.blocks.has(i)){if(now.block!==block||now.marks[i]!==from.marks[i])u8.set(from.blocks.get(i),start)}
        else if(now.block!==block||now.marks[i])clear(u8,start,end)
      }
      clearUnmarked(block,i=>!(given.get(i)>=0)&&!(given.get(i)===undefined&&from?.blocks.has(i)))
      // The stack lies in front of all of it and is nobody's.
      function clear(memory,start,end){const first=core.u32[(x.px_head()>>2)+2];if(end>first)memory.fill(0,Math.max(start,first),Math.min(end,memory.length))}
      each(([map],name)=>{
        map.clear()
        if(from)for(const [ref,made] of from.maps[name])map.set(ref,made)
        for(const [ref,made] of saved[name])map.set(ref,made)
      })
      after()
      core.keep(true)
      const whole=look(true).all.toString(16)
      if(whole!==saved.hash)throw Error(`The saved world did not come back whole (${whole} instead of ${saved.hash})`)
    }
  }
}
