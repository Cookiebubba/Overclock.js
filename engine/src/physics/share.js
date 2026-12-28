// What the machine that runs the world tells the others about it, in few
// bytes, over a line on which things get lost and come in the wrong order.
//
//   const share=createShare(sim)              // on the server, once the level stands
//   share.add('anna')                         // she made the same level, or with
//                                             // {saved:true} she gets sim.save() now
//   sim.step();share.note()                   // after every tick
//   send(share.news('anna',{near:[x,y,z]}))   // as often as wanted: bytes for her alone
//   share.have('anna',message)                // what her follow.have said (follow.js)
//
// All players run the world too, so whatever goes the same way for them as on
// the server looks right even where nothing was told for a while. News say
// what they cannot know: what came, went and was changed; where things are,
// those that are near, fast or long not told first; and, a few at a time, that
// everything else is still where it was. News need not arrive: what was in
// lost ones is told again, or something newer.
//
//   near   where the player is
//   most   bytes, at most. What does not fit waits for the next news. (Only a
//          new thing with a large shape of its own may take more.) Who has just
//          joined is there sooner if his first news may be longer
//
// For a few things players push themselves, repeatUntilAck(ref) can say
// true to keep their last change eligible until the player has it.
//
// When the world of a player had to be made anew because its thread had ended
// (physics.js), he says so with what he has. He is then told everything once
// more, from what he had at the beginning.
//
// A game that makes many things of a few kinds gives both sides a list of
// these, by name: createShare(sim,{known:{crate:{name:'crate',shape:..,
// matter:'wood'}}}). Of a new thing with such a name only what is different
// is told. A model belongs there with its mesh: both sides cut it into the same
// pieces.
import {ROW} from './sim.js'
import {numbers} from './turns.js'
import {PLACE,asKept,jointOf,lessFrom,lessKnown,packed,runs,stateFrom,stateOf,thingOf,write,writer} from './wire.js'

// So many news back a state can be built upon.
export const RING=64
export const EVENT={add:0,remove:1,set:2,join:3,unjoin:4,tune:5,gravity:6,begin:7,wind:8,take:9}
// News that came so many after others that did not: those are lost. And of
// what is as it was, so many are told at once. AGAIN: s after which somebody may
// have everything told once more.
const LATE=4,STILL=48,TIES=16,MOST=2**40,AGAIN=.5

// What a world is before anything happens in it: two that have the same level
// have the same here. Ground in pages comes after that, as each one has other
// squares of it.
export function beginning(sim){
  if(sim.paged)throw RangeError('First createShare() or createFollow(), then sim.pages(): until then all have to have the same world')
  return [sim.core.x.px_build()>>>0,JSON.stringify(sim.settings),sim.own.length,sim.joints.length,sim.tick,sim.hash()]
}

