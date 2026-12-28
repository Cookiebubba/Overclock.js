// The thread's side of a world that follows the one of a server
// (physics.follow in the page, follow.js). Beside that it sees to what a page
// needs: what it said is done again when ticks are played again, it hears of
// hits, touches, jumps and landings that only turned out then, and it is told
// how far things were put right, so that the picture can glide there.
import {createFollow} from './follow.js'

// Hits of the same two, and jumps and landings of the same person, are the
// same ones when they are not more than so many ticks apart.
const HIT=3,STEP=10,JUMPED=8,LANDED=16

export function following(sim,host,{ticks=60,close=.02,known=null,budget=16,life=0}={}){
  const {x}=sim.core,long=(ticks||60)*2
  const follow=createFollow(sim,{ticks,close,known,budget,life,act,after,again,wrong:host.wrong})
  // What the page said, with the tick it was done before, and what has not
  // been done yet.
  const log=[],fresh=[]
  // What came and went in the last ticks, and what was told of them.
  const changes=[],told=new Map(),touches=[]
  let repeats=false,silent=false,since=0,to=0,part=null,played=0
  // What the next part brings in addition: whole records, and flags of walkers.
  let late=null
  const later=()=>late??={hits:[],touches:[],steps:new Map(),not:new Set()}

  const obey=o=>{log.push([sim.tick,o]);host.obey(o)}
  function act(tick){
    if(repeats){for(const [t,o] of log)if(t===tick)host.obey(o)}
    else{for(const o of fresh.splice(0))obey(o);host.steer(to,obey)}
    host.rule('before',tick,repeats)
  }
  function after(tick){
    look(tick)
    if(repeats)played++
    else if(!silent){part=host.note(late);late=null}
    host.rule('after',tick,repeats)
  }

  // Whether something is told for the first time. What was told and did not
  // happen when its tick was played again, or shortly before what was put
  // right, is still open: if it happens a little later, in a tick that has not
  // been played yet, it is that one.
  function isNew(key,tick,by,again=true){
    const all=told.get(key),near=e=>Math.abs(e.tick-tick)<=by,same=all?.find(e=>e.open&&near(e))??(again?all?.find(near):null)
    if(same){same.open=false;return false}
    if(all)all.push({tick,by,open:false});else told.set(key,[{tick,by,open:false}])
    return true
  }
  // What a tick told. Of one that is played again only what is new is kept, of
  // one that is played for the first time all but what was told before.
  function look(tick){
    const {u8,u32}=sim.core,{first}=follow
    if(sim.endings)for(const {joint,why,force,twist} of sim.ended){
      host.change('joints',joint);changes.push([tick,'joints',joint])
      if(repeats&&why==='broke')host.broken.set(joint,[force,twist])
    }
    if(host.listens.hits)for(let i=0,n=x.px_hits(),o=x.px_hitlist();i<n;i++,o+=64){
      const p=o>>2,a=first(u32[p+11]),b=first(u32[p+12])
      const isFirst=isNew(a<b?`${a}-${b}`:`${b}-${a}`,tick,HIT,repeats)
      if(isFirst&&repeats)later().hits.push(u8.slice(o,o+64));else if(!isFirst&&!repeats)later().not.add(i)
    }
    if(host.listens.touches)for(let i=0,n=x.px_touches(),o=x.px_touchlist();i<n;i++,o+=16){
      const p=o>>2
      touches.push({tick,key:`${first(u32[p])}-${first(u32[p+1])}-${u32[p+2]}`,begins:!!(u32[p+3]&1),bytes:u8.slice(o,o+16)})
    }
    for(let i=0,n=x.px_walking(0),p=x.px_answer()>>2;i<n;i++,p+=24){
      const is=u32[p+21]&(JUMPED|LANDED),ref=u32[p+23]
      if(is)step(ref,is,tick,sim.core.f32[p+16])
    }
  }
  function step(ref,is,tick,speed=0){
    let owed=0
    if(is&JUMPED&&isNew(`jump ${follow.first(ref)}`,tick,STEP,repeats))owed|=JUMPED
    if(is&LANDED&&isNew(`land ${follow.first(ref)}`,tick,STEP,repeats))owed|=LANDED
    const not=repeats?0:is&~owed
    if(!repeats)owed=0
    if(owed||not){const s=later().steps,old=s.get(ref);s.set(ref,{is:owed|(old?.is??0),speed:owed?Math.max(speed,old?.speed??0):old?.speed??0,not})}
  }

  function again(play,from){
    // All that came or went since then has not now.
    for(const [tick,kind,ref] of changes)if(tick>=from)host.change(kind,ref)
    const at=touches.findIndex(t=>t.tick>from),were=at<0?[]:touches.splice(at)
    for(const all of told.values())for(const e of all)e.open=e.tick>from-e.by
    repeats=true
    try{play()}finally{repeats=false}
    // Who touches whom at the end of it, and who did so for the page.
    const now=touches.filter(t=>t.tick>from),keys=new Set([...were,...now].map(t=>t.key))
    for(const key of keys){
      const a=were.filter(t=>t.key===key),b=now.filter(t=>t.key===key),began=a.length?!a[0].begins:!b[0].begins
      const heard=a.length?a[a.length-1].begins:began,is=b.length?b[b.length-1].begins:began
      if(heard===is)continue
      const {bytes}=b[b.length-1]??a[a.length-1],u=new Uint32Array(bytes.slice().buffer)
      u[0]=follow.now(u[0]);u[1]=follow.now(u[1]);u[3]=u[3]&~1|(is?1:0)
      later().touches.push(new Uint8Array(u.buffer))
    }
  }

  function passOn(){
    host.rename(follow.renamed,follow.retied)
    for(const pair of follow.paired)host.paired.push(pair)
    for(const [ref,...by] of follow.broken)host.broken.set(ref,by)
  }
  // One tick, and what it told: a part as host.note makes them.
  function tick(until){
    to=until;part=null;since=sim.tick
    follow.step();passOn()
    for(const [ref,at] of follow.jumps)if(isNew(`jump ${follow.first(ref)}`,at,STEP)){const s=later().steps;s.set(ref,{speed:0,...s.get(ref),is:(s.get(ref)?.is??0)|JUMPED})}
    if(part)host.righted(part,follow.shifts)
    const old=sim.tick-long
    while(log.length&&log[0][0]<old)log.shift()
    while(changes.length&&changes[0][0]<old)changes.shift()
    while(touches.length&&touches[0].tick<old)touches.shift()
    if(sim.tick%64===0)for(const [key,all] of told){while(all.length&&all[0].tick<old)all.shift();if(!all.length)told.delete(key)}
    return part
  }
  passOn()

  return {
    follow,tick,
    // Whether ticks are being played again, and after which one that happened.
    get repeats(){return repeats},get since(){return since},
    // What the page says is done in its turn: with the next tick, after what
    // is known of the server has been put right. Or now, if there is none.
    order(o){fresh.push(o)},
    now(){for(const o of fresh.splice(0))obey(o)},
    change(kind,ref){changes.push([sim.tick,kind,ref])},
    // At another tick at once: at `from` as it was last said to be, and from
    // there on to `until` without a word of what happens in between.
    leap(from,until){
      follow.start(from);passOn();late=null;silent=true
      try{while(sim.tick<until)tick(until)}finally{silent=false;late=null}
    },
    // For the page: what to tell the server, and how it goes.
    news(){const again=played;played=0;return {have:follow.have,late:follow.late(),again,whole:follow.whole}},
    dispose:follow.dispose
  }
}
