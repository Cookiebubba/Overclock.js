// Ground in pages, for worlds that are too large to be there all at once.
//
//   sim.pages({size:64,near:48,load:async(i,j)=>[
//     {shape:{type:'heights',heights:await heightsOf(i,j),nx:129,nz:129,cell:.5},matter:'soil'},
//     {shape:{type:'capsule',radius:.2,height:6},at:[12,3,40],matter:'wood'}]})
//
// The world is cut into squares of `size` metres along x and z, square (i,j)
// from [i*size, j*size] on, all the way up and down. `load` gives what stands
// there, now or as a promise: things as sim.add takes them, that all stand
// still, with their places seen from the corner [i*size, 0, j*size]. Nothing at
// all is fine too: then there is no ground. It is asked for a square as soon as
// somebody comes near, and what nobody is near to any more goes away.
//
// What stands there is none of the game's things. What hits or touches it, what
// a ray finds and what somebody stands on say `page`: [i, j, which of those that
// load gave].
//
// Nothing falls through a square that is still on its way: whoever gets there
// waits at its edge, with all he touches, and goes on as fast as he was when it
// has come (pages.c). Who walks can turn back meanwhile. What sleeps needs no
// ground, and does not notice when it goes and comes back.
//
// Before somebody is put somewhere: await pages.ready(x,z). The world may stand
// still until then.
//
//   size    m, how long a square is
//   over    m, how far what stands in one may reach out of it: a rock, a log.
//           What is nearer than this to a square needs it
//   near    m around people, and around the places given with look(), in which
//           all has to be there: as far as anybody shoots or looks for something
//   things  m around loose things that move
//   ahead   s: what lies on their way for so long
//   keep    m more, before a square goes away again
//   top     m: what is above this height needs no ground, so that a plane does
//           not wait for the valley below
//   most    so many are asked for at the same time
//   again   s after which one that failed is asked for once more
//   who     a function that gives the places [[x,z],..] of those for whom the
//           world is there, or null when it is there for all that move. For a
//           player who follows a server these are the people he moves himself
//   sight   m from those places: what moves farther away than that needs no
//           ground here. It waits until the server says where it is
//   wrong   wrong(error,i,j): is told of what cannot be loaded or made
//   end     is called when nobody asks for squares any more
//   connect for the page alone, of ground that helper threads make: squares.js,
//           which also makes `load` for ground that a function knows
//
// With others each has pages of his own, and nobody is told of them: the
// server around all that move, a player around himself and what he sees move.
// Give a world its pages when it is shared (createShare) or follows already.
import {stopped} from './core.js'
import {LONGEST} from './sim.js'
import {number,vector,whole} from './turns.js'

export const PAGES={size:64,over:0,near:48,things:8,ahead:1.5,keep:24,top:Infinity,most:4,again:2,who:null,sight:150,load:null,end:null,connect:null,wrong:(e,i,j)=>console.warn(`Physics: page ${i}, ${j}: ${e.message}`)}
export function checkPages(given){
  for(const key in given)if(!(key in PAGES))throw RangeError(`Pages have no setting "${key}". Known: ${Object.keys(PAGES).join(', ')}`)
  const o={...PAGES,...given}
  number(o.size,'size',1,1e5);number(o.over,'over',0,o.size)
  for(const key of ['near','things','ahead','keep','again','sight'])number(o[key],key,0,1e4)
  whole(o.most,'most',1,1000)
  if(o.top!==Infinity)number(o.top,'top')
  if(typeof o.load!=='function')throw RangeError('Pages need a function `load(i,j)` that gives what stands there')
  if(o.who!==null&&typeof o.who!=='function')throw RangeError('who must be a function that gives places, or null')
  return o
}
// Once in so many ticks it is looked who needs what.
const EVERY=6,HIGHEST=3e38
// What reaches farther out of its square than was said is told from here on, m.
const FAR=.25
// Ground that somebody waited for stays at least so long for him, s.
const STAYS=2
const keyOf=(i,j)=>i+' '+j
// All squares that are at most so many metres from a place: [[i,j],..]
export function squaresAround(x,z,around,size){
  const list=[]
  for(let i=Math.floor((x-around)/size);i<=Math.floor((x+around)/size);i++)for(let j=Math.floor((z-around)/size);j<=Math.floor((z+around)/size);j++){
    const dx=Math.max(i*size-x,x-(i+1)*size,0),dz=Math.max(j*size-z,z-(j+1)*size,0)
    if(dx*dx+dz*dz<=around*around)list.push([i,j])
  }
  return list
}

