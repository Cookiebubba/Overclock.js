// Physics for a page: things that fall, roll and stack, people who walk,
// scenery that stops them. The world runs on a thread of its own; the page
// says what is to happen and is told where everything is.
//
//   const physics=await createPhysics()
//   physics.still(level,{matter:'stone'})            // a three.js object and all in it
//   const crate=physics.add(mesh,{matter:'wood'})    // the mesh moves by itself from now on
//   crate.on('hit',hit=>{if(hit.speed>2)knock(hit.at)})
//   crate.push([0,300,0])                            // kg m/s
//   const me=physics.walker({at:[4,0,2]})            // a person, by his feet
//   me.walk({want:[1.4,0],jump:pressed})             // m/s along x and z
//
//   physics.join(door,null,{type:'hinge',at:[1,1,0],axis:[0,1,0]})
//
//   physics.update(seconds)                          // every frame, before drawing
//   camera.position.set(...me.eye())
//
// Without three.js: physics.add({shape:{type:'box',size:1},at:[0,3,0]}) gives
// a thing whose `at` and `turn` can be read. What a description can hold is
// told in sim.js and shapes.js, materials in matter.js, hinges and ropes in
// joints.js, paths of lifts in paths.js. A world that is too large to be there
// all at once comes in squares: physics.pages({load}), pages.js. Nothing asked
// of the world is answered at once: ray() and the like give a promise that is
// kept in the next frame or the one after.
//
// The world runs in ticks (60 a second unless told otherwise) that have
// nothing to do with frames. What is shown lies between two ticks, so it moves
// evenly at any frame rate, and pace .2 is slow motion without stutter.
//
// With others: a server runs the world (sim.js) and tells each player in few
// bytes what he cannot know (share.js). The page runs it too, and follows:
//
//   build(physics)                                   // the same level in the same order
//   const net=physics.follow()
//   socket.onmessage=({data})=>net.receive(data)     // what share.news() gave there
//   me=net.thing(number)                             // what has that number on the server
//   me.walk(order);socket.send(pack({order,next:net.next,have:net.have}))
//
// and there, when that comes: share.have(player,have), and before tick `next`
// sim.walk(his walker,order).
//
// When something goes wrong in the module it is put right there (rescue.js).
// When the whole thread is gone or does not come back from what it does,
// another one goes on from what the page knows (anew.js). Of both the page is
// told: physics.on('recovered',what=>..).
import {askAgain,jointAgain,ordersAgain,pathAgain,thingAgain} from './anew.js'
import {physicsHost,RECORDS} from './host.js'
import {checkThing,checkValues,ROW,WALKER} from './sim.js'
import {breeze,gone,sameWind} from './air.js'
import {assemble} from './assembly.js'
import {describeLevel,describeObject,describeScenery,isObject,placeIn} from './colliders.js'
import {countOf,itemOf} from './items.js'
import {checkJoint,checkTuning} from './joints.js'
import {checkPages,squaresAround} from './pages.js'
import {along} from './paths.js'
import {createPlayer} from './player.js'
import {createShown,instanceSize} from './shown.js'
import {number,turnTurn,turnVector,turned,unit,vector,whole} from './turns.js'
import {movingObject} from '../scene/motion.js'

// When the thread said that what it does may take its time, the page waits so
// many times as long for a sign of it.
const LONG=20
// So often in so many ms the world is made anew. Then it is over.
const LIVES=3,WHILE=300000
// So many ms after a helper that makes ground is gone there is another one.
const ANOTHER=500
// Whoever has gone his own way for more ticks than that has no level any more
// that a server could have as well. And what can be told to a thread that is
// not where the server is yet.
const YOUNG=600,SOON=new Set(['receive','follow','listen','shape','unshape','pages','look','renew','ready','unpage'])
// LEAD: no tick is asked for more than so many earlier than it is shown.
const LEAD=4,EVENTS=['hit','touch','gone','came','took','break','joined','error','recovered','tell'],OWN=['hit','touch','gone','took'],WALKERS=['jump','land'],HELD=['break','gone']

// thread:false runs the world in the page itself. worker: one of the game's
// own, with its rules for every tick (host.js), or a function that makes one:
// then the world goes on in another one should the first be gone. Everything
// else are settings of the world: SIM_DEFAULTS in sim.js. patience: so many
// seconds a thread that has something to do may say nothing before the page
// takes it for dead. (While it works it says so four times a second. When it
// has ended the page knows at once.)
export async function createPhysics({thread=true,worker=null,rules=null,module=null,bytes=null,patience=1.5,...options}={}){
  if(rules&&worker)throw RangeError('The rules of a worker stand in the worker: physicsHost(self,{rules})')
  const apart=thread&&typeof Worker!=='undefined'
  if(rules&&apart)throw RangeError('Rules cannot be handed to another thread. Write a worker that calls physicsHost(self,{rules}) and give it as `worker`, or say thread:false')
  const make=typeof worker==='function'?worker:worker?()=>worker:apart?()=>new Worker(new URL('./physics-worker.js',import.meta.url),{type:'module',name:'physics'}):()=>direct(rules)
  const begin=(tick=0,again=false)=>started(make(),{type:'start',options,module,bytes,tick,again})
  // Rules begin anew with another thread. Only who says how to make one is
  // ready for that.
  return page(await begin(),typeof worker==='function'||!worker&&!rules?begin:null,patience)
}

// A thread with a world in it, and what it said before that was there. lock:
// what it holds as long as it lives, by the name of it: who asks for the same
// one gets it when the thread has ended, however that came.
async function started(port,message){
  const lock=typeof Worker!=='undefined'&&port instanceof Worker&&navigator.locks?'physics '+crypto.randomUUID():null
  message.lock=lock
  const early=[],ready=await new Promise((yes,no)=>{
    port.onmessage=({data})=>data.type==='ready'?yes(data):data.type==='failed'?no(Error('Physics: '+data.message)):early.push(data)
    port.onerror=e=>no(Error('Physics: the worker did not start. '+(e.message??'')))
    port.postMessage(message)
  }).catch(e=>{port.terminate?.();throw e})
  return {port,ready,early,lock}
}

// The host in the page itself: for tests, for browsers without workers in
// modules, for looking into it.
function direct(rules){
  const inside={postMessage(data){outside.onmessage?.({data})}},outside={postMessage(data){inside.onmessage({data})}}
  physicsHost(inside,{rules})
  return outside
}

