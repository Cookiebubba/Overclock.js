import {mkdirSync,readFileSync,writeFileSync,existsSync,copyFileSync,renameSync} from 'node:fs'
import {join} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {Worker,isMainThread,workerData,parentPort} from 'node:worker_threads'
import {textureArtifact} from './texture-artifact.js'
export {cookMap} from './texture-artifact.js'
import {mipPlan,validateMipTail,validateRGBA8Pages} from '../../src/mip-pages.js'
import {minStagingBudget} from '../../src/render/device-profile.js'
import {compressedPage} from './pack-chunk.js'
import {hostEncoder,coreHash} from './bc7-host.js'
import {bc7Module} from './bc7-wasm.js'

const hash=data=>createHash('sha256').update(data).digest('hex')
export const textureRecipe=hash(Buffer.concat([
  Buffer.from(coreHash),
  readFileSync(new URL('./bc7-host.js',import.meta.url)),
  readFileSync(new URL('./bc7-wasm.js',import.meta.url)),
  readFileSync(new URL('./bc7-core/wasm.rs',import.meta.url)),
  existsSync(bc7Module)?readFileSync(bc7Module):Buffer.alloc(0),
  readFileSync(new URL('./bc7.js',import.meta.url)),
  readFileSync(new URL('./texture-artifact.js',import.meta.url)),
  readFileSync(new URL(import.meta.resolve('three/addons/libs/ktx-parse.module.js')))
]))

function publish(path,bytes){
  const tmp=path+'.'+randomUUID()+'.tmp'
  writeFileSync(tmp,bytes)
  renameSync(tmp,path)
}
async function transform({source,target,semantic,cache,expected,exportBytes}){
  const file=key=>join(cache,key+'.ktx2')
  const {key,inputHash,hit,entry,data,cached}=await textureArtifact(readFileSync(source),{
    target,semantic,expected,recipe:textureRecipe
  },{
    read(key){
      const path=file(key)
      if(existsSync(path)&&existsSync(path+'.sha256')){
        return {data:readFileSync(path),hash:readFileSync(path+'.sha256','utf8')}
      }
    },
    write(key,{hash,data}){
      publish(file(key),data)
      publish(file(key)+'.sha256',hash)
      return true
    }
  },hostEncoder)
  if(exportBytes)return {key,inputHash,entry,hit,cached,payload:new Uint8Array(data).buffer}
  return {file:file(key),hit,entry}
}

if(!isMainThread&&workerData?.cookTexture){
  const result=await transform(workerData.cookTexture)
  parentPort.postMessage(result,result.payload?[result.payload]:[])
}

export function textureWorker(cookTexture){
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL(import.meta.url),{workerData:{cookTexture},execArgv:[]})
    worker.once('message',resolve)
    worker.once('error',reject)
    worker.once('exit',code=>reject(Error('Cook worker exited '+code)))
  })
}

// An input record is {name, source, semantic, expected?}. The caller owns
// discovery and project layout. Workers never touch runtime manifests.
export async function cookTextures(inputs,{cache,directory,target='bc7',jobs=4,compress=false,split=false}){
  if(!Number.isInteger(jobs)||jobs<1||jobs>16)throw Error('Invalid cook concurrency')
  if(split&&!compress)throw Error('Texture pages require compression')
  const names=new Set()
  for(const {name} of inputs){
    if(!/^[a-z0-9][a-z0-9._-]*$/i.test(name)||names.has(name))throw Error('Invalid texture key '+name)
    names.add(name)
  }
  mkdirSync(cache,{recursive:true})
  mkdirSync(join(directory,'chunks'),{recursive:true})
  // Multiple glTF sampler bindings can reference the same source. One
  // worker publishes that cache entry, even if the names arrive together.
  const entries=new Array(inputs.length),workers=new Map()
  let cursor=0,hits=0
  async function work(){
    while(cursor<inputs.length){
      const i=cursor++,input=inputs[i]
      const key=JSON.stringify([input.source,input.semantic,input.expected])
      if(!workers.has(key))workers.set(key,textureWorker({...input,target,cache}))
      const {file,hit,entry}=await workers.get(key)
      function publishPage(source,info){
        const page=compress?compressedPage(source,info,cache):{path:source}
        const id=page.meta?.packedHash??info.hash
        const path=join(directory,'chunks',id+(compress?'.pak':'.ktx2'))
        if(!existsSync(path)||hash(readFileSync(path))!==id)copyFileSync(page.path,path)
        return {...info,...page.meta}
      }
      if(split&&target==='bc7'){
        const inputBytes=readFileSync(file)
        const cut=entry.bytes-entry.width*entry.height
        const tail=inputBytes.subarray(0,cut)
        const pages=[tail,inputBytes.subarray(cut)].map(bytes=>
          publishPage(bytes,{bytes:bytes.length,hash:hash(bytes)}))
        const item={...entry,codec:'bc7-mips-v1',pages,packedBytes:pages[0].packedBytes+pages[1].packedBytes}
        validateMipTail(tail,mipPlan(item,item.vkFormat===146),item.vkFormat)
        entries[i]=[input.name,item]
      }else if(split&&entry.bytes>minStagingBudget){
        // Keep small RGBA chains as one request. Large ones use the same
        // immutable pages as BC7 but have no separate detail residency.
        const data=readFileSync(file),pages=[]
        for(let pos=0;pos<data.length;pos+=minStagingBudget){
          const bytes=data.subarray(pos,pos+minStagingBudget)
          pages.push(publishPage(bytes,{bytes:bytes.length,hash:hash(bytes)}))
        }
        const item={...entry,codec:'rgba8-pages-v1',pages,packedBytes:pages.reduce((n,p)=>n+p.packedBytes,0)}
        validateRGBA8Pages(item,item.vkFormat===43)
        entries[i]=[input.name,item]
      }else entries[i]=[input.name,publishPage(file,entry)]
      if(hit)hits++
    }
  }
  await Promise.all(Array.from({length:Math.min(inputs.length,jobs)},work))
  const manifest={version:1,target,textures:Object.fromEntries(entries)}
  publish(join(directory,'textures.json'),JSON.stringify(manifest)+'\n')
  return {manifest,hits}
}
