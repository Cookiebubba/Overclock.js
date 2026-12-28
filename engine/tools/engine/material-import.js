import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import * as k from "../../node_modules/three/examples/jsm/libs/ktx-parse.module.js"
import {chainBytes,levelSizes,materialRoles} from './material-mips.js'

// Pixel dimensions from a JPEG SOF or PNG IHDR header, before any decode.
export function imageSize(bytes){
  const b=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  if(b.length>24&&b.readUInt32BE(0)===0x89504e47)return [b.readUInt32BE(16),b.readUInt32BE(20)]
  if(b[0]===0xff&&b[1]===0xd8){
    for(let i=2;i+9<b.length;){
      if(b[i]!==0xff){i++;continue}
      const m=b[i+1]
      if(m===0xd8||m===0x01||(m>=0xd0&&m<=0xd7)){i+=2;continue}
      if(m>=0xc0&&m<=0xcf&&![0xc4,0xc8,0xcc].includes(m))return [b.readUInt16BE(i+7),b.readUInt16BE(i+5)]
      i+=2+b.readUInt16BE(i+2)
    }
  }
  throw Error('Unsupported material source image')
}

// Complete RGBA8 KTX2 chain, the input format of cookTextures. 'rd' marks
// top-row-first (glTF) order. The scan cook writes 'ru' for its flipped maps.
export function rgbaKTX(chain,width,height,srgb,orientation='rd'){
  const sizes=levelSizes(width,height)
  if(chain.byteLength!==chainBytes(width,height))throw Error('Mip length mismatch')
  const c=k.createDefaultContainer()
  c.vkFormat=srgb?k.VK_FORMAT_R8G8B8A8_SRGB:k.VK_FORMAT_R8G8B8A8_UNORM
  c.pixelWidth=width;c.pixelHeight=height
  const d=c.dataFormatDescriptor[0]
  d.colorModel=k.KHR_DF_MODEL_RGBSDA
  d.transferFunction=srgb?k.KHR_DF_TRANSFER_SRGB:k.KHR_DF_TRANSFER_LINEAR
  d.bytesPlane[0]=4
  d.samples=[0,1,2,15].map((channelType,i)=>({channelType:channelType+(srgb&&i===3?16:0),bitOffset:8*i,
    bitLength:7,samplePosition:[0,0,0,0],sampleLower:0,sampleUpper:255}))
  c.keyValue.KTXwriter='Material import'
  c.keyValue.KTXorientation=orientation
  let offset=0
  for(const [w,h] of sizes){
    const n=w*h*4,levelData=new Uint8Array(chain.buffer,chain.byteOffset+offset,n)
    c.levels.push({levelData,uncompressedByteLength:n})
    offset+=n
  }
  c.levelCount=c.levels.length
  return k.write(c)
}

// WebGPU needs whole blocks at the BC7 base. Resize the full image so
// normalized glTF UVs and wrapping still reach both edges. RGBA8 uses 1.
export function materialExtent(w,h,{max=8192,block=1}={}){
  if(![1,4].includes(block)||![w,h,max].every(n=>Number.isSafeInteger(n)&&n>0)||max<block)
    throw RangeError('Invalid material dimensions or block size')
  const limit=Math.floor(Math.min(max,8192)/block)*block
  const scale=Math.min(1,limit/Math.max(w,h))
  const fit=n=>Math.min(limit,Math.ceil(Math.max(1,Math.round(n*scale))/block)*block)
  return [fit(w),fit(h)]
}

// An isolated, short-lived endpoint per batch, as for scans. Jobs are
// {input, role, normal?, max?, block?} indices into images. A max caps level 0 (cook
// size group). Returns one RGBA8 chain per job.
export async function importMaterials(browser,images,jobs,{port=0}={}){
  const sizes=images.map(imageSize)
  const plan=jobs.map(job=>{
    if(!materialRoles.includes(job.role)||!sizes[job.input]||(job.normal!==undefined&&!sizes[job.normal]))
      throw Error('Invalid material job')
    const [width,height]=materialExtent(...sizes[job.input],job)
    return {...job,width,height,bytes:chainBytes(width,height)}
  })
  const expected=plan.reduce((n,p)=>n+p.bytes,0)
  const prefix='/'+randomUUID()+'/'
  const routes=new Map([
    ['', ['text/html','<!doctype html><link rel="icon" href="data:,"><title>Material import</title>']],
    ['material-worker.js',['text/javascript',readFileSync(new URL('./material-worker.js',import.meta.url))]],
    ['material-mips.js',['text/javascript',readFileSync(new URL('./material-mips.js',import.meta.url))]]
  ])
  images.forEach((input,i)=>routes.set('input-'+i,['application/octet-stream',input]))
  let bytes,origin
  const server=createServer((req,res)=>{
    const fail=()=>{res.writeHead(400);res.end()}
    if(!req.url.startsWith(prefix)||'http://'+req.headers.host!==origin)return fail()
    const name=req.url.slice(prefix.length)
    if(req.method==='GET'&&routes.has(name)){
      const [type,data]=routes.get(name)
      res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store'})
      return res.end(data)
    }
    if(req.method!=='POST'||name!=='result'||req.headers.origin!==origin||
        +req.headers['content-length']!==expected||bytes)return fail()
    const output=Buffer.allocUnsafe(expected)
    let cursor=0
    req.on('data',data=>{data.copy(output,cursor);cursor+=data.length})
    req.on('end',()=>{
      if(cursor!==expected)return fail()
      bytes=output
      res.writeHead(204);res.end()
    })
  })
  await new Promise((ok,no)=>server.once('error',no).listen(port,'127.0.0.1',ok))
  origin='http://127.0.0.1:'+server.address().port
  try{
    const url=origin+prefix
    await browser.send('Page.navigate',{url})
    for(let i=0;i<100;i++){
      if(await browser.run('location.href')===url)break
      await new Promise(r=>setTimeout(r,20))
    }
    const message=JSON.stringify(plan.map(({input,role,width,height,normal})=>({input,role,width,height,normal})))
    const result=await browser.run(`new Promise((ok,no)=>{
      const w=new Worker('./material-worker.js',{type:'module'})
      w.onmessage=e=>{w.terminate();ok(e.data)}
      w.onerror=e=>{w.terminate();no(Error(e.message))}
      w.postMessage({jobs:${message}})
    })`)
    if(result.error||result.bytes!==expected||!bytes)throw Error(result.error||'Incomplete material import')
    let offset=0
    return plan.map(p=>{
      const chain=bytes.subarray(offset,offset+p.bytes)
      offset+=p.bytes
      return {chain,width:p.width,height:p.height}
    })
  }finally{server.close();server.closeAllConnections()}
}
