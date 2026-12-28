// The side that runs the world, behind a message port: a worker of the page
// (physics-worker.js), the page itself, or anything else with a port. The
// page's side is physics.js.
//
// A game that has rules of its own for every tick writes a worker of its own:
//
//   import {physicsHost} from '../engine/src/physics/host.js'
//   physicsHost(self,{rules:(sim,page)=>({
//     before(tick){..},          // before a tick: push, drive, walk
//     after(tick){..},           // after it: sim.hits, sim.touches, sim.moves
//     message(data){..}          // what the page sent with physics.tell(data)
//   })})
//
// and gives it to the page: createPhysics({worker:new Worker(new URL(..),{type:'module'})}).
// page.tell(data) sends something back. The rules talk to the world itself
// (sim.js), at once and without waiting. What they add shows up in the page
// as physics.on('came',thing=>..).
//
// Given as a function that makes such a worker, createPhysics({worker:()=>new
// Worker(..)}), the world goes on in another one when the first has ended or
// does not come back from what it does. There the rules begin anew, with
// page.again true and the tick the world has come to: what the page made is
// there again, what they made themselves they have to make again. (A world that
// follows a server begins at its tick 0 again, and is then where the server is.)
//
// In a world that follows a server (physics.follow) ticks may be played again.
// The rules are called again for them, with `true` as their second value: what
// they do to the world has to be done again, what is only seen or heard not.
import {stopped} from './core.js'
import {following} from './following.js'
import {createSim} from './sim.js'
import {squaresThrough} from './squares.js'
import {turnVector} from './turns.js'

// What a tick tells, in bytes for each: see world.c, walker.c and joints.c,
// and `righted` below.
export const RECORDS={moves:48,hits:64,touches:16,walkers:96,ended:48,righted:80}
// When so many runs one after the other end in an error, the world is over.
const STUCK=60
// ms after which the page is told that this is still at work, and what can
// take much longer than a tick.
const BEAT=250,LONG=new Set(['load','save','base','describe','outline','leap'])

