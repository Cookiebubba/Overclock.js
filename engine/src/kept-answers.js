// What workers work out when a world opens, worked out before it does.
//
// A worker that is told everything it needs says the same on every machine and
// in every visit: a tile of generated ground, the trees of a page. A first visit
// of a large world waits for minutes of such work, shared among all threads the
// machine has, and its shaders, pictures and clusters wait with it. So a run of
// the game writes the answers down, the file goes out with the game, and a page
// that opens reads them there. What is not in the file is worked out as always.
//
//   keepAnswers({file:fetch(url)})       in the page's first moment
//   keepAnswers({record:true}).pack()    in a run that writes the file: a Blob
//
// Who opens workers asks answersOf(spawn, settings) for the answers that belong
// to them (landscape/region.js, landscape.js); a worker takes part with one line,
// keeping(self). An answer is found by the whole question, the settings and the
// built file of its worker, whose name changes with every change of its code. So
// a file that has gone stale costs its download and nothing else. In a page that
// was not built nothing is kept, for there the code has no name.
import {arraySum,textSum} from './text-sum.js'
import {workerTask} from './worker-task.js'
import {buffersOf,deflated,flat,opened} from './pressed.js'

// The file: four numbers, then for each answer its key, its size and the ms a
// thread took for it, then all their bytes in the order they were first needed,
// so that a page can use the first ones while the others still come.
const MAGIC=0x4b414e53,HEAD=16,ROW=24
let shelf=null

// file: the bytes, a Response or a Blob of them, or a promise of any (or of null).
export function keepAnswers({file=null,record=false}={}){
  const places=new Map(),written=new Map(),kinds=new Map()
  let bytes=new Uint8Array(0),have=0,total=0,reader=null,state=file?'coming':'none',failed=null,at=null
  const own={record,written,
    // What was asked of one kind of worker: how often, how often the file had
    // it, and how often it may have been still on its way.
    kind(name){let k=kinds.get(name);if(!k)kinds.set(name,k={asked:0,found:0,early:0,bytes:0,savedMs:0});return k},
    find(key,k){
      k.asked++
      const p=places.get(key)
      if(!p||p[0]+p[1]>have){
        if(state==='coming')k.early++
        return null
      }
      k.found++;k.bytes+=p[1];k.savedMs+=p[2]
      return bytes.slice(p[0],p[0]+p[1])
    }
  }
  shelf=own
  function take(chunk){
    if(have+chunk.length>bytes.length)grow(Math.max(2*bytes.length,have+chunk.length))
    bytes.set(chunk,have);have+=chunk.length
    if(!total&&have>=HEAD)index()
  }
  function grow(size){const next=new Uint8Array(size);next.set(bytes.subarray(0,have));bytes=next}
  function index(){
    const view=new DataView(bytes.buffer)
    if(view.getUint32(0,true)!==MAGIC||view.getUint32(4,true)!==1)throw Error('Not a file of answers')
    const n=view.getUint32(8,true);let to=HEAD+ROW*n
    if(have<to)return
    for(let i=0,p=HEAD;i<n;i++,p+=ROW){
      let key=''
      for(let k=0;k<4;k++)key+=view.getUint32(p+4*k,true).toString(16).padStart(8,'0')
      const size=view.getUint32(p+16,true)
      places.set(key,[to,size,view.getFloat32(p+20,true)]);to+=size
    }
    total=to
    if(bytes.length<total)grow(total)
  }
  async function read(){
    const f=await file
    if(!f||f.ok===false){state=state==='coming'?'none':state;return}
    const stream=f.body??f.stream?.()
    if(!stream)take(ArrayBuffer.isView(f)?new Uint8Array(f.buffer,f.byteOffset,f.byteLength):new Uint8Array(f))
    else{
      reader=stream.getReader()
      while(state==='coming'){
        const {done,value}=await reader.read()
        if(done)break
        if(state==='coming')take(value)
      }
    }
    if(state!=='coming')return
    if(!total||have!==total)throw Error('A file of answers that was cut off')
    state='open';at=performance.now()
  }
  // (Whole answers in front of a cut are still good.)
  const ready=read().catch(e=>{if(state==='coming'){failed=String(e?.message??e);state=total?'open':'none'}})
  // The first pictures stand, and no more of it will be asked for: its memory is free.
  function close(){
    if(state==='coming')reader?.cancel().catch(()=>{})
    bytes=new Uint8Array(0);places.clear();state='closed'
  }
  return {ready,
    // Whatever was asked and answered so far. worth: milliseconds of a thread
    // that a kB has to save. (A library of 90 MB that is grown in four seconds
    // is grown sooner than it is sent.)
    pack({worth=1}={}){
      const rows=[...written].filter(([,a])=>a.ms>=worth*a.bytes.length/1024)
      const head=new DataView(new ArrayBuffer(HEAD+ROW*rows.length))
      head.setUint32(0,MAGIC,true);head.setUint32(4,1,true);head.setUint32(8,rows.length,true)
      rows.forEach(([key,a],i)=>{
        const p=HEAD+ROW*i
        for(let k=0;k<4;k++)head.setUint32(p+4*k,parseInt(key.slice(8*k,8*k+8),16),true)
        head.setUint32(p+16,a.bytes.length,true);head.setFloat32(p+20,a.ms,true)
      })
      return new Blob([head,...rows.map(([,a])=>a.bytes)])
    },
    // By kind of worker: what a run wrote down, or what a visit found.
    stats(){
      const out={state,...failed&&{failed},MB:+(have/2**20).toFixed(2),...at!=null&&{openAt:Math.round(at)},kinds:{}}
      for(const [name,k] of kinds)out.kinds[name]={...k,savedMs:Math.round(k.savedMs)}
      if(record)for(const {name,ms,bytes} of written.values()){
        const k=out.kinds[name]??={};k.kept=(k.kept??0)+1;k.keptMs=(k.keptMs??0)+ms;k.keptBytes=(k.keptBytes??0)+bytes.length
      }
      return out
    },
    close,
    dispose(){close();if(shelf===own)shelf=null}
  }
}

