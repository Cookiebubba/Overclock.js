import {createServer} from 'node:http'
import {createReadStream,existsSync} from 'node:fs'
import {extname,join} from 'node:path'
import {spawn} from 'node:child_process'
import {pathToFileURL} from 'node:url'
import {webFiles} from './engine/build-game.js'

const types={'.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm',
  '.html':'text/html','.css':'text/css','.json':'application/json','.glb':'model/gltf-binary',
  '.gltf':'model/gltf+json','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp',
  '.ktx2':'image/ktx2','.ogg':'audio/ogg','.wav':'audio/wav','.mp3':'audio/mpeg','.svg':'image/svg+xml'}

// Supply the same handler to startWorldServer({serve:gamePage(), ...}).
export function gamePage(supplied){
  let files=supplied??webFiles()
  return (req,res)=>{
    let url
    try{url=decodeURIComponent(req.url.split('?')[0])}catch{}
    if(!supplied&&(url==='/'||url==='/index.html')){
      try{files=webFiles()}catch(error){
        console.error(error.message)
        return res.writeHead(500).end('Invalid game directory. Check the server log.')
      }
    }
    const file=files.get(url==='/'?'/index.html':url)
    if(!file||!['GET','HEAD'].includes(req.method)){
      res.writeHead(404).end()
      return
    }
    res.setHeader('Content-Type',types[extname(file).toLowerCase()]??'application/octet-stream')
    res.setHeader('Cache-Control','no-store')
    if(req.method==='HEAD')return res.end()
    createReadStream(file).on('error',()=>res.headersSent?res.destroy():res.writeHead(404).end()).pipe(res)
  }
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const port=Number(process.env.PORT||6021)
  const server=createServer(gamePage())
  server.listen(port,'127.0.0.1',()=>{
    const url='http://127.0.0.1:'+server.address().port+'/'
    console.log('Overclock.js at '+url+'   Stop with Ctrl+C')
    if(!process.argv.includes('--no-open')){
      const mac=process.platform==='darwin'
      const windows=()=>[process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA]
        .filter(Boolean).map(base=>join(base,'Google/Chrome/Application/chrome.exe')).find(existsSync)??'chrome.exe'
      const command=process.env.CHROME_PATH||(mac?'open':process.platform==='win32'?windows():'google-chrome')
      const args=command==='open'?['-a','Google Chrome',url]:[url]
      spawn(command,args,{stdio:'ignore',detached:true}).on('error',()=>console.log('Open the URL in Chrome.')).unref()
    }
  })
}