export function physicsHost(port,{rules=null}={}){
  // Before the world is there messages wait.
  let sim=null,game=null,led=null,early=[],over=false,listens={hits:false,touches:false}
  // The page calls a thing or a joint by a number below 0 until it has been
  // told its real one, and a long list by the number it was sent with.
  const refs=new Map(),births=[],shapes=new Map(),spare=[],drives=new Map()
  // What the page knows is there, what came or went since and at which tick,
  // and what the page calls those of them that it made itself. Of what came,
  // where that was, and of what went, what fell out of the world.
  const there={things:new Set(),joints:new Set()},changed={things:new Map(),joints:new Map(),holes:new Map()},tokens={things:new Map(),joints:new Map()},cradles=new Map(),fallen=new Set()
  let born=[],tied=[],renamed=[],retied=[],lost=[],errors=[],buffer=null,used=0
  // What happened when the module had to be brought back (rescue.js), and
  // whether things may be somewhere else since without having moved there.
  let recovered=[],anew=false,stuck=0
  // Of what turns out when ticks are played again the page hears as if it had
  // happened after them.
  const change=(kind,ref)=>changed[kind].set(ref,led?.repeats?led.since:sim.tick)
  // Which parts of a pack are gone (items.js), as the page knows it.
  const holes=new Map()
  // Ground that comes in squares (pages.js): what loads them lives in the page.
  // Of what stands in them the page does not hear, only which are there. walked:
  // the people that are moved from there, as the page calls them. lines: to the
  // helpers that make it (squares.js), if it is not the page that loads it.
  let ground=null,asked=0,lines=null
  const isGround=ref=>!!sim.thing(ref)?.page,loading=new Map(),squares=new Map(),walked=new Set()
  // It may come between two ticks, for those who wait for it (ready). No run tells
  // of that.
  let isTelling=false
  function tellGround(){
    if(isTelling)return
    isTelling=true
    queueMicrotask(()=>{
      isTelling=false
      if(over||!squares.size&&!errors.length)return
      send({type:'laid',squares:[...squares.values()],errors});squares.clear();errors=[]
    })
  }

  // said: when the page heard of this the last time. long: it knows that what is
  // done now may take its time.
  let said=0,long=false
  const send=(message,move=[])=>{said=performance.now();long=false;port.postMessage(message,move)}
  // A page takes a thread that says nothing for dead (physics.js).
  function beat(takes=long){
    const at=performance.now()
    if(takes===long&&at-said<BEAT)return
    said=at;long=takes;port.postMessage({type:'beat',long})
  }
  // In a world that follows a server things may get other numbers.
  const who=n=>led?led.follow.now(n<0?led.follow.own(n)||refs.get(n)||0:n):n>=0?n:refs.get(n)??0
  const tieOf=n=>led?led.follow.jointNow(n<0?led.follow.owned(n)||refs.get(n)||0:n):n>=0?n:refs.get(n)??0
  function shapeOf(s){
    if(s?.pieces)return {...s,pieces:s.pieces.map(shapeOf)}
    if(s?.items)return {...s,items:s.items.map(shapeOf)}
    if(s?.of)return {...s,of:s.of.map(shapeOf)}
    if(s?.use===undefined)return s
    const {use,...rest}=s
    return {...shapes.get(use),...rest}
  }
  // Has to be cut, or made coarser, before it is felt.
  const listOf=s=>s.points??s.heights??s.ready??s.items??s.of??s.pieces,heavy=s=>!!s&&(s.use!==undefined||!!listOf(s))
  // A description that is small enough to be told. all: with its long lists,
  // for what the page has not made and has to know (load).
  function brief({shape,...rest},all=false){
    if(all)return {...rest,...shape&&{shape}}
    return {...rest,...shape&&{shape:listOf(shape)?{type:shape.type}:shape}}
  }

  // Where a joint holds the two, each in its own axes, and how long it is.
  const ends=ref=>{const {frames}=sim.joint(ref),length=sim.link(ref)?.made.length;return {frames,...length!==undefined&&{length}}}
  // Something the page made has its number.
  function known(kind,token,ref){if(!led?.repeats){refs.set(token,ref);births.push([serial,token]);tokens[kind].set(ref,token)}}
  // The joint another one is to release, unless that has gone by now.
  const released=n=>{const ref=tieOf(n);return ref&&sim.joint(ref)?ref:null}

  const DO={
    add(o){
      // A list may be gone from the page when this is done again.
      const {thing,what}=o,made=o.made??=what.shape?{...what,shape:shapeOf(what.shape)}:what
      if(what.type==='walker')walked.add(thing)
      if(what.from)made.from={...what.from,thing:who(what.from.thing)}
      const ref=led?led.follow.add(made,thing):sim.add(made)
      known('things',thing,ref)
      if(!led?.repeats&&what.without?.length)holes.set(ref,new Set(what.without))
    },
    join({joint,thing,to,made}){
      const a=who(thing),b=to===null?null:who(to)
      // One of the two may be gone before the page could know.
      if(!sim.has(a)||b!==null&&!sim.has(b))return void lost.push({tick:sim.tick,ref:joint})
      const how=made.releases==null?made:{...made,releases:released(made.releases)}
      known('joints',joint,led?led.follow.join(a,b,how,joint):sim.join(a,b,how))
    },
    tune({joint,values}){const ref=tieOf(joint);if(sim.joint(ref))sim.tune(ref,values)},
    unjoin({joint}){sim.unjoin(tieOf(joint))},
    remove:(o,ref)=>{sim.remove(ref);drives.delete(ref)},
    // The page has it so already.
    take(o,ref){
      if(!led?.repeats){const gone=holes.get(ref)??new Set();for(const i of o.items)if(o.back)gone.delete(i);else gone.add(i);holes.set(ref,gone)}
      if(o.back)sim.putBack(ref,o.items);else sim.take(ref,o.items)
    },
    place:(o,ref)=>{sim.place(ref,o.at,o.turn);drives.delete(ref)},
    right:(o,ref)=>sim.right(ref,o),
    // The page says where something is to be. It gets there in even steps,
    // however many ticks that takes.
    drive(o,ref){const s=sim.get(ref);drives.set(ref,{at0:s.at,turn0:s.turn,at1:o.at??s.at,turn1:o.turn??s.turn,from:sim.tick,to:o.seconds>0?sim.tick+Math.max(1,Math.round(o.seconds*sim.rate)):null})},
    drove:(o,ref)=>sim.drive(ref,o.at,o.turn),
    push:(o,ref)=>sim.push(ref,o.by,o),
    twist:(o,ref)=>sim.twist(ref,o.by,o),
    speed:(o,ref)=>sim.speed(ref,o.speed,o.spin),
    set:(o,ref)=>sim.set(ref,o.values),
    walk:(o,ref)=>{walked.add(o.thing);sim.walk(ref,o)},
    gait:(o,ref)=>sim.gait(ref,o.values),
    blast:o=>sim.blast(o.at,o),
    gravity:o=>sim.gravity(o.by),
    wind:o=>sim.wind(o.as),
    shape:o=>{shapes.set(o.number,o.shape)},
    unshape:o=>{shapes.delete(o.number)},
    listen:o=>{Object.assign(listens,o.to)},
    tell:o=>game?.message?.(o.data,!!led?.repeats),
    // From now on this world follows another one, or no longer does.
    follow(o){if(led)throw RangeError('This world follows a server already');led=following(sim,host,o.how)},
    unfollow(){led?.dispose();led=null},
    receive:o=>led?.follow.receive(o.bytes),
    // A player who follows a server needs ground where he is himself. All else
    // is where the server says.
    pages(o){
      const people=()=>[...new Set([...walked].map(who))].map(ref=>ref&&sim.walking(ref)?.at).filter(Boolean)
      loading.clear()
      ground=sim.pages({...o.how,
        load:o.through?(i,j)=>lines?lines.load(i,j):Promise.reject(Error('Nobody makes this ground at the moment'))
          :(i,j)=>new Promise((yes,no)=>{loading.set(++asked,{yes,no});send({type:'load',ask:asked,i,j})}),
        wrong(e,i,j){wrong(`page ${i}, ${j}`,e);tellGround()},
        who:()=>led?people():null})
    },
    look:o=>ground?.look(o.at),
    renew:o=>ground?.renew(o.i,o.j),
    ready:o=>{ground?.ready(...o.at)},
    unpage(){ground?.dispose();ground=null}
  }
  const FREE=new Set(['add','join','tune','unjoin','blast','gravity','wind','shape','unshape','listen','tell','follow','unfollow','receive','pages','look','renew','ready','unpage'])
  // These are not done again when ticks are played again: a drive is, step by
  // step, as 'drove'.
  const ONCE=new Set(['drive','shape','unshape','listen','follow','unfollow','receive','pages','look','renew','ready','unpage'])
  const wrong=(what,e,thing=0)=>{if(!led?.repeats)errors.push({thing,what,message:e?.message??String(e)})}
  function obey(o){
    try{
      if(FREE.has(o.do)){
        DO[o.do](o)
        for(const f of sim.flaws.splice(0))if(!led?.repeats)errors.push({what:o.do,...f})
        return
      }
      const ref=who(o.thing)
      // It may have fallen out of the world before the page could know.
      if(ref&&sim.has(ref))DO[o.do](o,ref)
    }catch(e){
      if(stopped(e))throw e
      wrong(o.do,e,o.joint??o.thing)
    }
  }
  function rule(name,...args){
    try{game?.[name]?.(...args)}catch(e){
      if(stopped(e))throw e
      wrong(`the rules (${name})`,e)
    }
  }

  // use: does what one of these steps is.
  function steer(to,use=obey){
    for(const [was,d] of drives){
      const ref=who(was)
      if(ref!==was){drives.delete(was);drives.set(ref,d)}
      d.to??=to
      if(!sim.has(ref)||sim.tick>=d.to){drives.delete(ref);continue}
      const k=(sim.tick+1-d.from)/(d.to-d.from),a=d.turn0,b=d.turn1,s=a[0]*b[0]+a[1]*b[1]+a[2]*b[2]+a[3]*b[3]<0?-1:1
      use({do:'drove',thing:ref,at:d.at0.map((v,i)=>v+(d.at1[i]-v)*k),turn:a.map((v,i)=>v+(s*b[i]-v)*k)})
    }
  }

  function room(bytes){
    if(used+bytes>(buffer?.byteLength??0)){
      const more=new ArrayBuffer(Math.max(4096,(used+bytes)*1.5+7&~7))
      if(buffer)new Uint8Array(more).set(new Uint8Array(buffer,0,used))
      buffer=more
    }
    return new Uint8Array(buffer)
  }
  // Where all is that did not move in this tick, as if it had been put there.
  function standing(){
    const moved=new Set();sim.moves.each(ref=>moved.add(ref))
    return sim.own.filter(ref=>!moved.has(ref)).map(ref=>[ref,sim.get(ref)]).filter(([,s])=>s.type!=='still').map(([ref,{at,turn,awake}])=>{
      const r=new ArrayBuffer(RECORDS.moves)
      new Float64Array(r,0,3).set(at);new Float32Array(r,24,4).set(turn);new Uint32Array(r,40,2).set([ref,awake?2:3])
      return new Uint8Array(r)
    })
  }
  // What a tick told, as it lies in the module's memory, one after the other
  // in one buffer that goes over to the page. late: what earlier ticks have to
  // tell now that they have been played again, and what of this one has been
  // told before (following.js).
  function note(late=null){
    const {x}=sim.core,part={tick:sim.tick,moves:sim.moves.count,hits:listens.hits?x.px_hits():0,touches:listens.touches?x.px_touches():0,walkers:x.px_walking(0),ended:sim.endings,righted:0}
    const from={moves:x.px_moves(),hits:x.px_hitlist(),touches:x.px_touchlist(),walkers:x.px_answer(),ended:x.px_endedlist()}
    const all=anew?standing():[];anew=false
    for(const key in from){
      const size=RECORDS[key],bytes=part[key]*size,more=key==='moves'?all:late?.[key]??[],to=room(bytes+more.length*size)
      if(bytes)to.set(sim.core.u8.subarray(from[key],from[key]+bytes),used)
      if(key==='hits'&&late?.not.size)for(let i=0,k=0,n=part.hits;i<n;i++)if(late.not.has(i))part.hits--;else{to.copyWithin(used+k*size,used+i*size,used+(i+1)*size);k++}
      if(key==='walkers'&&late?.steps.size)for(let i=0,p=used>>2,u=new Uint32Array(buffer),f=new Float32Array(buffer);i<part.walkers;i++,p+=24){
        const s=late.steps.get(u[p+23])
        if(s){u[p+21]=u[p+21]&~(s.not??0)|s.is;f[p+16]=Math.max(f[p+16],s.speed)}
      }
      used+=part[key]*size
      for(const m of more){to.set(m,used);used+=size}
      part[key]+=more.length
    }
    if(sim.endings)for(const {joint} of sim.ended)change('joints',joint)
    return part
  }
  // What was put right after that: where it is now, and how far from there it
  // was. at f64x3 @0, turn f32x4 @24, off f32x3 @40, bent f32x4 @52, ref u32
  // @68, asleep u32 @72.
  function righted(part,shifts){
    room(shifts.size*RECORDS.righted)
    const f64=new Float64Array(buffer),f32=new Float32Array(buffer),u32=new Uint32Array(buffer)
    for(const [ref,{at,turn}] of shifts){
      const s=sim.get(ref),p=used>>2
      if(!s)continue
      f64.set(s.at,used>>3);f32.set(s.turn,p+6);f32.set(at,p+10);f32.set(turn,p+13);u32[p+17]=ref;u32[p+18]=s.awake?0:1
      used+=RECORDS.righted;part.righted++
    }
  }

  // What the page has to be told of all that came and went.
  function changes(all=false){
    const out={born,came:[],went:[],took:[],tied,parted:lost,renamed,retied,paired:host.paired,errors,recovered,squares:[...squares.values()]}
    for(const [ref,tick] of changed.things){
      const token=tokens.things.get(ref),was=there.things.has(ref)||token!==undefined,is=sim.has(ref)
      if(token!==undefined)out.born.push(token,ref)
      if(is){
        there.things.add(ref)
        if(!was){
          const thing=sim.thing(ref)??{}
          out.came.push({tick,ref,thing:brief(thing,all),...cradles.get(ref)??before(ref,sim.tick-tick)})
          if(thing.without)holes.set(ref,new Set(thing.without));else holes.delete(ref)
        }
      }else{there.things.delete(ref);holes.delete(ref);if(was)out.went.push({tick,ref,why:fallen.has(ref)?'fell':'removed'})}
    }
    // Parts that went, or came back, without the page having said so.
    for(const [ref,tick] of changed.holes){
      if(!sim.has(ref)||!there.things.has(ref)&&!tokens.things.has(ref))continue
      const knows=holes.get(ref)??new Set(),now=new Set(sim.thing(ref)?.without),went=[...now].filter(i=>!knows.has(i)),back=[...knows].filter(i=>!now.has(i))
      if(went.length)out.took.push({tick,ref,items:went,back:false})
      if(back.length)out.took.push({tick,ref,items:back,back:true})
      if(now.size)holes.set(ref,now);else holes.delete(ref)
    }
    for(const [ref,tick] of changed.joints){
      const token=tokens.joints.get(ref),was=there.joints.has(ref),is=!!sim.joint(ref)
      if(is){
        there.joints.add(ref)
        if(token!==undefined)out.tied.push({tick,joint:token,ref,...ends(ref)})
        else if(!was)out.tied.push({tick,ref,theirs:led?.follow.jointTheirs(ref)??0,...sim.link(ref),...ends(ref)})
      }else{there.joints.delete(ref);if(token!==undefined||was)out.parted.push({tick,ref:token??ref,broken:host.broken.get(ref)})}
    }
    for(const kind in changed){changed[kind].clear();tokens[kind]?.clear()}
    cradles.clear();fallen.clear();host.broken.clear();squares.clear()
    born=[];tied=[];renamed=[];retied=[];host.paired=[];lost=[];errors=[];recovered=[]
    return out
  }
  // About where a thing was so many ticks ago.
  function before(ref,ticks){const s=sim.get(ref);return {at:s.at.map((v,i)=>v-s.speed[i]*ticks/sim.rate),turn:s.turn}}
  // What following.js needs of this.
  const host={
    change,listens,paired:[],broken:new Map(),note,righted,steer,obey:o=>obey(o),rule:(...a)=>rule(...a),
    wrong(message){errors.push({thing:0,what:'follow',message})},
    // Things and joints that have other numbers now: [old, new].
    rename(things,joints){
      for(const [old,ref] of things){
        const token=tokens.things.get(old)
        if(token!==undefined){born.push(token,old);tokens.things.delete(old);there.things.add(old)}
        if(there.things.delete(old)){there.things.add(ref);renamed.push([old,ref])}
        for(const map of [cradles,holes])if(map.has(old))map.set(ref,map.get(old))
        changed.things.set(ref,changed.things.get(old)??sim.tick)
      }
      for(const [old,ref] of joints){
        const token=tokens.joints.get(old)
        if(token!==undefined&&sim.joint(ref)){tied.push({tick:sim.tick,joint:token,ref:old,...ends(ref)});tokens.joints.delete(old);there.joints.add(old)}
        if(there.joints.delete(old)){there.joints.add(ref);retied.push([old,ref])}
        changed.joints.set(ref,changed.joints.get(old)??sim.tick)
      }
    }
  }

  let serial=0
  function run(m){
    const began=performance.now(),parts=[]
    serial=m.serial
    for(const b of m.back)if(spare.length<4)spare.push(b)
    buffer=spare.pop()??null;used=0
    for(const o of m.orders){beat(o.do==='add'&&heavy(o.what.shape));if(led&&!ONCE.has(o.do))led.order(o);else obey(o)}
    // The page knows the numbers of what was born until then.
    while(births.length&&births[0][0]<=m.seen)refs.delete(births.shift()[1])
    const to=Math.min(m.to,sim.tick+m.most)
    try{
      if(led&&sim.tick>=to)led.now()
      while(sim.tick<to){
        beat(false)
        if(led){parts.push(led.tick(to));continue}
        steer(to)
        rule('before',sim.tick,false)
        sim.step()
        parts.push(note())
        rule('after',sim.tick,false)
      }
      stuck=0
    }catch(e){
      // The world is as it was, unless its module has given up for good.
      if(stopped(e)||++stuck>STUCK)throw e
      wrong('a tick',e)
    }
    const message={type:'ran',serial,tick:sim.tick,parts,data:buffer,...changes(),net:led?.news()??null,count:sim.count,awake:sim.awake,ms:performance.now()-began}
    buffer=null
    send(message,message.data?[message.data]:[])
  }
  // All that was said until the world followed another one, once more and at
  // once: the same calls give the same world with the same numbers. The page
  // remembers how it all looks and what became of it. gone: what it does not
  // have any more. If that is still there when the world has come to where the
  // server is, it is told like anything else that comes.
  function level(m){
    const began=performance.now(),late=[]
    serial=m.serial
    for(const {load,orders,to} of m.runs){
      if(load){beat(true);restore(load)}
      for(const o of orders??[]){beat(o.do==='add'&&heavy(o.what.shape));obey(o)}
      while(sim.tick<to){beat(false);steer(to);rule('before',sim.tick,false);sim.step();rule('after',sim.tick,false)}
    }
    for(const n of m.gone)for(const kind in tokens){
      const ref=refs.get(n)
      if(tokens[kind].get(ref)===n){tokens[kind].delete(ref);changed[kind].delete(ref);late.push([kind,ref])}
    }
    // What went wrong then has been told.
    errors=[];lost=[]
    send({type:'ran',level:true,serial,tick:sim.tick,parts:[],data:null,...changes(),net:null,count:sim.count,awake:sim.awake,ms:performance.now()-began})
    for(const [kind,ref] of late)change(kind,ref)
  }
  function restore(saved){
    sim.load(saved);drives.clear()
    for(const kind in there)for(const ref of [...there[kind],...kind==='things'?sim.own:sim.joints]){change(kind,ref);if(kind==='things'&&(holes.has(ref)||sim.thing(ref)?.without))change('holes',ref)}
  }
  // Where everything is, for a page that comes to it anew.
  const places=(all=false)=>({tick:sim.tick,...changes(all),net:led?.news()??null,places:sim.own.map(ref=>{const s=sim.get(ref);return [ref,!s.awake,...s.at,...s.turn]})})

  const ASK={
    // Joints too, each as a line from the one thing by its place to the other.
    outline(at,{radius=12,...o}={}){
      const joints=[],near=p=>p.every((v,i)=>Math.abs(v-at[i])<=radius)
      for(const ref of sim.joints){
        const {thing,to,frames}=sim.joint(ref),ends=[thing,to].map((t,i)=>{const s=t?sim.get(t):null;return s?[s.at.map((v,k)=>v+turnVector(s.turn,s.centre)[k]),turnVector(s.turn,frames[i].at).map((v,k)=>v+s.at[k])]:[frames[i].at,frames[i].at]})
        const [[a,b],[d,c]]=ends
        if(near(b)||near(c))joints.push(a,b,b,c,c,d)
      }
      return {...sim.outline(at,{radius,...o}),joints}
    },
    ray:(a,b,o)=>sim.ray(a,b,o),rayAll:(a,b,o)=>sim.rayAll(a,b,o),sweep:(s,a,b,o)=>sim.sweep(shapeOf(s),a,b,o),
    within:(s,a,o)=>sim.within(shapeOf(s),a,o),touching:n=>sim.has(who(n))?sim.touching(who(n)):[],state:n=>sim.get(who(n)),joint:n=>sim.joint(tieOf(n)),
    hash:()=>sim.hash(),base:()=>sim.base(),save:()=>sim.save(),describe:()=>sim.describe(),memory:()=>({...sim.memory,lists:shapes.size,waiting:refs.size}),
    load(saved){
      if(led)throw RangeError('A world that follows a server cannot be loaded: stop that first')
      restore(saved)
      return {...places(true),falls:sim.falls,blows:sim.blows}
    },
    leap(from,to){led?.leap(from,to);return places()}
  }
  function answer({ask,what,args}){
    beat(LONG.has(what))
    try{
      const value=ASK[what](...args.map(a=>a?.skip?{...a,skip:[a.skip].flat().map(who)}:a))
      send({type:'answer',ask,value},value?.bytes?.buffer?[value.bytes.buffer]:[])
    }catch(e){
      if(stopped(e))throw e
      send({type:'answer',ask,error:e.message})
    }
  }

  async function start(m){
    // The page asks for the same one, and gets it when this thread is gone.
    if(m.lock)await new Promise(held=>navigator.locks.request(m.lock,()=>{held();return new Promise(()=>{})}).catch(held))
    try{
      const world=await createSim(m.options,{bytes:m.bytes,module:m.module,alive:beat})
      sim=world
      if(m.tick)sim.skip(m.tick)
      const heard=(kind,ref)=>{change(kind,ref);led?.change(kind,ref)}
      sim.watch({
        came(ref){if(isGround(ref))return;heard('things',ref);if(!led?.repeats){const {at,turn}=sim.get(ref);cradles.set(ref,{at,turn})}},
        went(ref,fell){if(isGround(ref))return;if(fell)fallen.add(ref);cradles.delete(ref);heard('things',ref)},
        took(ref){if(!isGround(ref))heard('holes',ref)},
        joined:ref=>heard('joints',ref),parted:ref=>heard('joints',ref),
        page(i,j,refs){squares.set(i+' '+j,[i,j,refs]);tellGround()},
        recovered(what){recovered.push(what);if(what.how!=='same')anew=true}
      })
      game=await rules?.(sim,{tell:data=>send({type:'tell',data}),again:!!m.again})??null
      send({type:'ready',matters:sim.matters,kinds:sim.kinds,rate:sim.rate})
    }catch(e){over=true;return send({type:'failed',message:e.message})}
    const waiting=early;early=null
    for(const w of waiting)take(w)
  }
  function take(m){
    if(over)return
    if(m.type==='start')return void start(m)
    if(early)return void early.push(m)
    try{
      if(m.type==='run')run(m)
      else if(m.type==='level')level(m)
      else if(m.type==='ask')answer(m)
      else if(m.type==='page'){const l=loading.get(m.ask);loading.delete(m.ask);m.error?l?.no(Error(m.error)):l?.yes(m.things?.map(t=>t&&{...t,shape:shapeOf(t.shape)}))}
      else if(m.type==='lines'){lines?.end(m.why);lines=m.ports?squaresThrough(m.ports):null}
      else if(m.type==='end'){over=true;lines?.end();sim.dispose();port.close?.()}
      else wrong('a message',TypeError('unknown message '+m.type))
    }catch(e){
      // The module has given up, and could not be brought back.
      over=true;send({type:'broken',message:e.message})
    }
  }
  port.onmessage=({data})=>take(data)
}
