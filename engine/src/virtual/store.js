// What has been cooked, in packs, kept between visits in the storage that
// belongs to this site alone. For workers.
//
// Many meshes share a file. A browser takes some five milliseconds to make,
// open or read one, one after another whoever asks, and some scenes have
// thousands of small meshes: with a file for each it took far longer to store
// them than to make them. A database would hold up everyone who reads while
// anything is written.
//
// A pack, in words of 32 bits: eight of head (PACK, where its index begins,
// how many meshes that has), then of each mesh its layout as text, its words
// and its table (make.js), and the index: the digest of what the mesh was
// made from (5 words), where it begins, and how long the three are. More may
// follow, and a new index after it. The head is written last, so whatever
// was cut short is not there.
const PACK=0x4b505647,HEAD=8,ENTRY=9,DAY=864e5
// A pack is closed when it holds as many bytes. Of those a quarter as large
// there are never more than a few for long: every worker has to open each.
const FULL=2**28,FEW=3
// Read at once, in bytes, and how many such blocks are held: the neighbours
// of a small mesh are asked for next.
const BLOCK=2**19,HELD=16

const headOf=(at,count)=>Uint32Array.of(PACK,at,count,0,0,0,0,0)
const keyAt=(index,i)=>index.subarray(i,i+5).join()
// What a pack says it holds, or null if it is none.
export async function indexOf(file){
  if(file.size<HEAD*4)return null
  const [what,at,count]=new Uint32Array(await file.slice(0,HEAD*4).arrayBuffer())
  if(what!==PACK||(at+count*ENTRY)*4>file.size)return null
  return new Uint32Array(await file.slice(at*4,(at+count*ENTRY)*4).arrayBuffer())
}
function partsOf({words,table,layout}){
  const text=new TextEncoder().encode(JSON.stringify(layout)),about=new Uint8Array(Math.ceil(text.length/4)*4).fill(32)
  about.set(text)
  return {parts:[about,words,table],sizes:[about.length/4,words.length,table.length]}
}

// Finds meshes in packs. fileOf(name): the file of one.
export function packReader(fileOf){
  const known=new Map(),files=new Map(),blocks=new Map()
  function forget(name){
    files.delete(name)
    for(const id of [...blocks.keys()])if(id.startsWith(name+'/'))blocks.delete(id)
  }
  const fileIn=name=>{if(!files.has(name))files.set(name,fileOf(name));return files.get(name)}
  function block(name,k){
    const id=name+'/'+k,b=blocks.get(id)??fileIn(name).then(f=>f.slice(k*BLOCK,(k+1)*BLOCK).arrayBuffer())
    blocks.delete(id);blocks.set(id,b)
    if(blocks.size>HELD)blocks.delete(blocks.keys().next().value)
    return b
  }
  async function read(name,from,to){
    if(to-from>BLOCK)return (await fileIn(name)).slice(from,to).arrayBuffer()
    const out=new Uint8Array(to-from),first=Math.floor(from/BLOCK),count=Math.ceil(to/BLOCK)-first
    await Promise.all(Array.from({length:count},async(_,i)=>{
      const start=(first+i)*BLOCK,b=new Uint8Array(await block(name,first+i))
      out.set(b.subarray(Math.max(0,from-start),to-start),Math.max(0,start-from))
    }))
    return out.buffer
  }
  return {
    get size(){return known.size},
    // {name, index}
    learn({name,index}){
      // It may have grown, which ends what is held of it.
      forget(name)
      for(let i=0;i<index.length;i+=ENTRY)known.set(keyAt(index,i),[name,...index.subarray(i+5,i+ENTRY)])
    },
    // {pack (its name), layout, words, table}, the last two in one buffer.
    async get(key){
      const place=known.get(key)
      if(!place)return null
      const [name,at,about,words,table]=place,size=about+words+table
      for(let again=0;again<2;again++)try{
        const b=await read(name,at*4,(at+size)*4)
        if(b.byteLength!==size*4)throw Error('Cut short')
        return {pack:name,layout:JSON.parse(new TextDecoder().decode(new Uint8Array(b,0,about*4))),
          words:new Uint32Array(b,about*4,words),table:new Uint32Array(b,(about+words)*4,table)}
      }catch{forget(name)}
      // Someone else has thrown it away.
      known.delete(key)
      return null
    }
  }
}