// begin(tick,again): another thread like the first one, or null when nobody
// can make one.
function page({port,ready:{matters,kinds,rate},early,lock},begin,patience){
  const matterIndex=new Map(matters.map((name,i)=>[name,i])),shown=createShown(rate),far=typeof EventTarget!=='undefined'&&port instanceof EventTarget
  // Things by the row of their number in the world; those whose row already
  // has another while the picture is not so far; and those that have no
  // number yet, by the one they got here.
  const rows=[],leaving=new Map(),unborn=new Map(),joints=new Map(),listeners=new Map(),asks=new Map(),eyes=new Set()
  // In ticks: the moment that is shown, the last tick that has come and the
  // last asked for. beat: how much a frame takes, lead: how much earlier than
  // that a tick has to be asked for so that it comes in time, slack: by how
  // much the last ones came too early, at the least.
  let clock=0,latest=0,asked=0,beat=0,lead=0,slack=Infinity,watched=0,shownTick=0,pace=1,recording=false,blows=null
  let serial=0,seen=0,flying=0,next=1,token=0,over=null,hearing=0
  let orders=[],back=[],queue=[],waits=[],net=null
  // renewing: there is no world until another thread is ready. silent: seconds
  // since the last sign of this one, at the last frame (framed, ms). long: it
  // said that it may take its time. falls: the gravity since that was said.
  // sent: what went out and was not answered yet, in its order: {serial,
  // orders} or {ask}. lives: when the world was made anew. repeated: the run
  // that did so, cause: {at, why} until it is back, doubt: the numbers of the
  // things and joints that may have been the reason.
  let renewing=false,silent=0,long=false,falls=null,touching=false,framed=0,sent=[],repeated=0,cause=null,doubt=null
  const lives=[]
  // Whoever begins to follow a server has the same level as that. level: what
  // was said until then, for a thread that has to begin there as well: {orders,
  // to} or {load}; null when that is too long ago. start: how the following
  // began. returning: such a thread is on its way to where the server is: what
  // is known here and not there yet, by the numbers the server has for it and
  // by its key, what is said meanwhile, and who had which number.
  let level=begin?[]:null,start=null,returning=null
  // ms: what the last run took the thread, for so many ticks. apply: what all
  // of physics took the page from the update before to the last one, the
  // thread's messages included. late: frames that had to wait for a tick.
  // recovered: how often the module failed and was brought back.
  const stats={ms:0,ticks:0,count:0,awake:0,moving:0,late:0,apply:0,recovered:0,get waiting(){return over?0:flying}}
  let handled=0

  function order(o){
    if(over==='disposed')throw Error('This physics has been disposed of')
    if(over)return
    if(returning&&!SOON.has(o.do))returning.said.push(o);else orders.push(o)
  }
  const thing=ref=>{const t=rows[ref&ROW];return t?.ref===ref?t:leaving.get(ref)??null}
  function name(t,ref){
    const before=rows[ref&ROW]
    if(before)leaving.set(before.ref,before)
    unborn.delete(t.token);t.ref=ref;rows[ref&ROW]=t;t.heard=true
    if(t.level)t.theirs||=ref
  }
  // It has another number now (follow.js). What is still to be shown calls it
  // by the old one.
  function rename(old,ref){
    const t=thing(old)
    if(!t)return
    if(rows[old&ROW]===t)rows[old&ROW]=undefined
    leaving.set(old,t);(t.were??=[]).push(old);name(t,ref)
  }
  function retie(old,ref){const j=joints.get(old);if(j){(j.were??=[]).push(old);j.ref=ref;joints.set(ref,j)}}
  function forget(t,why){
    if(t.gone)return
    t.gone=true
    unborn.delete(t.token);for(const ref of [t.ref,...t.were??[]])leaving.delete(ref)
    if(rows[t.ref&ROW]===t)rows[t.ref&ROW]=undefined
    if(t.theirs)net?.lose(t)
    try{tell(t.hears,'gone',{thing:t,why});tell(listeners,'gone',{thing:t,why})}finally{shown.drop(t)}
  }

  // Of a joint: why is 'broke', 'gone' (one of the two is), 'removed' or 'loaded'.
  function untie(j,why){
    if(j.gone)return
    j.gone=true;unborn.delete(j.token);for(const ref of [j.ref,...j.were??[]])joints.delete(ref)
    tell(j.hears,'gone',{joint:j,why})
  }
  // Gives the joint if it was not the page that made it.
  function tied({joint:n,ref,theirs=0,frames,length,thing:a,to,made},isLevel){
    const was=n?unborn.get(n):returning?.joints.get(isLevel?ref:theirs),j=was??(n?null:new Joint(made,thing(a),to?thing(to):null))
    if(!j)return null
    unborn.delete(j.token);j.ref=ref;j.theirs||=j.level?ref:theirs;j.frames=frames;j.far=length;joints.set(ref,j)
    return was?null:j
  }

  const tell=(set,name,what)=>{const all=set?.get(name);if(all?.size)for(const use of [...all])use(what)}
  function hear(set,name,use,known){
    if(!known.includes(name))throw RangeError(`There is no event "${name}" here. Known: ${known.join(', ')}`)
    if(!set.has(name))set.set(name,new Set())
    set.get(name).add(use)
    // The thread is not asked for what nobody hears.
    if(name==='hit'&&!hearing++)order({do:'listen',to:{hits:true}})
    if(name==='touch'){touching=true;order({do:'listen',to:{touches:true}})}
    return ()=>{if(set.get(name).delete(use)&&name==='hit'&&!--hearing&&!over)order({do:'listen',to:{hits:false}})}
  }

  // Long lists go over once and are called by a number from then on, until
  // the page has none of them any more.
  const LISTED=['type','points','triangles','heights','ready','nx','nz','cell','sides','coarse','twigs','cards','grid','most','matters']
  let lists=new WeakMap()
  const lost=typeof FinalizationRegistry==='undefined'?null:new FinalizationRegistry(number=>{if(!over)orders.push({do:'unshape',number})})
  function pack(s){
    if(s.pieces)return {...s,pieces:s.pieces.map(pack)}
    if(s.items)return {...s,items:s.items.map(pack)}
    if(s.of)return {...s,of:s.of.map(pack)}
    const list=s.points??s.heights??s.ready
    if(!list||list.length<60)return s
    const own=LISTED.filter(k=>s[k]!==undefined)
    if(s.matter!==undefined&&typeof s.matter!=='string')own.push('matter')
    if(!lists.has(list))lists.set(list,[])
    const known=lists.get(list)
    let entry=known.find(e=>e.own.length===own.length&&own.every(k=>e.shape[k]===s[k]))
    if(!entry){
      const shape={};for(const k of own)shape[k]=s[k]
      known.push(entry={own,shape,number:next++});lost?.register(list,entry.number)
      order({do:'shape',number:entry.number,shape})
    }
    const rest={...s};for(const k of own)delete rest[k]
    return {...rest,use:entry.number}
  }

  // A description as it goes over: of what it was a part the number.
  const outgoing=({from,...made})=>({...made,...made.shape&&{shape:pack(made.shape)},...from&&!from.thing.gone&&{from:{...from,thing:from.thing.key}}})
  // Of what is in a level: which of its things it stands in, and as which parts.
  const within=new WeakMap()
  function furnish(t,items){
    t.items=items
    items.forEach(({object},i)=>{const w=within.get(object);if(w?.t===t)w.items.push(i);else within.set(object,{t,items:[i]})})
    return t
  }
  // All of an object that stands in a level leaves it.
  function leave(object){
    const all=new Map()
    object.traverse(o=>{const w=within.get(o);if(w&&!w.t.gone){if(!all.has(w.t))all.set(w.t,[]);all.get(w.t).push(...w.items)}})
    for(const [t,items] of all)t.part(items,false)
  }
  // The object that is drawn for a part, if the engine lets it move.
  function pictureOf(from){
    const it=from?.thing?.items?.[from.item]
    return it&&movingObject(it.object)?it:null
  }

  // What came back ----------------------------------------------------------

  function took(m){
    if(m.type==='beat')long=m.long
    else if(m.type==='ran'){
      flying--;seen=m.serial;long=false;sent=sent.filter(s=>!(s.serial<=seen))
      // What came or went between two ticks does so once the picture is there:
      // before the second one is shown.
      const events=changed(m).map(e=>({...e,tick:Math.max(e.tick,latest)+1})),upTo=tick=>{while(events.length&&events[0].tick<=tick)queue.push(events.shift())}
      const views=m.data&&{f64:new Float64Array(m.data),f32:new Float32Array(m.data),u32:new Uint32Array(m.data),i32:new Int32Array(m.data),u16:new Uint16Array(m.data)}
      let start=0
      m.parts.forEach((part,i)=>{
        upTo(part.tick)
        queue.push({tick:part.tick,part,views,start,serial:m.serial,last:i===m.parts.length-1})
        for(const k in RECORDS)start+=part[k]*RECORDS[k]
      })
      upTo(Infinity)
      if(!m.parts.length&&m.data)back.push(m.data)
      const e=level?.find(e=>e.serial===m.serial)
      if(e)e.to=m.tick
      if(returning)asked=m.tick
      else{latest=m.tick;if(!flying)asked=latest}
      stats.ms=m.ms;stats.ticks=m.parts.length;stats.count=m.count;stats.awake=m.awake
      const done=waits.filter(w=>w.serial<=m.serial);waits=waits.filter(w=>w.serial>m.serial)
      // Of what is left out of a level that has been told before.
      for(const e of m.errors)if(m.serial!==repeated||e.item===undefined)fail(e)
      for(const w of done)w.yes()
      if(cause&&seen>=repeated){
        const {at,why}=cause
        cause=null;stats.recovered++
        tell(listeners,'recovered',{how:'anew',why,call:null,tick:latest,ticks:0,things:[],ms:performance.now()-at})
      }
      if(!flying&&!over&&(orders.length||wanted()>asked))pump(wanted())
    }else if(m.type==='answer'){
      const a=asks.get(m.ask);asks.delete(m.ask);long=false;sent=sent.filter(s=>s.ask!==m.ask)
      // What a saved world is loaded over does not matter any more.
      if(a.what==='load'&&begin){const at=level?.findIndex(e=>e.ask===m.ask)??-1;if(at>=0)m.error?level.splice(at,1):level.splice(0,at)}
      m.error?a.no(Error('Physics: '+m.error)):a.yes(m.value)
    }else if(m.type==='load')lay(m)
    else if(m.type==='laid'){for(const square of m.squares)laid(...square);for(const e of m.errors)fail(e)}
    else if(m.type==='tell')tell(listeners,'tell',m.data)
    else if(m.type==='broken')broken(m.message)
  }
  // What is new, what has another number, and what is the server's. Gives what
  // the picture has not come to yet, in the order in which it happened. loaded:
  // what comes is known here with all there is to know of it, and is not of
  // the rules' making.
  function changed(m,loaded=false){
    const events=[]
    for(const square of m.squares)laid(...square)
    for(const {tick,ref,items,back} of m.took){const t=thing(ref),moved=t?.heard?t.learn(items,back,m.serial):[];if(moved.length)events.push({tick,took:t,items:moved,back})}
    for(const {things,...what} of m.recovered){stats.recovered++;tell(listeners,'recovered',{...what,things:(things??[]).map(thing).filter(Boolean)})}
    for(let i=0;i<m.born.length;i+=2){const t=unborn.get(m.born[i]);if(t)name(t,m.born[i+1])}
    for(const [old,ref] of m.renamed)rename(old,ref)
    const numbers=returning&&new Map(m.paired)
    for(const {tick,ref,thing:made,at,turn} of m.came){
      const back=returning&&(returning.things.get(m.level?ref:numbers.get(ref))??returning.keys.get(made.key))
      if(back&&!back.ref&&!back.gone){name(back,ref);continue}
      if(made.from)made.from={...made.from,thing:thing(made.from.thing)}
      const came=create(made);came.ruled=!loaded;name(came,ref);events.push({tick,came,at,turn})
    }
    if(net&&m.net)net.took(m.net,m.paired)
    for(const t of m.tied){const joined=tied(t,m.level);if(joined){joined.ruled=!loaded&&!joined.theirs;events.push({tick:t.tick,joined})}}
    for(const [old,ref] of m.retied)retie(old,ref)
    for(const {tick,ref,broken} of m.parted)events.push({tick,parted:ref,broken})
    for(const {tick,ref,why} of m.went)events.push({tick,gone:ref,why})
    return events.sort((a,b)=>a.tick-b.tick)
  }
  function happened({came,at,turn,took,items,back,joined,parted,broken,gone,why}){
    if(came){shown.add(came,at,turn);came.showPart();tell(listeners,'came',came)}
    else if(took){
      if(back)took.stand(items)
      const what={thing:took,items,back};tell(took.hears,'took',what);tell(listeners,'took',what)
    }
    else if(joined)tell(listeners,'joined',joined)
    else if(parted){
      const j=joints.get(parted)??unborn.get(parted)
      if(j&&broken)broke(j,{at:j.ends[0],force:broken[0],twist:broken[1]})
      else if(j)untie(j,'gone')
    }else{const t=thing(gone);if(t)forget(t,why)}
  }
  function broke(joint,how){tell(joint.hears,'break',{joint,...how});tell(listeners,'break',{joint,...how});untie(joint,'broke')}

  // A tick that the picture has come to.
  function reached({part,views,start,serial:of,last}){
    try{
      if(!views)return
      // Of a thing that was put somewhere else since, older news do not count.
      shown.tick(views,start,part.moves,ref=>{const t=thing(ref);return t&&t.waits<=of?t:null})
      let at=start+part.moves*RECORDS.moves
      if(part.righted)shown.right(views,start+['moves','hits','touches','walkers','ended'].reduce((sum,k)=>sum+part[k]*RECORDS[k],0),part.righted,thing)
      if(hearing)tellHits(part.hits,at,views)
      at+=part.hits*RECORDS.hits;tellTouches(part.touches,at,views)
      at+=part.touches*RECORDS.touches;tellWalkers(part.walkers,at,views)
      at+=part.walkers*RECORDS.walkers;tellEnded(part.ended,at,views)
    }finally{
      shownTick=part.tick
      if(last&&views)back.push(views.f64.buffer)
    }
  }
  function tellHits(count,start,{f64,f32,u32,i32,u16}){
    const all=listeners.get('hit')?.size
    for(let n=0,o=start;n<count;n++,o+=RECORDS.hits){
      const d=o>>3,p=o>>2,h=o>>1,a=thing(u32[p+11]),b=thing(u32[p+12]),forA=a?.hears?.get('hit')?.size,forB=b?.hears?.get('hit')?.size
      if(!all&&!forA&&!forB)continue
      const at=[f64[d],f64[d+1],f64[d+2]],normal=[f32[p+6],f32[p+7],f32[p+8]],speed=f32[p+9],push=f32[p+10],item=i32[p+15]
      const partA=u16[h+26],partB=u16[h+27],matterA=matters[u16[h+28]],matterB=matters[u16[h+29]],page=inPage(u32[p+11],u32[p+12])
      if(all)tell(listeners,'hit',{a,b,at,normal,speed,push,partA,partB,matterA,matterB,item,...page})
      // For the one it happened to: the normal points to itself.
      if(forA)tell(a.hears,'hit',{thing:a,other:b,at,normal:normal.map(v=>-v),speed,push,part:partA,otherPart:partB,matter:matterA,otherMatter:matterB,item,...page})
      if(forB)tell(b.hears,'hit',{thing:b,other:a,at,normal,speed,push,part:partB,otherPart:partA,matter:matterB,otherMatter:matterA,item,...page})
    }
  }
  function tellTouches(count,start,{u32,u16}){
    for(let n=0,p=start>>2;n<count;n++,p+=4){
      const a=thing(u32[p]),b=thing(u32[p+1]),begins=!!(u32[p+3]&1),felt=!!(u32[p+3]&2),partA=u16[p*2+4],partB=u16[p*2+5],page=inPage(u32[p],u32[p+1])
      tell(listeners,'touch',{a,b,begins,felt,partA,partB,...page})
      tell(a?.hears,'touch',{thing:a,other:b,begins,felt,part:partA,otherPart:partB,...page})
      tell(b?.hears,'touch',{thing:b,other:a,begins,felt,part:partB,otherPart:partA,...page})
    }
  }
  function tellWalkers(count,start,{f32,u32,i32,u16}){
    for(let n=0,p=start>>2;n<count;n++,p+=RECORDS.walkers/4){
      const t=thing(u32[p+23]),w=t?.state,is=u32[p+21]
      if(!w)continue
      w.speed=[f32[p+6],f32[p+7],f32[p+8]];w.over=[f32[p+9],f32[p+10],f32[p+11]];w.normal=[f32[p+12],f32[p+13],f32[p+14]]
      w.height=f32[p+15];w.turn=f32[p+17];w.ground=thing(u32[p+18]);w.page=inPage(u32[p+18])?.page??null;w.part=u16[p*2+38];w.item=i32[p+20];w.aloft=i32[p+22]/rate
      w.standing=!!(is&257);w.sliding=!!(is&2);w.low=!!(is&4);w.squeezed=!!(is&32);w.stopped=!!(is&64);w.waits=!!(is&512);w.matter=is&17?matters[u16[p*2+39]]:null
      if(is&8)tell(t.hears,'jump',{thing:t})
      if(is&16)tell(t.hears,'land',{thing:t,speed:f32[p+16],matter:w.matter,ground:w.ground})
    }
  }

  function tellEnded(count,start,{f64,f32,u32}){
    for(let n=0,o=start;n<count;n++,o+=RECORDS.ended){
      const d=o>>3,p=o>>2,j=joints.get(u32[p+6])
      if(!j)continue
      if(u32[p+9]===1)broke(j,{at:[f64[d],f64[d+1],f64[d+2]],force:f32[p+10],twist:f32[p+11]})
      else untie(j,'gone')
    }
  }

  function fail({thing:n,what,message,item}){
    const t=n<0?unborn.get(n):n?thing(n):null
    // One mesh of a level: all else of it stands.
    if(item!==undefined){
      const object=t?.items?.[item]?.object??null,error=Error(`Physics: ${what}: ${object?`"${object.name||object.type}"`:`part ${item}`} is left out. ${message}`)
      if(listeners.get('error')?.size)tell(listeners,'error',{error,thing:t,object})
      else console.warn(error.message)
      return
    }
    if(what==='add'&&t){t.failed=message;forget(t,'failed')}
    if(what==='join'&&t){t.failed=message;untie(t,'failed')}
    const error=Error(`Physics: ${what}: ${message}`)
    if(listeners.get('error')?.size)tell(listeners,'error',{error,thing:t})
    else console.error(error.message,t?.made??'')
  }
  // The world cannot go on where it is.
  function broken(message){
    if(over)return
    while(lives.length&&performance.now()-lives[0]>WHILE)lives.shift()
    if(canRenew()&&lives.length<LIVES)anew(message)
    else end(message)
  }
  const canRenew=()=>!!begin&&(!net||!!level)
  // Nor anywhere else. Everything stays where it is.
  function end(message){
    over='broken'
    const error=Error('Physics: '+message)
    ground?.end?.()
    for(const a of [...asks.values(),...waits])a.no(error)
    asks.clear();waits=[]
    fail({what:'the world has stopped',message})
  }
  // Ground in squares (pages.js) ----------------------------------------------

  // {load, how, there, which, waits, places}: which squares are there, what
  // stands in which of them, who waits for one, and the places that count
  // besides those of people.
  let ground=null
  // What stands in one is asked for here. It goes over like an order, after
  // the long lists that are in it.
  async function lay({ask,i,j}){
    const from=port,mine=ground
    let things=null,error
    try{
      // Never while the world is in the middle of a tick (thread:false).
      await null
      things=[await mine?.load(i,j)??[]].flat()
    }catch(e){error=e?.message??String(e)}
    if(over||renewing||port!==from||ground!==mine)return
    const packed=things?.map(t=>t?.shape&&!t.shape.heights?{...t,shape:pack(t.shape)}:t)
    if(orders.length)pump()
    port.postMessage({type:'page',ask,things:packed,error})
  }
  // Ground that helpers make (squares.js) goes straight from them to the thread, by
  // lines that are tied here. When one of them is gone all get new ones, and what
  // had not come yet is asked for once more.
  function tie(mine){
    const mark=mine.mark={},isMine=()=>ground===mine&&mine.mark===mark&&!over&&!renewing
    const ports=mine.connect(why=>{
      if(!isMine())return
      port.postMessage({type:'lines',why})
      setTimeout(()=>{if(isMine())tie(mine)},ANOTHER)
    })
    port.postMessage({type:'lines',ports},ports)
  }
  const squareOf=(x,z)=>Math.floor(x/ground.how.size)+' '+Math.floor(z/ground.how.size)
  function laid(i,j,refs){
    if(!ground)return
    const key=i+' '+j,{there,which,waits}=ground
    for(const ref of there.get(key)?.refs??[])which.delete(ref)
    if(!refs)return void there.delete(key)
    there.set(key,{i,j,refs});refs.forEach((ref,k)=>{if(ref)which.set(ref,[i,j,k])})
    ground.waits=waits.filter(w=>w.key!==key||w.yes())
  }
  // {page:[i,j,k]} when one of them is something that stands in a square.
  function inPage(a,b){const page=ground?.which.get(a)??ground?.which.get(b);return page&&{page}}
  // The same for another thread, that has none of it yet.
  function layAgain(){
    if(!ground)return
    ground.there.clear();ground.which.clear()
    if(ground.connect)tie(ground)
    order({do:'pages',how:ground.how,through:!!ground.connect})
    if(ground.places)order({do:'look',at:ground.places})
    for(const at of new Set(ground.waits.map(w=>w.at)))order({do:'ready',at})
  }
  function pages(given={}){
    for(const key of ['who','wrong'])if(key in given)throw RangeError(`"${key}" is for sim.pages(). Here it goes by the people this page moves and by look(), and physics.on('error') tells what went wrong`)
    const {load,who,wrong,connect,end,...how}=checkPages(given),mine={load,how,connect,end,there:new Map(),which:new Map(),waits:[],places:null}
    const isMine=()=>ground===mine
    ground?.dispose();ground=mine
    if(connect)tie(mine)
    order({do:'pages',how,through:!!connect})
    return Object.assign(mine,{face:{
      get there(){return [...mine.there.values()].map(({i,j})=>[i,j])},
      has:(x,z)=>isMine()&&mine.there.has(squareOf(x,z)),
      // Kept when the ground is there, and for so many metres around: before
      // somebody is put there. The page may stand still until then.
      ready(x,z,around=0){
        const at=[number(x,'x'),number(z,'z'),number(around,'around',0,1e4)],lacks=isMine()?squaresAround(...at,how.size).map(([i,j])=>i+' '+j).filter(key=>!mine.there.has(key)):[]
        const all=Promise.all(lacks.map(key=>new Promise(yes=>mine.waits.push({key,at,yes}))))
        if(lacks.length){order({do:'ready',at});pump()}
        return all.then(()=>{})
      },
      // Places where ground has to be though nobody walks there, [[x,z],..]
      // or [x,y,z]: of a camera, for example. In every frame if need be.
      look(list){
        const at=(typeof list[0]==='number'?[list]:list).map(p=>p.length>2?[p[0],p[2]]:p).map(p=>p.map(Math.round))
        if(!isMine()||`${at}`===`${mine.places}`)return
        mine.places=at;order({do:'look',at})
      },
      // What stands there has become another: it is loaded once more, and all
      // of it changes in one tick.
      renew(i,j){if(isMine())order({do:'renew',i,j})},
      dispose(){if(isMine())mine.dispose()}
    },dispose(){
      order({do:'unpage'});ground=null;mine.there.clear();mine.which.clear();end?.()
      for(const w of mine.waits.splice(0))w.yes()
      if(connect&&!renewing)port.postMessage({type:'lines'})
    }}).face
  }

  // From now on that thread is heard.
  function attach(){
    port.onmessage=({data})=>{
      if(over)return
      const began=performance.now()
      silent=0
      try{took(data)}finally{handled+=performance.now()-began}
    }
    // Something went wrong there outside of the world, in a timer of the
    // game's rules for example. The world is not over by that; if the thread
    // is, it says nothing from now on.
    port.onerror=e=>{if(!over)fail({what:'the thread',message:e.message??'an error without words'})}
    const mine=port
    if(lock)navigator.locks.request(lock,()=>{if(port===mine&&!renewing)broken('the thread has ended')}).catch(()=>{})
  }
  attach()
  // Every frame: it has something to do, and says nothing. The time in which
  // no frames are drawn does not count.
  function watch(){
    const at=performance.now(),since=Math.min(.1,(at-framed)/1000)
    framed=at
    if(!canRenew()||renewing||!sent.length)return void(silent=0)
    silent+=since
    if(silent>patience*(long?LONG:1)*2**lives.length)broken(`the thread has not answered for ${silent.toFixed(1)} s`)
  }

  // Another thread, and the world goes on there from what is known here. Until
  // then all stands still, and what is said meanwhile waits. In a world that
  // follows a server it begins with the level once more, and hears all else
  // from the server: that has the same numbers for all things then, and knows
  // better than this page where they are.
  async function anew(why){
    const at=performance.now(),old=port
    lives.push(at);cause??={at,why};renewing=true;flying=1;long=false
    old.onmessage=old.onerror=null;old.terminate?.()
    // It takes one message after the other, so it was at the first that has no
    // answer. All of that is told again. But when the new one fails over it as
    // well, the next has to go on without.
    const [first]=sent,message='the thread failed twice over this'
    let open=sent.flatMap(s=>s.orders??[])
    sent=[]
    if(seen<repeated){
      for(const n of doubt)if(unborn.has(n))fail({thing:n,what:unborn.get(n) instanceof Joint?'join':'add',message})
      open=open.filter(o=>!o.doubt)
    }
    // With the level itself nothing can be left out.
    if(seen>=repeated||net){
      const had=first?.orders??[]
      doubt=had.filter(o=>o.do==='join'||o.do==='add').map(o=>o.joint??o.thing).reverse()
      for(const o of had)o.doubt=true
    }
    for(const [n,a] of asks)if(a.what==='leap'){asks.delete(n);a.yes(null)}
    const blamed=asks.get(first?.ask)
    if(blamed?.failed){asks.delete(first.ask);blamed.no(Error('Physics: '+message))}
    else if(blamed)blamed.failed=true
    // The newest that came counts, also if it was not shown yet.
    for(const q of queue.splice(0))try{if(q.part)reached(q);else happened(q)}catch(e){queueMicrotask(()=>{throw e})}
    clock=latest;shown.show(1)
    const was=returning,follows=net,said=[...open,...orders,...was?.said??[]]
    orders=[];lists=new WeakMap()
    if(net)net.again()
    returning=net?{said:said.filter(o=>o.do==='tell')}:null
    let next=null
    try{next=await begin(net?0:latest,true)}catch(e){why+='. '+e.message}
    if(over)return void next?.port.terminate?.()
    renewing=false;flying=0
    if(!next)return end(why)
    // It has stopped following meanwhile.
    if(follows!==net){lives.pop();repeated=0;next.port.terminate?.();return anew(why)}
    ;({port,lock}=next);attach();back=[]

    // All that is there, the oldest first. now, tie: how a thing or a joint
    // that had this number is called now.
    const waiting=orders,things=shown.things.sort((a,b)=>b.token-a.token),held=[...new Set([...joints.values(),...was?.joints?.values()??[],...[...unborn.values()].filter(j=>j instanceof Joint)])].filter(j=>!j.gone).sort((a,b)=>b.token-a.token)
    const [now,tie]=[things,held].map((all,i)=>{
      const by=new Map(all.flatMap(t=>[t.token,t.ref,...t.were??[]].filter(Boolean).map(n=>[n,t]))),earlier=was?.[i?'tie':'now']
      return n=>{const t=by.get(n);return !t?earlier?.(n)??0:t.gone?0:t.key}
    })
    rows.length=0;leaving.clear();joints.clear();unborn.clear();orders=[]
    order({do:'listen',to:{hits:hearing>0,touches:touching}})
    for(const t of [...things,...held]){t.ref=0;t.were=undefined;t.waits=0;if(t.level||!net||!t.theirs)unborn.set(t.token,t)}
    if(net){
      // What was there at the beginning gets the number it had, and all that
      // the server knows is known by the one it has there.
      const by=(all,key)=>new Map(all.filter(key).map(t=>[key(t),t]))
      Object.assign(returning,{now,tie,things:by(things,t=>t.theirs),joints:by(held,j=>j.theirs),keys:by(things,t=>!t.theirs&&!t.ruled&&t.made.key)})
      const gone=level.flatMap(e=>e.orders??[]).filter(o=>o.do==='add'||o.do==='join').map(o=>o.joint??o.thing).filter(n=>!unborn.has(n))
      asked=0;repeated=Infinity;sent.push({serial:++serial});flying++
      port.postMessage({type:'level',serial,runs:level.map(({orders,to,load})=>({orders,to,load})),gone})
      order({do:'follow',how:{...start.how,life:net.life}});layAgain();orders.push(...waiting)
      pump()
      for(const m of next.early)took(m)
      return
    }
    // Everything gets a number again, as if it had just been made. What rules
    // made they make again.
    level=null;asked=latest
    if(falls)order({do:'gravity',by:falls})
    if(blows)order({do:'wind',as:blows})
    layAgain()
    orders.push(...waiting.filter(o=>o.do==='shape'))
    for(const t of things)addAgain(t)
    for(const j of held)joinAgain(j,tie)
    orders.push(...ordersAgain([...said,...waiting],now))
    askOn(now,tie)
    for(const m of next.early)took(m)
  }
  // A thing as it is now, for a thread that does not know it. Of what had only
  // just been made nothing else has been heard yet.
  function addAgain(t){
    if(t.gone)return
    if(t.ruled)return forget(t,'lost')
    const {speed,spin,asleep}=t.made,at=shown.at(t),turn=shown.turn(t),isNew=!t.heard
    const what=thingAgain(t.made,isNew?{at,turn,speed,spin,asleep}:{at,turn,speed:t.walks?t.state.speed:shown.speed(t),spin:shown.spin(t),asleep:t.asleep})
    if(!what)return forget(t,'lost')
    order({do:'add',thing:t.token,what:outgoing(what)})
    if(t.walks){
      const {standing,speed,over:along}=t.state
      if(!isNew)order({do:'right',thing:t.token,at,speed:standing?along:speed,standing})
      if(t.wants)order({do:'walk',thing:t.token,...t.wants})
    }
    if(t.goal?.until>clock)order({do:'drive',thing:t.token,at:t.goal.at,turn:t.goal.turn,seconds:(t.goal.until-clock)/rate})
  }
  function joinAgain(j,tie){
    if(!j.gone&&(j.ruled||!j.thing||j.thing.gone||j.to?.gone))untie(j,j.ruled?'lost':'gone')
    if(j.gone)return
    const made=j.frames?jointAgain({...j.made,...j.far!==undefined&&{length:j.made.length??j.far}},j.frames):j.made,free=made.releases
    order({do:'join',joint:j.token,thing:j.thing.key,to:j.to?j.to.key:null,made:free==null?made:{...made,releases:typeof free==='number'?tie(free):free.gone?null:free.key}})
  }
  // All of that goes out, and the questions that have no answer yet once more.
  function askOn(now,tie){
    const questions=[...asks].map(([n,{what,args}])=>question(n,what,askAgain(what,args,what==='joint'?tie:now)))
    pump(asked);repeated=serial
    for(const q of questions){sent.push({ask:q.ask});port.postMessage(q)}
  }
  // The world is where the server is again. What has not come back is not there
  // any more, and what only this page has comes to it now.
  function returned(){
    const {things,joints:ties,said,now,tie}=returning
    returning=null
    for(const j of [...ties.values(),...unborn.values()])if(j instanceof Joint&&!j.ref&&(j.theirs||j.level))untie(j,'removed')
    for(const t of [...things.values(),...unborn.values()])if(t instanceof Thing&&!t.ref&&(t.theirs||t.level))forget(t,'removed')
    if(falls!==start.falls)order({do:'gravity',by:falls})
    if(blows!==start.blows)order({do:'wind',as:blows})
    const own=[...unborn.values()].sort((a,b)=>b.token-a.token)
    for(const t of own)if(t instanceof Thing)addAgain(t)
    for(const t of shown.things)if(t.ref&&t.walks&&t.wants)order({do:'walk',thing:t.ref,...t.wants})
    for(const j of own)if(j instanceof Joint)joinAgain(j,tie)
    orders.push(...said.filter(o=>o.do==='tell'))
    askOn(now,tie)
  }

  // What goes out -----------------------------------------------------------

  // So far the world has to be for the next frame to find its ticks.
  const wanted=()=>recording||net&&(net.busy||!net.here)?asked:Math.ceil(clock+beat+lead-1e-6)
  function pump(to=asked){
    // It goes out as soon as there is a world again.
    if(renewing)return
    const message={type:'run',serial:++serial,seen,to:asked=Math.max(asked,to),most:8,orders,back}
    if(level&&!net){level.push({serial,orders,to:asked});if(asked>YOUNG)level=null}
    sent.push({serial,orders});orders=[];back=[];flying++
    port.postMessage(message,far?message.back:[])
  }

  // Every frame, with the seconds since the last one, before the picture is
  // drawn. A page that was away for long goes on where it was.
  function update(seconds){net?.frame();go(seconds)}
  function go(seconds){
    if(over)return
    const began=performance.now()
    recording=false
    watch()
    onward(seconds)
    if(!over&&!flying&&(orders.length||wanted()>asked))pump(wanted())
    stats.moving=shown.moving;stats.apply=performance.now()-began+handled;handled=0
  }
  function onward(seconds){
    let step=Math.min(Math.max(+seconds||0,0),.1)*pace*rate
    beat+=(step-beat)*(step>beat?beat?.5:1:.15)
    if(net){
      // The server's time counts. Before the first news nothing goes on.
      if(net.busy||!net.here&&!net.ready(beat+lead))return
      const haste=net.here?net.haste(net.aim(beat+lead)-clock):null
      if(haste===null)return void leap()
      step*=haste
    }
    clock+=step
    if(clock>latest+1e-6){
      // The thread was not ready in time: this frame waits for it, and from
      // now on it is asked that much earlier.
      if(serial>2&&!renewing){stats.late++;lead=Math.min(LEAD,lead+Math.max(.25,clock-latest));slack=Infinity;watched=0}
      clock=latest
    }else{
      // What is asked for early shows late what the player does. So when all
      // came with time to spare, a little of that is given back.
      slack=Math.min(slack,latest-clock)
      if(++watched>600){if(slack>.75)lead=Math.max(0,lead-.25);slack=Infinity;watched=0}
    }
    for(const to=Math.ceil(clock-1e-6);queue.length&&queue[0].tick<=to;){
      const q=queue.shift()
      if(q.part)reached(q);else happened(q)
      if(over)return
    }
    shown.show(Math.min(1,Math.max(0,clock-shownTick+1)),seconds)
    for(const t of eyes)t.look(seconds)
  }

  // The same for recordings and tests, where no moment may be left out: it
  // waits for the thread in place of showing the newest there is, and the
  // thread is never ahead of the picture.
  async function advance(seconds){
    recording=true
    for(let left=+seconds||0;left>1e-9;left-=.1){
      const part=Math.min(left,.1),to=Math.ceil(clock+part*pace*rate-1e-6)
      while(!over&&!returning&&latest<to){
        if(!flying)pump(to)
        if(flying)await new Promise((yes,no)=>waits.push({serial,yes,no}))
      }
      if(over)throw Error('Physics has stopped')
      onward(part)
      stats.moving=shown.moving
    }
  }

  // After all that was said before.
  function ask(what,...args){
    if(over)return Promise.reject(Error('Physics has stopped'))
    // What is asked of a world that is not where it was yet waits until it is.
    const n=next++,q=renewing||returning&&what!=='leap'?null:question(n,what,args)
    if(orders.length)pump()
    if(what==='load'&&begin&&!net)(level??=[]).push({load:args[0],ask:n})
    return new Promise((yes,no)=>{asks.set(n,{yes,no,what,args});if(q){sent.push({ask:n});port.postMessage(q)}})
  }
  // A question as it goes out. Long lists in a shape go before it.
  const question=(ask,what,args)=>({type:'ask',ask,what,args:what==='sweep'||what==='within'?[pack(args[0]),...args.slice(1)]:args})
  const numbers=o=>o?.skip?{...o,skip:[o.skip].flat().map(t=>t?.key??t)}:o
  const met=f=>f&&{...f,thing:thing(f.thing)}

  // The world is at another tick, and everything somewhere else.
  function arrive(m,why){
    for(const q of queue.splice(0))if(q.part){if(q.last&&q.views)back.push(q.views.f64.buffer)}else happened(q)
    latest=asked=shownTick=clock=m.tick
    // What goes and what comes now has to do with that alone.
    for(const {ref} of m.parted){const j=joints.get(ref);if(j)untie(j,why)}
    for(const {ref} of m.went){const t=thing(ref);if(t)forget(t,why)}
    for(const e of changed(m,why==='loaded'))happened(e)
    for(const e of m.errors)fail(e)
    for(const [ref,asleep,...p] of m.places){
      const t=thing(ref)
      if(!t)continue
      t.waits=0;t.asleep=asleep;t.told='';t.lift=null;shown.put(t,p.slice(0,3),p.slice(3))
    }
  }

  // With others ---------------------------------------------------------------

  function follow({ahead,now,...how}={}){
    if(net)throw RangeError('This world follows a server already')
    if(ground)throw RangeError('First follow(), then pages(): until then both worlds have to be the same')
    if(level){
      level.push({orders:[...orders],to:0})
      for(const t of [...shown.things,...joints.values(),...unborn.values()]){t.level=true;t.theirs=t.ref}
    }
    start={how,falls,blows}
    order({do:'follow',how});pace=1
    net=createPlayer({
      rate,order,thing,go,follows:n=>n===net&&!over,
      get asked(){return asked},get latest(){return latest},
      stop(n){
        if(n!==net)return
        net=level=null
        for(const t of [...shown.things,...joints.values(),...unborn.values()]){t.level=false;t.theirs=0}
        // On its way back the thread knows only the level. It goes on from here.
        if(!returning)order({do:'unfollow'})
        else if(!renewing){repeated=0;anew('it stopped following while it began anew')}
      }
    },{ahead,now})
    return net.face
  }
  // To where the server is, at once: at the beginning, and after the page was
  // away. From the newest that is known of it the thread plays on from there.
  async function leap(){
    const mine=net,early=beat+lead,to=Math.max(1,Math.ceil(mine.aim(early)+early))
    mine.busy=true
    try{
      const m=await ask('leap',Math.min(to,mine.newest),to)
      // The thread ended meanwhile, and another one begins.
      if(!m)return
      mine.busy=false
      if(net!==mine||over)return
      mine.here=true;arrive(m,'removed')
      clock=Math.min(latest,Math.max(latest-1,mine.aim(early)))
      if(returning)returned()
    }catch(e){if(!over)fail({what:'follow',message:e.message.replace('Physics: ','')})}
  }

  class Thing{
    constructor(made){
      this.made=made;this.name=made.name??null;this.ref=0;this.token=--token;this.slot=-1
      this.gone=false;this.asleep=!!made.asleep;this.walks=false;this.waits=0;this.hears=null
      this.object=null;this.index=-1;this.scale=null;this.origin=null
      // Where it is being driven to, until which tick. ruled: it was made in
      // the thread, by the rules of the game.
      // heard: it has been in the world. level: it was there when the world
      // began to follow a server. theirs: the number it has there.
      this.goal=null;this.ruled=this.heard=this.level=false;this.theirs=0
    }
    get key(){return this.ref||this.token}
    // Where it is shown now, how it is turned (x, y, z, w), and how fast it
    // goes in m/s.
    get at(){return shown.at(this)}
    get turn(){return shown.turn(this)}
    get speed(){return shown.speed(this)}
    order(o){if(!this.gone)order({...o,thing:this.key});return this}
    // by: kg m/s all at once, or with steady:true newtons for one tick.
    // at: a place in the world, or its middle.
    push(by,how={}){const {at=null,steady=false}=Array.isArray(how)||how.isVector3?{at:how}:how;return this.order({do:'push',by:vector(by,'by'),at:at&&vector(at,'at'),steady})}
    twist(by,{steady=false}={}){return this.order({do:'twist',by:vector(by,'by'),steady})}
    setSpeed(speed,spin=null){return this.order({do:'speed',speed:speed&&vector(speed,'speed'),spin:spin&&vector(spin,'spin')})}
    // What can change while it is there: type, asleep, off, weight, slowing,
    // slowingSpin, fast, restless, noAir, tells, quiet, kind, group, path.
    set(values){checkValues(values,this.made);this.made=pathAgain({...this.made,...values},asked,rate);return this.order({do:'set',values})}
    // A place on it, in its own axes (hit.local), as a point of the world where
    // it is shown now, and back: for feet, hands, marks and lights that go
    // along with it.
    localToWorld(place){const o=this.at;return o&&turnVector(this.turn,place).map((v,i)=>v+o[i])}
    worldToLocal(point){const o=this.at,q=this.turn;return o&&turnVector([-q[0],-q[1],-q[2],q[3]],point.map((v,i)=>v-o[i]))}
    // At once, whatever is in between. It keeps its speed.
    place(at,turn=null){
      if(this.gone)return this
      const p=at?vector(at,'at'):this.at,q=turn?unit(turned(turn)):this.turn
      this.waits=serial+1;this.goal=null;shown.put(this,p,q)
      return this.order({do:'place',at:p,turn:q})
    }
    // There by the next tick, or in so many seconds, with all that stands on
    // it: for things of type 'driven'.
    drive(at,turn=null,seconds=0){
      const to={at:at&&vector(at,'at'),turn:turn&&unit(turned(turn))}
      this.goal=seconds>0?{...to,until:asked+seconds*rate}:null
      return this.order({do:'drive',...to,seconds})
    }
    remove(){if(!this.gone){this.order({do:'remove'});forget(this,'removed')}}

    // Of a level, or whatever else is many in one ({type:'many'}): takes a part
    // out of it by its number (hit.item), and what lies on that falls. Gives what
    // it was, to be added again as a thing of its own: physics.add({...wall.take(
    // 17),speed:[0,0,3]}). null if it was not there any more; for a list of
    // numbers a list. (An object of the level can be added as it is: it leaves
    // the level by itself.)
    take(items){
      const moved=new Set(this.part([items].flat(),false)),out=[items].flat().map(i=>moved.delete(i)?this.item(i):null)
      return Array.isArray(items)?out:out[0]
    }
    // And back to where it was. Gives the numbers of those that did.
    putBack(items){const moved=this.part([items].flat(),true);this.stand(moved);return moved}
    // What a part is and where it stands, whether it is there or not.
    item(i){
      this.counts([i])
      const {made}=this,it=this.items?.[i]
      // Of what the game's rules made the page knows only what kind it is. Where
      // the part is, it hears when it has been added.
      if(!countOf(made.shape))return {from:{thing:this,item:i}}
      const what=itemOf(made,this,i,{at:this.at,turn:this.turn})
      if(it&&it.placed===undefined)it.placed=placeIn(it.object,it.instance,what)
      return it?.placed?{...what,origin:it.placed.origin}:what
    }
    counts(items){
      const {shape}=this.made
      if(shape?.type!=='many')throw RangeError(`Only of what is many in one, a level for example, parts can be taken. This is a ${shape?.type??'walker'}`)
      for(const i of items)whole(i,'item',0,(countOf(shape)||Infinity)-1)
    }
    // Gives which of them were there, or were not.
    part(items,back){
      this.counts(items)
      if(this.gone)return []
      for(const i of items)if(this.items?.[i]&&!back)this.item(i)
      const moved=this.learn(items,back)
      if(!moved.length)return moved
      this.said??=new Map()
      for(const i of moved)this.said.set(i,serial+1)
      this.order({do:'take',items:moved,back})
      return moved
    }
    // of: what is told by that run. What was said here since then is newer.
    learn(items,back,of=Infinity){
      const gone=new Set(this.made.without),moved=[],{without,...made}=this.made
      for(const i of items){
        if(this.said?.get(i)>of)continue
        this.said?.delete(i)
        if(gone.has(i)===back){if(back)gone.delete(i);else gone.add(i);moved.push(i)}
      }
      if(moved.length)this.made=gone.size?{...made,without:[...gone].sort((a,b)=>a-b)}:made
      return moved
    }
    // What was drawn for these goes back to where they stood.
    stand(items){
      for(const item of items){
        const it=pictureOf({thing:this,item})
        if(!it?.placed)continue
        const {at,turn}=this.item(item),{origin,scale}=it.placed;shown.stand({object:it.object,index:it.instance,scale,origin},at,turn)
      }
    }
    // Draws what was drawn for it when it was a part of something.
    showPart(){
      const {made}=this,it=this.object?null:pictureOf(made.from)
      if(!it)return
      made.from.thing.item(made.from.item)
      if(!it.placed)return
      made.origin??=it.placed.origin;this.scale=it.placed.scale;this.show(it.object,it.instance)
    }

    // 'hit' {other, at, normal, speed, push, matter, ..}, 'touch' {other,
    // begins, ..}, 'gone' {why} and 'took' {items, back}, when parts of it went or
    // came back without the page having said so; of a walker 'jump' and 'land'
    // too. Gives a function that ends it.
    on(name,use){
      if(name==='touch'&&!this.made.tells&&!this.made.feels)this.set({tells:true})
      return hear(this.hears??=new Map(),name,use,this.walks?[...OWN,...WALKERS]:OWN)
    }
    // What is to be drawn where it is: an object of three.js, or one of the
    // instances of an InstancedMesh.
    show(object,index=-1){
      this.object=object;this.index=index;this.origin=this.made.origin??null
      if(index>=0)this.scale??=instanceSize(object,index)
      if(!this.gone)shown.draw(this)
      return this
    }
    // All of it, exactly as it is at the newest tick, and what it touches.
    state(){return ask('state',this.key)}
    async touching(){return (await ask('touching',this.key)).map(met)}
  }

  class Walker extends Thing{
    constructor(made){
      super(made);this.walks=true;this.told='';this.wants=null;this.lift=null
      this.state={standing:false,sliding:false,low:false,squeezed:false,stopped:false,waits:false,speed:[0,0,0],over:[0,0,0],normal:[0,1,0],height:made.height??WALKER.height,turn:0,ground:null,page:null,part:0,item:-1,aloft:0,matter:null}
    }
    // want: how fast along x and z (or x, y and z when it flies), until told
    // otherwise. jump: true in the frame the key goes down.
    walk({want=[0,0],jump=false,crouch=false,fly=false}={}){
      const w=vector(want.length===2?[want[0],0,want[1]]:want,'want'),key=`${w}|${!!crouch}|${!!fly}`
      if(jump||key!==this.told){this.told=key;this.wants={want:w,jump:false,crouch:!!crouch,fly:!!fly};this.order({do:'walk',...this.wants,jump:!!jump})}
      return this
    }
    // Changes what it can do: WALKER in sim.js.
    gait(values){this.made={...this.made,...values};return this.order({do:'gait',values})}
    // Where its eyes are: `below` the top of its head. Steps and stones are
    // evened out; jumps, falls and lifts are not.
    eye(below=.12){
      eyes.add(this)
      const [x,y,z]=this.at??[0,0,0]
      return [x,(this.lift?.y??y)+this.state.height-below,z]
    }
    look(seconds){
      if(this.gone){eyes.delete(this);return}
      const y=shown.height(this),w=this.state,dt=Math.min(Math.max(+seconds||0,0),.1)*pace
      if(!this.lift||Math.abs(y-this.lift.y)>1)this.lift={y,rise:0}
      const l=this.lift
      if(!dt)return
      if(w.standing){
        // On a soft spring over the feet, stiffer the faster he goes. A lift
        // takes the spring along. Whoever lands goes a little into his knees.
        const o=12+2*Math.hypot(w.over[0],w.over[2]),e=Math.exp(-o*dt)
        l.y+=(w.ground?.speed?.[1]??0)*dt
        const gap=l.y-y,c=l.rise+o*gap
        l.y=y+(gap+c*dt)*e;l.rise=(l.rise-o*c*dt)*e
      }else{l.y=y+(l.y-y)*Math.exp(-10*dt);l.rise=w.speed[1]}
      l.y=y+Math.max(-.3,Math.min(.3,l.y-y))
    }
  }

  // What holds a thing to another, or to the world (joints.js).
  class Joint{
    constructor(made,thing,to){
      this.made=made;this.name=made.name??null;this.thing=thing;this.to=to;this.ref=0;this.token=--token
      // Where it holds the two, each in its own axes: [{at, turn}, ..]. Known
      // once it is in the world. far: how long it is, if it is a rope.
      this.gone=false;this.hears=null;this.frames=null;this.far=undefined;this.ruled=this.level=false;this.theirs=0
    }
    get key(){return this.ref||this.token}
    // Where it holds the two, in the world, as they are shown now: for
    // drawing a rope from the one to the other.
    get ends(){
      const {made,frames,thing,to}=this
      if(!frames)return [made.at??thing?.at,made.end??made.at??to?.at]
      return [thing.localToWorld(frames[0].at),made.type==='hold'&&made.end?made.end:to?to.localToWorld(frames[1].at):frames[1].at]
    }
    // What can change: limits, friction, motor, spring, cone, length, breaks
    // (null for never), and `end` and `turn` of what is held.
    set(values){
      if(this.gone)return this
      checkTuning(this.made,values)
      this.made={...this.made,...values}
      // What is held is to be somewhere else, seen from what holds it.
      if(this.frames&&this.made.type==='hold'){
        const {to}=this,[one,{at,turn}]=this.frames,q=to&&values.turn!=null?to.turn:null
        this.frames=[one,{at:values.end?to?to.worldToLocal(vector(values.end)):vector(values.end):at,
          turn:values.turn==null?turn:q?turnTurn([-q[0],-q[1],-q[2],q[3]],turned(values.turn)):turned(values.turn)}]
      }
      order({do:'tune',joint:this.key,values})
      return this
    }
    remove(){if(!this.gone){order({do:'unjoin',joint:this.key});untie(this,'removed')}}
    // 'break' {at, force, twist} and 'gone' {why}. Gives a function that ends it.
    on(name,use){return hear(this.hears??=new Map(),name,use,HELD)}
    // {value (its angle or length), speed, force, twist, apart, ..} at the
    // newest tick: readJoint in joints.js.
    state(){return ask('joint',this.key)}
  }

  const create=made=>made.type==='walker'?new Walker(made):new Thing(made)
  function add(made,object=null,index=-1,scale=null){
    checkThing(made)
    const t=create(pathAgain(made,asked,rate)),{at,turn}=made.path?along(made,made.path.start==='now'?0:clock/rate):made
    shown.add(t,vector(at??[0,0,0],'at'),unit(turned(turn)))
    unborn.set(t.token,t)
    order({do:'add',thing:t.token,what:outgoing(made)})
    if(object){t.scale=scale;t.show(object,index)}else t.showPart()
    return t
  }

  // What an object was described as (colliders.js): one thing, or one for each instance.
  const enter=({object,items,...made})=>object.isInstancedMesh?items.map((item,i)=>add({...made,...item.made},object,i,item.scale)):add({...made,...items[0].made},object)

  const physics={
    rate,kinds,matters,stats,
    get tick(){return latest},
    // Seconds of the world that have been shown.
    get time(){return clock/rate},
    // 1 as in real life, .2 slow motion, 0 stands still.
    get pace(){return pace},
    set pace(v){
      if(!(v>=0&&v<=4))throw RangeError(`pace must be from 0 to 4, not ${v}`)
      if(net)throw RangeError('In a world that follows a server time goes as it does there')
      pace=v
    },
    update,advance,

    // A description, or an object of three.js with what its form does not
    // say: {matter, shape:'auto'|'box'|'ball'|'hull'|.., mass, speed, ..}.
    // An InstancedMesh gives a list, one thing for each instance.
    // What stood still in a level so far leaves it, and goes its own way. (For
    // the picture to go along it has to be drawn as something that can move from
    // the beginning: say `removable` when the level is made.)
    add(what,options={}){
      if(!isObject(what))return add({...what,...options})
      const made=describeObject(what,options,matterIndex)
      if(!made.feels)leave(what)
      return enter({object:what,...made})
    },
    // Everything in an object of three.js as one thing that stands still, or a
    // description of one. hit.item tells which part, and thing.items[item]
    // what that was: {object, instance}.
    still(what,options={}){
      if(!isObject(what))return add({type:'still',...what,...options})
      const {items,things,...made}=describeScenery(what,options,matterIndex)
      if(!items.length)throw RangeError(`"${what.name||what.type}" has nothing in it that could stand in the way`)
      return furnish(add(made),items)
    },
    // A whole level: what says in its userData.physics that it is loose or
    // driven (colliders.js) becomes a thing of its own, all else stands still.
    // Gives {still, things}; still is null when nothing does.
    level(root,options={}){
      const {still:all,things}=describeLevel(root,options,matterIndex)
      let still=null
      if(all){const {items,...made}=all;still=furnish(add(made),items)}
      return {still,things:things.flatMap(enter)}
    },
    // Ground that comes in squares as somebody gets near it, for a world that
    // is too large to be there all at once: pages({size, near, .., load}).
    // `load(i,j)` is called here and gives what stands there, or a promise of
    // it. All of it is told in pages.js. Gives {has(x,z), ready(x,z), look(
    // places), renew(i,j), there, dispose()}. What stands in a square is no
    // thing of this page: hits, touches, rays and a walker's state call it null
    // and say in `page` which one it is, [i, j, which of those load gave]. For a
    // world that follows a server: after follow().
    pages,
    // A person by his feet. What he can do: WALKER in sim.js.
    walker(options={}){return add({type:'walker',...options})},
    // Space that only feels: area.on('touch',({other,begins})=>..).
    area(shape,options={}){return add({type:'still',shape,feels:true,...options})},

    // Holds a thing to another, or to the world when `to` is null. What a joint
    // can be: joints.js. Gives a joint with set(), remove(), on() and ends.
    join(thing,to=null,made={}){
      checkJoint(made)
      if(!(thing instanceof Thing)||to&&!(to instanceof Thing))throw RangeError('A joint holds a thing to another one, or to the world: join(thing, other or null, {type, at, ..})')
      const j=new Joint(made,thing,to),{releases}=made
      if(releases!=null&&!(releases instanceof Joint))throw RangeError('A joint releases another joint, one that join() gave')
      if(thing.gone||to?.gone)j.gone=true
      else{unborn.set(j.token,j);order({do:'join',joint:j.token,thing:thing.key,to:to?to.key:null,made:releases?{...made,releases:releases.key}:made})}
      return j
    },
    // Several things and what holds them together, from plain data
    // (assembly.js), at a place and turned as a whole. Gives {things, joints,
    // named}: named.door is the thing called so, for named.door.show(mesh).
    put(parts,where={}){
      if(parts.wind)physics.wind(parts.wind)
      const {things,joints}=assemble(parts,where,{add:t=>add(t),join:physics.join})
      return {things,joints,named:Object.fromEntries(things.filter(t=>t.name).map(t=>[t.name,t]))}
    },

    // Pushes everything away from a place: {radius, falloff, strength, kinds}.
    blast(at,options={}){order({do:'blast',...options,at:vector(at,'at')})},
    gravity(by){falls=vector(by,'gravity');order({do:'gravity',by:falls})},
    // {velocity:[x,z], gusts, size, drift}: air.js. What a sharedWind of the
    // engine says at a time can be given in every frame: only what is new goes
    // to the thread.
    wind(given){
      const tick=Math.floor(clock),was=blows&&{...blows,now:gone(blows,tick,1/rate)},next=breeze(given,was??{now:[0,0]},tick)
      if(was&&sameWind(was,next,tick,1/rate))return
      blows=next;order({do:'wind',as:given?.drift?next:{...next,drift:null}})
    },
    // To the rules of the game in the worker (host.js).
    tell(data){order({do:'tell',data})},

    // way: how far, not only where to. Options: {kinds, skip, felt}. Each
    // gives {thing, at, normal, far, part, matter, item, triangle} or null.
    async ray(at,way,options){return met(await ask('ray',vector(at,'at'),vector(way,'way'),numbers(options)))},
    async rayAll(at,way,options){return (await ask('rayAll',vector(at,'at'),vector(way,'way'),numbers(options))).map(met)},
    async sweep(shape,at,way,options){return met(await ask('sweep',shape,vector(at,'at'),vector(way,'way'),numbers(options)))},
    async within(shape,at,options){return (await ask('within',shape,vector(at,'at'),numbers(options))).map(thing).filter(Boolean)},

    // What it feels around a place, as lines to look at while a game is made:
    // outline.js. Options: {radius, by:'state'|'matter', kinds, skip, most}.
    async outline(options={}){
      const {Outline}=await import('./outline.js')
      return new Outline((at,o)=>ask('outline',vector(at,'at'),numbers(o)),{...options,tick:()=>clock+1})
    },

    // The world to the last bit, and back (saving.js). What was added since
    // is gone then; what was gone is there again and told with 'came'.
    save:()=>ask('save'),
    async load(saved){const m=await ask('load',saved);arrive(m,'loaded');falls=m.falls;blows=m.blows},
    // From now on this world follows the one of a server, see the top. Both
    // have the same level: the same things, added in the same order, in which
    // nothing has happened yet; or this one has just loaded what that one
    // saved. Until the first news come nothing goes on. ahead: what the player
    // does is seen at once, or with false all is shown as it was a moment ago,
    // for those who only look on. ticks, close, known, budget: see follow.js.
    // What can be done with what it gives: player.js.
    follow,
    base:()=>ask('base'),hash:()=>ask('hash'),describe:()=>ask('describe'),memory:()=>ask('memory'),
    // When everything said so far has been done: after loading a level.
    done(){
      if(over)return Promise.reject(Error('Physics has stopped'))
      const promise=new Promise((yes,no)=>waits.push({serial:serial+1,yes,no}))
      pump()
      return promise
    },

    // 'hit' {a,b,at,normal,speed,push,..}, 'touch' {a,b,begins,..}, 'gone'
    // {thing,why}, 'break' {joint,at,force,twist}, 'came' a thing and 'joined'
    // a joint that the game's rules made, 'error' {error,thing} (and object,
    // when it is one mesh of a level that was left out), 'tell' what
    // the rules sent. 'recovered' {how, why, call, tick, ticks, things, ms}: the
    // module that runs the world had failed and goes on (rescue.js); of
    // `things` it had to stop where they are. how is 'anew' when all of the
    // thread was gone and the world goes on in another one, from how things
    // were last. Gives a function that ends it.
    on:(name,use)=>hear(listeners,name,use,EVENTS),
    get things(){return shown.things},
    dispose(){if(over==='disposed')return;if(!over)port.postMessage({type:'end'});over='disposed';ground?.end?.();port.terminate?.();asks.clear()}
  }
  for(const m of early)took(m)
  return physics
}
