// The image workers use Chrome's built-in decoders and OffscreenCanvas.
// Each launch owns one temporary profile and one tab. No browser driver needed.
import {spawn} from 'node:child_process'
import {existsSync,mkdirSync,mkdtempSync,rmSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'

function chromePath(){
  if(process.env.CHROME_PATH)return process.env.CHROME_PATH
  if(process.platform==='darwin')return '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  if(process.platform==='win32'){
    const paths=[process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA]
    return paths.filter(Boolean).map(p=>join(p,'Google/Chrome/Application/chrome.exe')).find(existsSync)??'chrome.exe'
  }
  return 'google-chrome'
}

// Set CHROME_PATH or binary for a nonstandard installation. Port 0 asks
// Chrome to choose a free port. Call await browser.close() in a finally block.
export async function openChrome({binary=chromePath(),port=0,profileRoot='.cache',args=[]}={}){
  if(!Number.isInteger(port)||port<0||port>65535)throw Error('Invalid Chrome port')
  mkdirSync(profileRoot,{recursive:true})
  const profile=mkdtempSync(resolve(profileRoot,'import-'))
  let proc,exited,ws,closing
  async function stop(){
    if(ws?.readyState===WebSocket.OPEN){
      ws.send(JSON.stringify({id:0,method:'Browser.close'}))
      await Promise.race([exited,wait(5000,null,{ref:false})])
    }
    ws?.close()
    if(proc&&proc.exitCode===null&&proc.signalCode===null){
      proc.kill()
      await Promise.race([exited,wait(3000,null,{ref:false})])
    }
    rmSync(profile,{recursive:true,force:true,maxRetries:8,retryDelay:150})
  }
  const close=()=>closing??=stop()
  try{
    proc=spawn(binary,[
      '--headless=new','--no-first-run','--no-default-browser-check','--disable-extensions',
      '--disable-background-networking','--disable-component-update','--disable-sync','--disable-breakpad',
      ...args,'--remote-debugging-port='+port,'--user-data-dir='+profile,'about:blank'
    ],{windowsHide:true,env:{...process.env,TEMP:profile,TMP:profile,TMPDIR:profile},stdio:['ignore','ignore','pipe']})
    let stderr='',failure
    proc.stderr.on('data',data=>{stderr=(stderr+data).slice(-10000)})
    proc.once('error',error=>{failure=error})
    exited=new Promise(done=>proc.once('close',done))
    const start=Date.now()
    let address
    while(!failure&&proc.exitCode===null&&Date.now()-start<30000){
      address=stderr.match(/DevTools listening on ws:\/\/(127\.0\.0\.1:\d+)\//)?.[1]
      if(address)break
      await wait(50)
    }
    if(!address)throw Error('Chrome did not start. Check CHROME_PATH. '+(failure?.message??stderr.slice(-600)))
    const pages=await (await fetch('http://'+address+'/json/list',{signal:AbortSignal.timeout(5000)})).json()
    ws=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl)
    await new Promise((ok,no)=>{
      const timeout=setTimeout(()=>no(Error('Chrome connection timed out')),5000)
      ws.onopen=()=>{clearTimeout(timeout);ok()}
      ws.onerror=()=>{clearTimeout(timeout);no(Error('Chrome connection failed'))}
    })
    const pending=new Map()
    let id=0
    ws.onmessage=event=>{
      const {id,result,error}=JSON.parse(event.data)
      const request=pending.get(id)
      if(request)error?request.no(Error(error.message)):request.ok(result)
    }
    ws.onclose=()=>{for(const request of pending.values())request.no(Error('Chrome closed'))}
    function send(method,params={},timeout=120000){
      const key=++id
      let timer
      return new Promise((ok,no)=>{
        if(ws.readyState!==WebSocket.OPEN)return no(Error('Chrome disconnected'))
        timer=setTimeout(()=>no(Error('Chrome timed out on '+method)),timeout)
        pending.set(key,{ok,no})
        ws.send(JSON.stringify({id:key,method,params}))
      }).finally(()=>{clearTimeout(timer);pending.delete(key)})
    }
    async function run(expression,timeout=120000){
      const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,timeout},timeout+1000)
      if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text)
      return r.result.value
    }
    return {send,run,close}
  }catch(error){
    await close()
    throw error
  }
}