// say('page',i,j,refs): is told of every square that is there from now on, with
// the numbers of what stands there, or with null of one that is there no more.
// earlier: the pages this world had before these, if any.
export function createPages(sim,given={},say=()=>{},earlier=null){
  const o=checkPages(given),{core,ledger,rate}=sim,{x}=core,{size,over:reaches,load,wrong}=o,born=sim.tick
  // Which are there, each with the numbers of its things.
  const there=new Map()
  // Which are being loaded, and since when they may be asked for again. Which
  // have become others since they were. What has come and is not in the world
  // yet. Those that are needed, as far as was seen the last time.
  const asked=new Map(),stale=new Set(),come=[]
  // Who waits for ground: {all, left, yes, until}: all squares, those that have
  // not come yet, and the tick until which they stay for him then.
  let waits=[],places=[],needed=new Map(),life=ledger.life,newest=-1,hungry=true,over=false,isTold=false
  // What was done before which tick: when ticks are played again (follow.js) it
  // has to be done again, the beginning and the end of it too.
  const done=[],act=again=>{done.push({tick:sim.tick,again});again()}

  // Which are there already, in a world that was loaded. If it was cut in
  // another way, what stands in it has to go.
  function adopt(){
    const had=[...there.values()]
    there.clear();done.length=0;act(begin)
    for(let from=0,n;(n=x.px_squares(from));from+=n)for(let k=0,p=x.px_answer()>>2;k<n;k++,p+=2){const i=core.i32[p],j=core.i32[p+1];there.set(keyOf(i,j),{i,j,refs:[]})}
    for(const ref of sim.all()){const p=sim.thing(ref)?.page,at=p&&there.get(keyOf(p[0],p[1]));if(at)at.refs[p[2]]=ref;else if(p)sim.remove(ref,{quietly:true})}
    for(const {i,j} of had)if(!there.has(keyOf(i,j)))tell(i,j,null)
    for(const at of there.values()){at.refs=Array.from(at.refs,ref=>ref??0);tell(at.i,at.j,at.refs)}
    newest=-1;hungry=true
  }
  const begin=()=>x.px_paging(size,Math.min(o.top,HIGHEST),reaches)
  function finish(){
    // In an order that does not depend on when they came: after going back they
    // stand in another one here.
    for(const {i,j} of [...there.values()].sort((a,b)=>a.i-b.i||a.j-b.j))lay(i,j,null,false)
    x.px_paging(0,HIGHEST,0)
  }
  const isComing=key=>come.some(c=>keyOf(c.i,c.j)===key)
  function tell(i,j,refs){
    say('page',i,j,refs)
    if(refs)for(const w of waits)if(w.left.delete(keyOf(i,j))&&!w.left.size){w.until=sim.tick+STAYS*rate;w.yes()}
  }

  // things: what stands there, or null when it goes away. quietly: only for a
  // while. What sleeps on ground that becomes another wakes up.
  function lay(i,j,things,quietly=!things){
    const key=keyOf(i,j),was=there.get(key)
    if(was)for(const ref of was.refs)if(ref)sim.remove(ref,{quietly})
    if(!things){
      x.px_page(i,j,0);ledger.unset(there,key)
      return void(was&&tell(i,j,null))
    }
    // The number of each, 0 for what could not be made.
    const refs=[things].flat().map((thing,which)=>{
      if(!thing)return 0
      try{
        if((thing.type??'still')!=='still')throw RangeError(`What is in a page stands still: "${thing.type}" things are the game's own`)
        const at=vector(thing.at??[0,0,0],'at')
        const ref=sim.add({...thing,type:'still',page:[i,j,which],at:[at[0]+i*size,at[1],at[2]+j*size]})
        if(!isTold)measure(ref,i,j)
        return ref
      }catch(e){if(stopped(e))throw e;wrong(e,i,j);return 0}
    })
    x.px_page(i,j,1);ledger.set(there,key,{i,j,refs})
    tell(i,j,refs)
  }

  // Somebody may stand where a rock of the next square will be.
  function measure(ref,i,j){
    if(!x.px_bounds(ref))return
    const {f32}=core,p=x.px_answer()>>2,far=Math.max(i*size-f32[p],j*size-f32[p+2],f32[p+3]-(i+1)*size,f32[p+5]-(j+1)*size)
    if(far<=reaches+FAR)return
    isTold=true
    wrong(RangeError(`What stands there reaches ${far.toFixed(2)} m out of its square. Say so with \`over\`: now that is ${reaches}`),i,j)
  }

  function ask({i,j}){
    // What changes from now on is not in it.
    const key=keyOf(i,j),again=stale.delete(key),entry={until:Infinity}
    asked.set(key,entry)
    const mine=()=>!over&&asked.get(key)===entry
    const failed=e=>{
      if(!mine())return
      entry.until=sim.tick+Math.ceil(o.again*rate)
      if(again)stale.add(key)
      wrong(e instanceof Error?e:Error(String(e)),i,j)
      // The world may stand still.
      if(waits.some(w=>w.left.has(key))){setTimeout(()=>{if(asked.get(key)===entry){entry.until=-1;serve()}},o.again*1000)}
    }
    const got=things=>{if(!mine())return;asked.delete(key);come.push({i,j,things:things??[],again});hungry=true}
    let given
    try{given=load(i,j)}catch(e){return failed(e)}
    if(typeof given?.then==='function')given.then(things=>{got(things);serve()},failed);else got(given)
  }

  // Which squares are needed, and how soon: how far they are from whoever is
  // nearest.
  function look(){
    const all=new Map(),mine=o.who?.()??null,middles=(mine?[...places,...mine]:places).map(p=>p.length>2?[p[0],p[2]]:p)
    const far=(i,j,[px,pz])=>{const dx=Math.max(i*size-px,px-(i+1)*size,0),dz=Math.max(j*size-pz,pz-(j+1)*size,0);return Math.max(Math.sqrt(dx*dx+dz*dz)-reaches,0)}
    const n=x.px_wants(mine?o.things:o.near,o.things,o.keep,o.ahead),{i32,f32}=core
    for(let k=0,p=x.px_answer()>>2;k<Math.abs(n);k++,p+=4){
      const i=i32[p],j=i32[p+1]
      if(!mine||middles.some(m=>far(i,j,m)<=o.sight))all.set(keyOf(i,j),{i,j,far:f32[p+2],near:!!(i32[p+3]&4)})
    }
    for(const m of middles){
      const reach=o.near+o.keep+reaches
      for(let i=Math.floor((m[0]-reach)/size);i<=Math.floor((m[0]+reach)/size);i++)for(let j=Math.floor((m[1]-reach)/size);j<=Math.floor((m[1]+reach)/size);j++){
        const d=far(i,j,m),key=keyOf(i,j),was=all.get(key)
        if(d<=o.near+o.keep)all.set(key,{i,j,far:Math.min(d,was?.far??d),near:d<=o.near||!!was?.near})
      }
    }
    waits=waits.filter(w=>w.left.size||w.until>=sim.tick)
    for(const w of waits)for(const [i,j] of w.all)all.set(keyOf(i,j),{i,j,far:0,near:true})
    // Who waits longest comes first.
    const now=sim.tick
    for(const [key,w] of all)w.since=needed.get(key)?.since??now
    needed=all
    // More than anybody can tell: then none goes.
    if(n>=0)for(const [key,{i,j}] of [...there])if(!all.has(key))act(()=>lay(i,j,null))
    for(const [key,{until}] of asked)if(!all.has(key)&&until<Infinity)asked.delete(key)
    for(const key of stale)if(!there.has(key)&&!asked.has(key)&&!isComing(key))stale.delete(key)
    // What somebody is at already is asked for before all else. All of it at
    // once at the beginning. Later one after the other, if they come at once:
    // then the time it takes is spent here.
    const open=()=>[...asked.values()].filter(a=>a.until===Infinity).length,isNew=newest<0
    const lacks=([key,w])=>w.near&&(stale.has(key)||!there.has(key)&&!isComing(key))&&!(asked.get(key)?.until>now)
    const list=[...all].filter(lacks).map(([,w])=>w).sort((a,b)=>a.far-b.far||a.since-b.since||a.i-b.i||a.j-b.j)
    hungry=false
    for(const w of list){
      if(open()>=o.most)break
      if(come.length&&w.far>0&&!isNew){hungry=true;break}
      ask(w)
    }
  }
  // The nearest first, and one in a tick unless somebody is there already.
  function put(all){
    const far=c=>needed.get(keyOf(c.i,c.j))?.far??Infinity
    come.sort((a,b)=>far(a)-far(b)||a.i-b.i||a.j-b.j)
    for(let n=0;come.length&&(all||n===0||far(come[0])<=0);){
      const {i,j,things,again}=come.shift(),key=keyOf(i,j)
      // Nobody needs it any more, or it is there.
      if(!again&&(there.has(key)||!needed.has(key)))continue
      act(()=>lay(i,j,things));n++
    }
  }

  const isAnother=()=>{if(life!==ledger.life){life=ledger.life;if(!over)adopt()}}
  // Between two ticks, for those who wait for ground.
  function serve(){
    if(over||!waits.some(w=>w.left.size))return
    isAnother();look();put(newest<0)
  }

  const pages={
    settings:o,
    // Before every tick: sim.step() does it.
    before(){
      const {tick}=sim
      isAnother()
      if(tick<=newest){earlier?.before();for(const d of done.filter(d=>d.tick===tick))d.again();return}
      if(over)return
      if(tick>born+LONGEST)earlier=null
      const isNew=newest<0
      while(done.length&&done[0].tick<tick-LONGEST)done.shift()
      if(hungry||tick%EVERY===0)look()
      put(isNew)
      newest=tick
    },
    // The world is at another tick now, without having got there.
    skip(tick){newest=tick-1;done.length=0},
    // Places where somebody is who is no walker: [[x,z],..], or [x,y,z]. They
    // count until others are given.
    look(list){places=(typeof list[0]==='number'?[list]:list).map(p=>[...vector(p.length>2?p:[p[0],0,p[1]],'a place')])},
    has:(px,pz)=>there.has(keyOf(Math.floor(px/size),Math.floor(pz/size))),
    // Kept when the ground is there, and for so many metres around: before
    // somebody is put there. It comes too when no tick is made meanwhile, and
    // stays for a moment.
    ready(px,pz,around=0){
      const all=squaresAround(px,pz,number(around,'around',0,1e4),size),left=new Set(all.map(p=>keyOf(...p)).filter(key=>!there.has(key)))
      if(over)return Promise.resolve()
      return new Promise(yes=>{waits.push({all,left,yes,until:sim.tick+STAYS*rate});if(left.size)serve();else yes()})
    },
    // This square has become another one: it is loaded again, and takes the
    // place of the old one in one tick.
    renew(i,j){const key=keyOf(i,j);if(there.has(key)||asked.has(key)||isComing(key)){stale.add(key);hungry=true}},
    get there(){return [...there.values()].map(({i,j})=>[i,j])},
    // All of it goes away, and nothing waits for ground any more.
    dispose(){if(over)return;over=true;o.end?.();act(finish);newest=Math.max(newest,sim.tick);for(const w of waits.splice(0))w.yes()},
    get over(){return over},
    // The world ends with it.
    end(){if(!over)o.end?.();over=true}
  }
  adopt()
  return pages
}
