// A frame is some forty passes, and three gives every one of them to the card
// by itself: queue.submit() once for each. Between two of them the driver
// closes a list of commands and signals a fence, the system passes it on, and
// the card has nothing to do for some tens of microseconds. Each hand-over
// also costs the page and the browser's own process some time.
//
// Here what is submitted waits until the running task of the page is over,
// or until somebody asks for something that depends on it, and then all of it
// goes to the card in one piece. The order of everything stays as it was:
// - a write into a buffer that comes after a submit becomes a copy between
//   the passes, out of one staging buffer,
// - a large write, or one into a texture, sends off what waits before it,
// - a buffer or texture that is destroyed while something waits is destroyed
//   after the hand-over, and one that is mapped for reading is mapped after it,
// - whoever asks when the card is done hears it of the hand-over that comes,
// - what is drawn into the canvas goes off at once, so that whoever reads the
//   canvas next finds the picture there.
// Nothing outlives a task, so the canvas is complete when the browser takes
// it, and code that knows nothing about this works as before.
//
// Neither the card nor the process that translates for it should wait for the
// end of a long frame of the page. A piece goes off every `patience`
// milliseconds of the page's time, some four or five to such a frame.
const STAGING=2**20,LARGE=2**16,PATIENCE=2

function span(data,offset=0,size){
  const view=ArrayBuffer.isView(data),unit=view?data.BYTES_PER_ELEMENT??1:1
  return new Uint8Array(view?data.buffer:data,(view?data.byteOffset:0)+offset*unit,
    size===undefined?data.byteLength-offset*unit:size*unit)
}

export function gatherSubmits(device,{staging=STAGING,large=LARGE,patience=PATIENCE,later=queueMicrotask,now=()=>performance.now()}={}){
  const {queue}=device,undo=[]
  const counts={submits:0,handed:0,writes:0,staged:0,forced:0}
  // waiting: lists of commands in the order of their submits. copies: the
  // open list that holds the writes since the last of them.
  let on=true,waiting=[],copies=null,used=0,gone=[],reads=[],asked=false,seen=false
  // since: when the last piece went off, or the task first had something.
  let page=null,buffer=null,since=0
  function replace(object,name,make){
    const was=object[name]
    if(!was)return null
    const own=Object.hasOwn(object,name),plain=was.bind(object),put=make(plain)
    object[name]=put
    undo.push(()=>{if(object[name]===put){if(own)object[name]=was;else delete object[name]}})
    return plain
  }
  const pending=()=>waiting.length>0||copies!==null
  function close(){
    if(!copies)return
    waiting.push(copies.finish())
    copies=null
  }
  function flush(){
    if(!pending())return
    close()
    const list=waiting,destroyed=gone,mapped=reads
    waiting=[];gone=[];reads=[]
    if(used){write(buffer,0,page,0,used);used=0}
    submit(list)
    counts.handed++
    since=now()
    // Whoever maps a buffer and then lets go of it hears that it is gone. The
    // other way round it would be a mistake.
    for(const read of mapped)read()
    for(const [object,destroy] of destroyed)destroy.call(object)
  }
  // Take what has been submitted so far, or the first of a task's writes.
  function wait(){
    if(asked)return
    asked=true
    since=now()
    later(()=>{asked=seen=false;flush()})
  }
  const encoder=device.createCommandEncoder.bind(device)
  const submit=replace(queue,'submit',submit=>list=>{
    counts.submits++
    if(!on){counts.handed++;return submit(list)}
    wait()
    close()
    // Three hands over one and the same array every time.
    for(const commands of list)waiting.push(commands)
    if(seen||now()-since>=patience)flush()
  })
  const write=replace(queue,'writeBuffer',write=>(target,at,data,offset,size)=>{
    if(!pending())return write(target,at,data,offset,size)
    const bytes=span(data,offset,size),n=bytes.byteLength
    // What the queue would refuse it shall refuse itself.
    if(!n||n%4||at%4||n>large||used+n>staging){
      counts.forced++
      flush()
      return write(target,at,data,offset,size)
    }
    page??=new Uint8Array(staging)
    buffer??=make({label:'Writes of a frame',size:staging,usage:GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST})
    page.set(bytes,used)
    copies??=encoder({label:'Writes'})
    copies.copyBufferToBuffer(buffer,used,target,at,n)
    used+=n
    counts.writes++
    counts.staged+=n
  })
  // (A trace asks after every pass. To hand over at once would cut the frame to
  // pieces, and what it measures would be another frame.)
  replace(queue,'onSubmittedWorkDone',done=>()=>pending()?new Promise((ok,failed)=>{reads.push(()=>done().then(ok,failed))}):done())
  // These change what the queue has done so far, or ask how it went.
  for(const [object,names] of [[queue,['writeTexture','copyExternalImageToTexture','copyElementImageToTexture']],
    [device,['pushErrorScope','popErrorScope','destroy']]])
    for(const name of names)replace(object,name,was=>(...args)=>{
      if(pending()){counts.forced++;flush()}
      return was(...args)
    })
  const destroyLater=destroy=>function(){pending()?gone.push([this,destroy]):destroy.call(this)}
  const mapLater=map=>function(...args){
    return pending()?new Promise((done,failed)=>{reads.push(()=>map.apply(this,args).then(done,failed))}):map.apply(this,args)
  }
  // One function of each kind for all of them, whatever their number.
  const kinds={}
  function follow(name){
    return replace(device,name,create=>desc=>{
      const made=create(desc)
      if(made?.destroy)made.destroy=(kinds[name]??=destroyLater(made.destroy))
      if(name==='createBuffer'&&desc.usage&GPUBufferUsage.MAP_READ)made.mapAsync=(kinds.map??=mapLater(made.mapAsync))
      return made
    })
  }
  const make=follow('createBuffer')
  follow('createTexture')
  follow('createQuerySet')
  // One broken pass would take the whole frame with it. After the first
  // error every pass goes to the card by itself, as it does without this.
  const broken=()=>{flush();on=false}
  device.addEventListener?.('uncapturederror',broken)
  return {
    flush,
    // Somebody is about to draw into what the page shows. Until the running
    // task is over every pass goes off as soon as it is complete.
    show(){if(on){wait();seen=true}},
    get on(){return on},set on(v){flush();on=!!v},
    get patience(){return patience},set patience(v){patience=v},
    stats:()=>({...counts,on}),
    dispose(){
      flush();on=false
      device.removeEventListener?.('uncapturederror',broken)
      for(const back of undo.splice(0).reverse())back()
      buffer?.destroy()
      buffer=page=null
    }
  }
}

const gatherers=new WeakMap()
export const submitsOf=renderer=>gatherers.get(renderer.backend?.device)??null

// Three asks its backend for the canvas each time it begins a pass that
// draws into it (r187, WebGPUBackend.context).
export function frameSubmits(renderer,options){
  const {backend}=renderer
  if(!backend?.isWebGPUBackend)return null
  let gatherer=submitsOf(renderer)
  if(!gatherer)gatherers.set(backend.device,gatherer=gatherSubmits(backend.device,options))
  if(Object.hasOwn(backend,'context'))return gatherer
  let at=backend,context
  while(at&&!(context=Object.getOwnPropertyDescriptor(at,'context')))at=Object.getPrototypeOf(at)
  if(!context?.get)throw Error('Three no longer asks its backend for the canvas')
  Object.defineProperty(backend,'context',{configurable:true,get(){gatherer.show();return context.get.call(this)}})
  return gatherer
}
