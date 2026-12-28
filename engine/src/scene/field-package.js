// Portable first-visit store for the very same field records that the
// workers and IndexedDB produce. The index and each block have separate
// checksums. Several small fields share a deflate stream and a read.
import {digestHex,decodePage,verifyPage} from '../chunk.js'
import {readField} from './dag.js'
import {cachedCook,cookFingerprint,meshKey,PART_BYTES} from './cook-cache.js'

const MAGIC=0x31504648 // HFP1, little endian
const HEADER=8+64 // magic, index size, hex SHA-256 of the index
const INDEX_LIMIT=16*2**20,MAX_BYTES=1024*2**20
const text=new TextEncoder(),decode=new TextDecoder('utf-8',{fatal:true})
const count=n=>Number.isSafeInteger(n)&&n>0

function checkField(words){
  const {dims,voxel,origin,range}=readField(words)
  if(!dims.every(count)||!origin.every(Number.isFinite)||![voxel,range].every(n=>Number.isFinite(n)&&n>0))
    throw Error('Invalid distance field dimensions')
}

// Take the palette-remapped meshes, records and exact voxel settings
// from sceneLumen's captureFields callback. No live light is baked.
export async function packFields({meshes,cooked,field},{version=cookFingerprint()}={}){
  if(!field?.only||meshes.length!==cooked.length)throw Error('Expected matching field inputs')
  const v=await version
  const keys=await Promise.all(meshes.map(m=>meshKey(m,{field},v)))
  const groups=[],blobs=[],seen=new Set()
  let parts=[],entries=[],bytes=0,total=0
  async function flush(){
    if(!bytes)return
    const raw=new Blob(parts)
    const zip=await new Response(raw.stream().pipeThrough(new CompressionStream('deflate'))).blob()
    groups.push({entries,bytes,packed:zip.size,hash:await digestHex(await raw.arrayBuffer())})
    blobs.push(zip)
    bytes=0;parts=[];entries=[]
  }
  for(let i=0;i<keys.length;i++){
    const key=keys[i]
    if(seen.has(key))continue
    seen.add(key)
    const words=cooked[i].field
    checkField(words)
    total+=words.byteLength
    if(words.byteLength>PART_BYTES||total>MAX_BYTES)throw RangeError('Field package exceeds budget')
    if(bytes+words.byteLength>PART_BYTES)await flush()
    parts.push(words)
    entries.push([key,words.length])
    bytes+=words.byteLength
  }
  await flush()
  const index=text.encode(JSON.stringify(groups))
  if(index.length>INDEX_LIMIT)throw RangeError('Field index exceeds budget')
  return new Blob([new Uint32Array([MAGIC,index.length]),text.encode(await digestHex(index)),index,...blobs],
    {type:'application/octet-stream'})
}

export async function openFieldPackage(source,{limit=MAX_BYTES,request=fetch}={}){
  if(!count(limit)||limit>MAX_BYTES)throw RangeError('Invalid field package budget')
  let file=source
  if(!(file instanceof Blob)){
    const response=await request(source)
    if(!response.ok)throw Error('Missing field package '+response.status)
    file=await response.blob()
  }
  const header=await file.slice(0,HEADER).arrayBuffer()
  if(header.byteLength!==HEADER)throw Error('Short field package')
  const [magic,size]=new Uint32Array(header,0,2)
  if(magic!==MAGIC||size>INDEX_LIMIT||size+HEADER>file.size)throw Error('Invalid field index')
  const index=await file.slice(HEADER,HEADER+size).arrayBuffer()
  if(await digestHex(index)!==decode.decode(new Uint8Array(header,8)))throw Error('Damaged field index')
  const groups=JSON.parse(decode.decode(index))
  if(!Array.isArray(groups))throw Error('Invalid field groups')
  const records=new Map()
  let at=HEADER+size,total=0
  for(const group of groups){
    const {entries,bytes,packed}=group
    if(!Array.isArray(entries)||!count(bytes)||bytes>PART_BYTES||!count(packed)||at+packed>file.size)
      throw Error('Invalid field block')
    total+=bytes
    if(total>limit)throw RangeError('Field package exceeds budget')
    const stream=file.slice(at,at+packed).stream()
    const raw=await verifyPage(await decodePage(stream,bytes,{unshuffle:false}),group)
    at+=packed
    let pos=0
    for(const [key,length] of entries){
      if(typeof key!=='string'||records.has(key)||!count(length)||length<16||length>(bytes-pos)/4)
        throw Error('Invalid field entry')
      const field=new Uint32Array(raw.buffer,raw.byteOffset+pos,length)
      checkField(field)
      records.set(key,{field})
      pos+=length*4
    }
    if(pos!==bytes)throw Error('Unused field bytes')
  }
  if(at!==file.size)throw Error('Unused field blocks')
  return {get:key=>records.get(key),entries:records.size,bytes:total,packed:file.size,blocks:groups.length}
}

export async function preparedFields(source,cook,options={}){
  const {get,...info}=await openFieldPackage(source,options)
  const read=cachedCook(cook,{get},options)
  return {cook:read,stats:()=>({...info,...read.stats})}
}