// The packs in a folder of the site. Whoever writes has one open at a time,
// {name, file, at, index, told}: `told` of its index is in its head.
export function packStore(folder,{limit=2*2**30}={}){
  let pack=null,full=false,since=0
  const handleOf=(name,create=false)=>folder.getFileHandle(name,{create}),fileOf=async name=>(await handleOf(name)).getFile()
  const lock=async(name,create)=>(await handleOf(name,create)).createSyncAccessHandle()
  const gone=name=>folder.removeEntry(name).catch(()=>{})
  function put(part,at){if(pack.file.write(part,{at:at*4})!==part.byteLength)throw Error('No room')}
  // Whatever it says it holds stays there.
  function drop(){
    const {file}=pack
    pack=null;full=true
    file.close()
  }
  // From now on all of it can be found: {name, index} of what is new, or null.
  function seal(){
    if(!pack||pack.told===pack.index.length)return null
    const {name,index,at,told}=pack
    try{
      put(Uint32Array.from(index),at);pack.file.flush()
      put(headOf(at,index.length/ENTRY),0);pack.file.flush()
    }catch(e){drop();throw e}
    pack.at+=index.length;pack.told=index.length
    return {name,index:Uint32Array.from(index.slice(told))}
  }
  function close(){
    const news=seal()
    pack?.file.close()
    pack=null
    return news
  }
  // Returns what `seal` does, if it was time for that.
  async function write(key,parts,sizes){
    if(full)return null
    if(!pack){
      const name='pack-'+crypto.randomUUID()
      pack={name,file:await lock(name,true),at:HEAD,index:[],told:0}
    }
    if(pack.told===pack.index.length)since=performance.now()
    try{
      let at=pack.at
      for(const part of parts){put(part,at);at+=part.byteLength/4}
      pack.index.push(...key.split(',').map(Number),pack.at,...sizes)
      pack.at=at
    }catch(e){drop();throw e}
    return pack.at*4>FULL?close():performance.now()-since>1000?seal():null
  }
  async function list(){
    const all=[]
    for await(const name of folder.keys())if(name.startsWith('pack-'))all.push((async()=>{
      // Someone may be writing it at this moment.
      for(let again=0;again<3;again++)try{return {name,index:await indexOf(await fileOf(name))}}catch{}
    })())
    return (await Promise.all(all)).filter(p=>p?.index)
  }
  async function merge(names){
    const had=new Set(),old=[]
    try{
      for(const name of names){
        // Someone else is not done with it.
        try{(await lock(name)).close()}catch{continue}
        const file=await fileOf(name),index=await indexOf(file),bytes=index&&await file.arrayBuffer()
        if(!index)continue
        for(let i=0;i<index.length;i+=ENTRY){
          const key=keyAt(index,i),[at,...sizes]=index.subarray(i+5,i+ENTRY)
          if(!had.has(key))await write(key,[new Uint8Array(bytes,at*4,sizes.reduce((a,b)=>a+b)*4)],sizes)
          had.add(key)
        }
        old.push(name)
      }
      close()
    }catch{return}
    if(!full)for(const name of old)await gone(name)
  }
  return {
    fileOf,list,seal,close,
    put(key,made){const {parts,sizes}=partsOf(made);return write(key,parts,sizes)},
    // A pack stays as long as any of it is used; those used longest ago go
    // when all of them pass `limit`. used: names of those that were read.
    async tidy(used=[]){
      const files=[]
      for await(const [name,handle] of folder.entries()){
        const file=await handle.getFile().catch(()=>null)
        if(!file)continue
        let at=file.lastModified
        // Used again: young once more.
        if(used.includes(name)&&Date.now()-at>DAY){
          await lock(name).then(f=>{try{f.write(Uint32Array.of(PACK),{at:0})}finally{f.close()}}).catch(()=>{})
          at=Date.now()
        }
        // Whoever was writing it has long gone.
        if(Date.now()-at>DAY&&!await indexOf(file).catch(()=>null))await gone(name)
        else files.push({name,bytes:file.size,at})
      }
      files.sort((a,b)=>b.at-a.at)
      let bytes=0
      const stay=files.filter(f=>(bytes+=f.bytes)<=limit),small=stay.filter(f=>f.name.startsWith('pack-')&&f.bytes<FULL/4)
      for(const f of files.slice(stay.length))await gone(f.name)
      if(small.length>FEW)await merge(small.map(f=>f.name))
    }
  }
}