// The answers of one kind of worker with one set of settings, or null if none
// are kept. find(question): bytes for `opened`, or null. add(question, bytes, ms).
export function answersOf(spawn,settings){
  if(!shelf)return null
  // The name of its built file, with the sum of its code in it.
  const [,name,sum]=/([\w.-]+)-([\w-]{8})\.js/.exec(typeof spawn==='string'?spawn:String(spawn))??[]
  if(!sum)return null
  const own=shelf,said=JSON.stringify(settings??null,(_,v)=>ArrayBuffer.isView(v)?[v.constructor.name,arraySum(v)]:v)
  const base=textSum(name+' '+sum+' '+said),k=own.kind(name),keyOf=question=>textSum(base+JSON.stringify(question))
  return {record:own.record,
    find:question=>own.record?null:own.find(keyOf(question),k),
    add(question,bytes,ms){if(own.record)own.written.set(keyOf(question),{name,bytes,ms})}
  }
}

// A worker that is asked one thing and let go (worker-task.js), which must take
// part with keeping(self).
export async function keptTask(spawn,message){
  const answers=answersOf(spawn,message),kept=answers?.find('all')
  if(kept)return workerTask(spawn(),{kept},[kept.buffer])
  if(!answers?.record)return workerTask(spawn(),message)
  const {pressed,...answer}=await workerTask(spawn(),{ask:message,keep:true})
  if(pressed)answers.add('all',pressed.bytes,pressed.ms)
  return answer
}

// In a worker, before it says how it answers messages (self.onmessage). A
// message {kept: bytes} is answered with what they say. One with keep:true gets
// its answer as always, and with it `pressed`: {bytes, ms} to write down. With
// {pages:[…]} there are several of either, for the answer {page:[…]}. A question
// that has no room for keep:true comes as {ask: question, keep:true}. Answers
// keep the order of the questions.
export function keeping(scope){
  const say=scope.postMessage.bind(scope)
  let turn=Promise.resolve(),noting=null
  scope.postMessage=(message,transfer)=>{
    if(!noting||message.error!==undefined)return say(message,transfer)
    // The arrays are gone once the answer is out.
    const ms=performance.now()-noting.from,many=noting.many&&Array.isArray(message.page)
    let ways
    try{ways=many?message.page.map(page=>flat({page})):[flat(message)]}catch(e){return say({...message,refused:String(e.message)},transfer)}
    noting.done=Promise.all(ways.map(deflated)).then(all=>{
      const pressed=all.map(bytes=>({bytes,ms:ms/all.length}))
      say({...message,pressed:many?pressed:pressed[0]},transfer)
    })
  }
  async function one({data}){
    const {kept}=data
    if(kept){
      try{
        const message=Array.isArray(kept)?{page:(await Promise.all(kept.map(opened))).map(m=>m.page)}:await opened(kept)
        say(message,[...buffersOf(message)])
      }catch(e){say({error:String(e?.message??e)})}
      return
    }
    if(data.keep)noting={from:performance.now(),many:!!data.pages}
    try{await scope.onmessage({data:data.ask??data});await noting?.done}finally{noting=null}
  }
  scope.addEventListener?.('message',e=>{e.stopImmediatePropagation();turn=turn.then(()=>one(e))})
}
