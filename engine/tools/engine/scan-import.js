import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {mipBytes} from './scan-mips.js'

// An isolated, short-lived endpoint per operation. The project supplies
// verified bytes and a browser. No client-controlled filesystem paths.
export async function importScan(browser,size,images,{port=0}={}){
  const expected=mipBytes(size)*2
  const prefix='/'+randomUUID()+'/'
  const routes=new Map([
    ['', ['text/html','<!doctype html><title>Texture import</title>']],
    ['scan-worker.js',['text/javascript',readFileSync(new URL('./scan-worker.js',import.meta.url))]],
    ['scan-mips.js',['text/javascript',readFileSync(new URL('./scan-mips.js',import.meta.url))]]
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
    const result=await browser.run(`new Promise((ok,no)=>{
      const w=new Worker('./scan-worker.js',{type:'module'})
      w.onmessage=e=>{w.terminate();ok(e.data)}
      w.onerror=e=>{w.terminate();no(Error(e.message))}
      w.postMessage({size:${size}})
    })`)
    if(result.error||result.bytes!==expected||!bytes)throw Error(result.error||'Incomplete scan')
    return bytes
  }finally{server.close();server.closeAllConnections()}
}