export function createShare(sim,{known=null,repeatUntilAck=null}={}){
  known=asKept(sim,known)
  const {x}=sim.core,begin=beginning(sim),level={things:sim.own,joints:sim.joints},players=new Map(),walkers=new Map(),w=writer(2048)
  // By row: the thing there, and the last tick in which it changed. What came
  // after the level has a number in the order it came.
  let refs=new Uint32Array(1024),changed=new Uint32Array(1024),rows=1,births=0,gravity=null,wind=null
  const born=new Map(),tied=new Map()
  // What was changed at them since, for those who begin with how they were.
  const altered=new Map(),retuned=new Map(),alter=(map,ref,values)=>map.set(ref,{...map.get(ref),...values})
  // Packs of which parts went or came back since.
  const holed=new Set()
  function seen(ref,tick=sim.tick){
    const row=ref&ROW
    if(row>=refs.length){const a=new Uint32Array(row*2),b=new Uint32Array(row*2);a.set(refs);b.set(changed);refs=a;changed=b}
    rows=Math.max(rows,row+1);refs[row]=ref;changed[row]=tick
  }
  for(const ref of level.things)seen(ref,0)
  // What stands in pages every player has for himself (pages.js).
  const isGround=ref=>!!sim.thing(ref)?.page

  // What came, went and was changed, for every player until he has it.
  const event=e=>{for(const p of players.values())p.queue.push(e)}
  const parted=ref=>{tied.delete(ref);retuned.delete(ref)}
  const stop=sim.watch({
    came(ref){if(isGround(ref))return;seen(ref);born.set(ref,++births);event({do:'add',ref})},
    went(ref){if(isGround(ref))return;const row=ref&ROW;if(refs[row]===ref)refs[row]=changed[row]=0;walkers.delete(ref);born.delete(ref);altered.delete(ref);holed.delete(ref);event({do:'remove',ref})},
    took(ref,items,back){if(isGround(ref))return;holed.add(ref);event({do:'take',ref,values:[runs([...items].sort((a,b)=>a-b)),back?1:0]})},
    joined(ref){tied.set(ref,++births);event({do:'join',ref})},
    parted(ref){parted(ref);event({do:'unjoin',ref})},
    changed(ref,values){
      // A path that begins now does so in this tick, whenever he hears of it.
      if(values.path)values={...values,path:sim.thing(ref).path}
      const {asleep,...lasts}=values
      seen(ref);alter(altered,ref,lasts);event({do:'set',ref,values})
    },
    tuned(ref,values){alter(retuned,ref,values);event({do:'tune',ref,values})},
    // Things may be somewhere else now without having moved there.
    recovered({how}){if(how!=='same')for(const ref of sim.own)seen(ref)},
    gravity(g){gravity=g;event({do:'gravity',values:g})},
    wind(w){wind=w;event({do:'wind',values:w})}
  })
  const plain=(k,v)=>ArrayBuffer.isView(v)?numbers(v):v,line=(e,...what)=>JSON.stringify([EVENT[e.do],e.ref??0,...what],plain)
  // As it is now: whoever hears of it later gets it where it is by then. What
  // has gone since is told as that, by an event of its own.
  function told(e){
    if(e.do==='add'){if(!sim.has(e.ref))return {text:''};const t=thingOf(sim,e.ref);if(t.without)t.without=runs(t.without);return {text:line(e,lessKnown(lessFrom(sim,t),known)),state:stateFrom(t)}}
    // For who has it as it once was: exactly these are gone.
    if(e.do==='take'&&!e.values)return {text:sim.has(e.ref)?line(e,[runs(sim.thing(e.ref).without??[]),2]):''}
    if(e.do==='join'){const j=jointOf(sim,e.ref);return {text:j?line(e,j):''}}
    return {text:'values' in e?line(e,e.values):line(e)}
  }
  // A player at the beginning: what he has to hear of. from: what was there,
  // and when, in the world he has: the level, or what was saved for him.
  function begins(from,life=0){
    const queue=[],there=new Set(sim.own),holds=new Set(sim.joints),{things,joints,tick,births}=from
    if(!from.saved)queue.push({do:'begin',values:begin})
    // What is gone goes first: things take their joints along.
    for(const ref of joints)if(!holds.has(ref))queue.push({do:'unjoin',ref})
    for(const ref of things)if(!there.has(ref))queue.push({do:'remove',ref})
    for(const [ref,at] of born)if(at>births)queue.push({do:'add',ref})
    for(const [ref,values] of altered)if(!(born.get(ref)>births))queue.push({do:'set',ref,values})
    for(const ref of holed)if(!(born.get(ref)>births))queue.push({do:'take',ref})
    for(const [ref,at] of tied)if(at>births&&holds.has(ref))queue.push({do:'join',ref})
    for(const [ref,values] of retuned)if(!(tied.get(ref)>births)&&holds.has(ref))queue.push({do:'tune',ref,values})
    if(gravity)queue.push({do:'gravity',values:gravity})
    if(wind)queue.push({do:'wind',values:wind})
    return {from,life,begun:sim.tick,number:0,sent:[],queue,first:1,rows:[],since:tick,births,at:0,tie:0,late:null,whole:false}
  }

  const nobody=player=>{throw RangeError(`There is no player ${player}: ${[...players.keys()].join(', ')}`)}
  // What a player knows of the thing in a row: how it was in which tick, from
  // which news, and which tick he was last told, whether that came or not.
  const has=(p,row,ref)=>{const k=p.rows[row];return k?.ref===ref?k:null}
  const entry=(p,row,ref)=>has(p,row,ref)??(p.rows[row]={ref,tick:0,told:0,number:0,state:null})
  function got(p,s){
    s.done=true
    if(s.last>=p.first){p.queue.splice(0,s.last-p.first+1);p.first=s.last+1}
    for(const {row,ref,state} of s.rows){
      if(refs[row]!==ref)continue
      const k=entry(p,row,ref)
      if(s.tick>=k.tick){k.tick=s.tick;k.told=Math.max(k.told,s.tick);k.state=state;k.number=s.number}
    }
  }
  // It is told again as if it had not been.
  function lost(p,s){
    if(s.lost)return
    s.lost=true
    for(const {row,ref} of s.rows){const k=has(p,row,ref);if(k?.told===s.tick)k.told=k.tick}
  }

  return {
    // A player joins. He has the level as it stood when the share was made,
    // or with `saved` the world as it is at this moment.
    add(player,{saved=false}={}){
      if(players.has(player))throw RangeError(`Player ${player} is here already`)
      if(!saved)return void players.set(player,begins({...level,tick:0,births:0}))
      const p=begins({saved,things:sim.own,joints:sim.joints,tick:sim.tick,births})
      // As it is now it is all in there.
      p.queue=[];players.set(player,p)
    },
    remove(player){players.delete(player)},
    get players(){return [...players.keys()]},

    // After every tick: which things are not where they were.
    note(){
      const {tick}=sim
      sim.moves.each(ref=>seen(ref,tick))
      if(sim.endings)for(const {why,joint,force,twist} of sim.ended){parted(joint);if(why==='broke')event({do:'unjoin',ref:joint,values:[Math.round(force),Math.round(twist)]})}
      const n=x.px_walking(0),o=x.px_answer()>>2
      for(const ref of Array.from({length:n},(_,i)=>sim.core.u32[o+i*24+23])){
        const {at,speed,want,does}=stateOf(sim,ref),how=[...at,...speed,...want,does].join()
        if(walkers.get(ref)!==how){walkers.set(ref,how);seen(ref,tick)}
      }
    },

    // The next news for one player.
    news(player,{near=[0,0,0],most=600}={}){
      const p=players.get(player)??nobody(player),{tick,dt}=sim,number=++p.number,sent={number,tick,last:p.first-1,rows:[],done:false,lost:false},room=most*8
      const origin=near.map(v=>Math.round(v)),middle=origin.map(v=>v*PLACE)
      w.clear();w.bits(number&0xffff,16);w.bits(p.life&3,2);w.number(tick);w.bits(p.late===null?0:1,1);if(p.late!==null)w.whole(p.late);for(const v of origin)w.whole(v)
      p.late=null
      // Things he has never heard of, as far as is known.
      const open=new Set()

      // What came, went and was changed: in its order, and never in part.
      const lines=[],here=new Set(),later=new Set()
      let bits=w.length+16
      for(const e of p.queue){
        if(!later.size){
          const {text,state}=told(e),size=text.length*8+16
          if(!lines.length||bits+size<=room){
            lines.push(text);bits+=size;sent.last++
            if(e.do==='add'&&text){sent.rows.push({row:e.ref&ROW,ref:e.ref,state});here.add(e.ref)}
            continue
          }
        }
        later.add(e.ref)
      }
      w.number(p.first);w.number(lines.length);for(const text of lines)w.text(text)

      // Where things are. What he has not heard of can wait, and so can what
      // he was told and may have by now.
      const wait=[],take=[]
      for(let row=1;row<rows;row++){
        const ref=refs[row],when=changed[row]
        if(!ref||!when)continue
        const k=has(p,row,ref)
        if(!k&&when<=p.since||here.has(ref)||later.has(ref)||sim.thing(ref)?.path)continue
        if(!k?.state)open.add(ref)
        if(k&&(when<=k.tick||when<=k.told&&!repeatUntilAck?.(ref)))continue
        const state=stateOf(sim,ref),d=state.at.map((v,i)=>(v-middle[i])/PLACE),far=d[0]*d[0]+d[1]*d[1]+d[2]*d[2],[a,b,c]=state.speed,fast=Math.sqrt(a*a+b*b+c*c)/64
        const waited=Math.min(600,tick-Math.max(p.since,k?.told??0,k?.tick??0)+1)
        wait.push({row,ref,state,fresh:p.whole||k?.told?0:1,urgent:waited*(1+fast)*(state.walks?6:state.asleep?2:1)/(1+far/100)})
      }
      // Who has just joined sees nothing before he was told everything once.
      wait.sort((a,b)=>b.fresh-a.fresh||b.urgent-a.urgent||a.row-b.row)
      // What is still as it was gets a little room in any case.
      bits=w.length+24+Math.min(room>>3,320)
      for(const t of wait){
        const k=has(p,t.row,t.ref),base=k?.state&&k.state.walks===t.state.walks&&number-k.number<=RING-LATE?k:null
        t.from=base?number-base.number:0;t.pack=packed(t.state,base?.state,base?(tick-base.tick)*dt:0,middle)
        const size=t.pack.bits+9+(base?6:0)
        if(bits+size>room&&(take.length||lines.length))break
        take.push(t);bits+=size
      }
      take.sort((a,b)=>a.row-b.row)
      w.number(take.length)
      let row=0
      for(const {row:r,ref,pack,from} of take){
        w.number(r-row);row=r
        w.bits(from?1:0,1);if(from)w.bits(from,6)
        write(w,pack)
        sent.rows.push({row:r,ref,state:pack.state});entry(p,r,ref).told=tick;open.delete(ref)
      }
      // Whether with this he has everything that is not as it was at first.
      const whole=!later.size&&!open.size
      w.bits(whole?1:0,1);p.whole||=whole

      // What is still as he knows it, some at a time, all in turn: things that
      // rest, and joints that hold.
      const round=(from,end,most,good)=>{
        const out=[]
        let r=from
        for(let i=1;i<end&&out.length<most;i++){if(++r>=end){if(out.length){r=0;break}r=1}if(good(r))out.push(r)}
        w.number(out.length);let row=0;for(const r of out){w.number(r-row);row=r}
        return r
      }
      const left=n=>Math.max(1,Math.min(n,Math.floor((room-w.length-8)/6)))
      p.at=round(p.at,rows,left(STILL),r=>{
        const ref=refs[r];if(!ref||here.has(ref)||later.has(ref)||sim.thing(ref)?.path)return false
        const k=has(p,r,ref)
        if(k?.state?changed[r]>k.tick:changed[r]>p.since||(born.get(ref)??0)>p.births)return false
        const o=x.px_state(ref)>>2;return sim.core.i32[o+20]!==0&&!sim.core.u32[o+21]
      })
      p.tie=round(p.tie,x.px_jointrows(),left(TIES),r=>{const ref=x.px_jointrow(r)>>>0;return !!ref&&!later.has(ref)&&!!sim.link(ref)})
      p.sent.push(sent);if(p.sent.length>RING)lost(p,p.sent.shift())
      return w.done()
    },

    // What a player has: his newest news, and which of the 32 before it. His
    // clock when he said so, in sixteenths of a tick, comes with it: he is told
    // what tick it was here then, by the message that took longest, so that he
    // knows how far ahead he has to run (player.js). And how often his world
    // had to be made anew: then he has nothing any more but the beginning.
    //
    // It comes from outside, so it may be anything.
    have(player,said){
      let p=players.get(player)??nobody(player)
      const [newest,before,clock,life=p.life]=Array.isArray(said)?said.map(v=>Number.isSafeInteger(v)?v:0):[0,0]
      if(life>p.life&&(sim.tick-p.begun)*sim.dt>=AGAIN)players.set(player,p=begins(p.from,life))
      if(clock!==undefined)p.late=Math.max(p.late??-Infinity,Math.max(-MOST,Math.min(MOST,sim.tick*16-clock)))
      if(life!==p.life)return
      for(const s of p.sent){
        const back=newest-s.number
        if(back===0||back>0&&back<=32&&before>>>back-1&1)got(p,s)
        else if(back>=LATE)lost(p,s)
      }
      p.sent=p.sent.filter(s=>!s.done)
    },
    dispose(){stop();players.clear()}
  }
}
