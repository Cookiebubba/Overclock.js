// One mesh at a time, a piece of a large one, or the same mesh as on an earlier
// visit. All of it happens here, so a page that is drawing is not held up.
import {virtualCore,virtualModule} from './mesh.js'
import {makeVirtual,isLarge,divideVirtual,joinVirtual,MADE} from './make.js'
import {packReader,packStore} from './store.js'
import {buffersOf} from './table.js'

const digest=async bytes=>new Uint32Array(await crypto.subtle.digest('SHA-1',bytes)).join()
// What an earlier cook made is good for the same mesh and the same cook. A
// page without such storage, as in some private windows, cooks every time.
let core=null,bytes=null,print=null,store=null
const found=packReader(async name=>(await opened()).fileOf(name))
const opened=()=>store??=(async()=>{
  const folder=await (await navigator.storage.getDirectory()).getDirectoryHandle('virtual-geometry',{create:true}),mine=packStore(folder)
  for(const pack of await mine.list())found.learn(pack)
  return mine
})().catch(()=>null)
// What one stores all of them can find, without asking the page.
const others=new BroadcastChannel('virtual-geometry')
others.onmessage=({data})=>found.learn(data)
function tell(pack){
  if(!pack)return
  found.learn(pack)
  others.postMessage(pack)
}
const module=()=>bytes??=fetch(virtualModule()).then(r=>{if(!r.ok)throw Error('Missing the virtual geometry module');return r.arrayBuffer()})
async function keyOf(source){
  const arrays=[],about=JSON.stringify(source,(k,v)=>ArrayBuffer.isView(v)?v.constructor.name+(arrays.push(v)-1)+'/'+v.length:v)
  return digest(new TextEncoder().encode([MADE,await (print??=module().then(digest)),about,...await Promise.all(arrays.map(digest))].join()))
}

let line=Promise.resolve(),idle=null
const next=job=>{line=line.then(job).catch(()=>{})}
self.onmessage=({data})=>{
  next(()=>data.tidy?tidy(data):data.ask?ask():data.leave?leave():work(data))
  // What it has stored is safe once it has a moment.
  next(()=>{clearTimeout(idle);idle=setTimeout(()=>next(async()=>tell((await store)?.seal())),250)})
}
// Is there anything from an earlier visit?
async function ask(){
  await opened()
  self.postMessage({stored:found.size>0})
}
// It is about to end, and what it has stored is to outlast it.
async function leave(){
  try{tell((await store)?.close())}finally{self.postMessage({left:true})}
}
async function tidy({used}){
  const kept=await opened()
  if(kept)try{
    kept.close()
    await kept.tidy(used)
    for(const pack of await kept.list())tell(pack)
  }catch{}
  self.postMessage({tidy:true})
}
// source: a mesh, of which a large one goes back in pieces. piece: one of
// those. whole: what came of all of them. look: only if it is there already.
async function work({id,source,piece,whole,keep,look}){
  try{
    const start=performance.now(),kept=keep?await opened():null,key=kept?whole?.key??await keyOf(source):null
    const had=kept&&!whole?await found.get(key):null
    if(had){self.postMessage({id,...had,key,ms:performance.now()-start,kept:true},[had.words.buffer]);return}
    if(look){self.postMessage({id,missed:true});return}
    core??=virtualCore(await module())
    const begun=performance.now(),made=piece?{cooked:core(piece)}:whole?joinVirtual(core,whole):isLarge(source)?divideVirtual(core,source):makeVirtual(core,source),ms=performance.now()-begun
    // Before the page is given the arrays.
    if(kept&&made.words)await kept.put(key,made).then(tell).catch(()=>{})
    self.postMessage({id,...made,key,ms,holds:core.holds()},[...buffersOf(made)])
  }catch(e){
    // A module that stopped half way is not to be trusted with the next.
    core=null
    self.postMessage({id,error:String(e?.message||e)})
  }
}
