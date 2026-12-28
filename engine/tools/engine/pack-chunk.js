import {deflateSync} from 'node:zlib'
import {readFileSync,renameSync,writeFileSync,existsSync} from 'node:fs'
import {createHash,randomUUID} from 'node:crypto'
import {join} from 'node:path'

export function packChunk(input){
  const n=Math.floor(input.length/16)
  const out=new Uint8Array(input.length)
  for(let lane=0;lane<16;lane++){
    for(let i=0;i<n;i++)out[lane*n+i]=input[i*16+lane]
  }
  out.set(input.subarray(n*16),n*16)
  return deflateSync(out,{level:6})
}

// Use a build-cache key independent of the BC encoder. Compression
// changes do not require encoding the source pixels a second time.
const signature=createHash('sha256').update(readFileSync(new URL('./pack-chunk.js',import.meta.url))).digest('hex')
const digest=data=>createHash('sha256').update(data).digest('hex')
export function compressedPage(source,entry,cache){
  const path=join(cache,entry.hash+'-'+signature+'.pak')
  let data
  if(existsSync(path)&&existsSync(path+'.sha256')){
    const bytes=readFileSync(path)
    if(digest(bytes)===readFileSync(path+'.sha256','utf8'))data=bytes
  }
  if(!data){
    data=packChunk(source instanceof Uint8Array?source:readFileSync(source))
    const temp=path+'.'+randomUUID()
    writeFileSync(temp,data)
    renameSync(temp,path)
    writeFileSync(path+'.sha256',digest(data))
  }
  return {path,meta:{codec:'shuffle16-deflate',packedHash:digest(data),packedBytes:data.byteLength}}
}
