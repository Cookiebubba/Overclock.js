// A player's own world, which follows the one of the server (share.js).
//
//   const follow=createFollow(sim,{act})   // once the level is made, or after sim.load(saved)
//   follow.receive(bytes)                  // news, as they come, in any order
//   follow.step()                          // in place of sim.step()
//   send(follow.have)                      // two numbers, now and then: what has come
//
// A page does not use this itself but physics.follow() (physics.js), which
// also sees to the clock. This here is for whoever steps his world himself.
//
// The player's world counts the server's ticks. Where in them it runs is up to
// the game, which steps it a little more or less often:
//
//   behind   so far that news come before their tick. All is then as it was on
//            the server a moment ago, and nothing has to be guessed. One's own
//            walker can be played ahead of that by himself (sim.walkAlone).
//   ahead    where the server will be when what is done now gets there. What
//            the player does himself is seen at once. When news say that
//            something went another way, the world goes back to that moment,
//            is put right, and plays the ticks since then again.
//   ahead, with ticks:0   the same without going back: things are led to where
//            they should be. For worlds too large to play twice. What is thrown
//            about is far less exact then, and joints that can break may.
//
//   act      act(tick): does what the player himself did before that tick. It
//            is called for every tick, and again for those played again
//   after    after(tick): called after every tick, and again for those too
//   ticks    so many ticks it can go back
//   close    m: what is no farther off than this is left as it is
//   known    descriptions both sides have, by name: see share.js
//   again    again(play,from): called with the function that plays the ticks
//            since `from` again, for those who have to know
//   budget   ms that going back once may take. Where it would take longer, it
//            is done this time as with ticks:0
//   wrong    wrong(message): is told if this world did not begin as the
//            server's did. If it has other things, step() throws an error
//   life     how often the world of this player was made anew since he joined.
//            Told with what he has, as the fourth number after his clock
//            (share.have), it makes the server tell him everything once more
//
// Things have the server's numbers in news and one's own elsewhere: of(theirs)
// and theirs(mine) translate. What the player adds in `act` he adds with
// add(thing,id), so that it is known for the same when its tick is played
// again; without an id its `key` is taken. If the server then tells of a thing
// with that `key`, it is that one, and if it does not, it goes away again:
//
//   act:tick=>{if(tick===fired)follow.add({...ball,key:'anna-17'})}   // here
//   sim.add({...ball,key:'anna-17'})                                  // on the server
import {createHistory} from './history.js'
import {EVENT,RING,beginning} from './share.js'
import {ROW,WALKER} from './sim.js'
import {turnTurn,turnVector,unit} from './turns.js'
import {PLACE,SPEED,SPIN,asKept,does,jointOf,read,reader,stateFrom,stateOf,unrun,withFrom,withKnown} from './wire.js'

// m within which what rests must be where it is said to rest, and by how much
// speed (m/s) and spin (rad/s) may be off. And for how many ticks more the
// server may keep silent about what a player has added with a key.
const REST=.003,FAST=.3,TURNS=3,PATIENCE=120
const WHAT=Object.keys(EVENT),SIZE=14,back=q=>[-q[0],-q[1],-q[2],q[3]]
// Whether a thing is one round form: how thick, and whether it is a ball.
const rounds=new WeakMap(),ROUND={ball:true,cylinder:false,cone:false,capsule:false}
function roundness(thing){
  if(!thing)return null
  let is=rounds.get(thing)
  if(is===undefined){const {type,radius}=thing.shape??{};rounds.set(thing,is=type in ROUND&&radius>0?{radius,ball:ROUND[type]}:null)}
  return is
}
// So much of a turn.
const part=([x,y,z,w],k)=>{const s=w<0?-k:k;return unit([x*s,y*s,z*s,1-k+w*s])}

export function createFollow(sim,{act=null,after=null,ticks=60,close=.02,known=null,again=play=>play(),budget=16,life=0,wrong=message=>console.error(message)}={}){
  known=asKept(sim,known)
  const {x}=sim.core,past=ticks?createHistory(sim,{ticks:Math.min(600,Math.ceil(ticks*1.5))}):null,long=ticks||60
  // Theirs to mine, of things and of joints, and back. Things and joints are
  // numbered each by themselves.
  const mine=new Map(),theirs=new Map(),ties=new Map(),tiesBack=new Map()
  // One's own by what he calls them: {my, tick}. And how the server calls them.
  const own=new Map(),owned=new Map(),keys=new Map(),unsaid=[]
  // Parts of packs that went or came back here before the server said so.
  const guessed=new Map()
  let isSaid=false
  // When what ended here did so, what came here and when, and what the server
  // has taken away: to be forgotten in a while.
  const ended=new Map(),untied=new Map(),born=[],tied=[],dead=[]
  // By the server's row: which thing that is, and since which event. How each
  // was last said to be, and what each joint is made of: from the beginning
  // they are as they are here now.
  const rows=[],tieRows=[],truth=new Map(),made=new Map()
  // News that have come: by number, and in the order of their ticks those that
  // are still to be used and those that were.
  const got=new Map(),due=[],done=[]
  // What the last step brought beside the ticks: by number, how far a thing
  // was from where it is now before it was put right; [old, new] of things and
  // of joints that have another number since ticks were played again; [mine,
  // theirs] of things that became the server's; [mine, tick] of walkers that
  // jumped; [mine, force, twist] of joints that broke on the server.
  const shifts=new Map(),renamed=[],retied=[],paired=[],jumps=[],broken=[]
  let newest=0,lastEvent=0,heard=0,late=null,gravity=sim.settings.gravity
  // ms: what a tick takes here, about, and what going back does beside those.
  let cost=0,way=0,strange=false,whole=false
  const began=beginning(sim)

  // What number a thing or a joint has now that once had this one, and which
  // it had first.
  const names=changes=>{
    const next=new Map(),first=new Map(),list=[]
    return {
      now(ref){for(let n;(n=next.get(ref));)ref=n;return ref},
      first:ref=>first.get(ref)??ref,
      set(old,ref){next.set(old,ref);first.set(ref,first.get(old)??old);list.push([sim.tick,old,ref]);changes.push([old,ref])},
      forget(tick){while(list.length&&list[0][0]<tick){const [,old,ref]=list.shift();next.delete(old);first.delete(ref)}}
    }
  }
  const things=names(renamed),joints=names(retied)

  // Where things were in the last ticks: for each tick what was awake, and for
  // all else where it came to rest.
  const ring=Array.from({length:long+2},()=>({tick:-1,count:0,data:new Float64Array(0),places:null})),rest=new Map()
  // While ticks are played again: how everything was that is moved by it.
  let before=null
  const fresh=new Set()
  function pose(ref,out,o){
    const {f32,f64,u32}=sim.core,mind=x.px_mind(ref),at=mind||x.px_state(ref),p=at>>2,d=at>>3
    out[o]=ref;out[o+1]=f64[d];out[o+2]=f64[d+1];out[o+3]=f64[d+2]
    // A walker: what he does, his speed over the ground, and what he wants.
    if(mind){out[o+4]=does(u32[p+18],u32[p+19]);out[o+5]=out[o+6]=0;out[o+7]=1;for(let i=0;i<3;i++){out[o+8+i]=f32[p+6+i];out[o+11+i]=f32[p+15+i]}}
    else{for(let i=0;i<4;i++)out[o+4+i]=f32[p+6+i];for(let i=0;i<6;i++)out[o+8+i]=f32[p+10+i]}
    return out
  }
  const now=ref=>pose(ref,new Float64Array(SIZE),0),rests=ref=>rest.set(ref,{tick:sim.tick,pose:now(ref)}),awake=ref=>sim.core.u32[(x.px_state(ref)>>2)+21]!==0
  function keep(){
    const {tick}=sim,entry=ring[tick%ring.length],n=x.px_walking(0),o=x.px_answer()>>2,walkers=Array.from({length:n},(_,i)=>sim.core.u32[o+i*24+23]),need=(sim.moves.count+n)*SIZE
    if(entry.data.length<need)entry.data=new Float64Array(Math.ceil(need*1.5))
    entry.tick=tick;entry.count=0;entry.places=null
    for(const ref of walkers)pose(ref,entry.data,SIZE*entry.count++)
    sim.moves.each((ref,a,b,c,d,e,f,g,how)=>{
      // It moves this time, and did not the first time.
      if(before&&!before.has(ref)&&!fresh.has(ref)&&rest.has(ref))before.set(ref,rest.get(ref).pose)
      pose(ref,entry.data,SIZE*entry.count++);if(how&1)rests(ref)
    })
    for(const ref of sim.lost)ended.set(ref,tick)
    if(sim.endings)for(const {joint} of sim.ended)untied.set(joint,tick)
  }
  // What is written down of a thing for that tick, null if it was at rest
  // then, undefined if nobody knows.
  function written(ref,tick){
    const entry=ring[tick%ring.length]
    if(entry.tick!==tick)return undefined
    if(!entry.places){entry.places=new Map();for(let i=0;i<entry.count;i++)entry.places.set(entry.data[i*SIZE],i*SIZE)}
    const o=entry.places.get(ref)
    return o===undefined?null:entry.data.subarray(o,o+SIZE)
  }
  // How a thing of mine was after that tick, or null.
  function then(ref,tick){
    if(tick===sim.tick)return now(ref)
    const w=written(ref,tick)
    if(w!==null)return w??null
    const r=rest.get(ref)
    if(r?.tick<=tick)return r.pose
    // It was put to rest later than that, or by another that it touches, and
    // nobody wrote it down. If it has not moved since it was here already.
    if(awake(ref))return null
    for(let t=tick+1;t<=sim.tick;t++)if(written(ref,t))return null
    const pose=now(ref)
    rest.set(ref,{tick,pose})
    return pose
  }

  function is(ref,my){
    const old=mine.get(ref)
    if(old===my)return
    if(old){things.set(old,my);theirs.delete(old)}
    mine.set(ref,my);theirs.set(my,ref);paired.push([my,ref])
  }
  // One's own, with the number it has this time.
  function call(map,names,id,my){
    const old=map.get(id)?.my
    if(old&&old!==my)names.set(old,my)
    map.set(id,{my,tick:sim.tick})
    return my
  }
  for(const ref of sim.own){
    is(ref,ref);rows[ref&ROW]={ref,since:0}
    if(sim.get(ref).type!=='still'){truth.set(ref,{tick:sim.tick,state:stateOf(sim,ref)});rests(ref)}
  }
  function tie(ref,my){
    const old=ties.get(ref)
    if(old&&old!==my){joints.set(old,my);tiesBack.delete(old)}
    ties.set(ref,my);tiesBack.set(my,ref)
  }
  for(const ref of sim.joints){tie(ref,ref);tieRows[ref&ROW]={ref,since:0};made.set(ref,jointOf(sim,ref))}
  const stop=sim.watch({came(ref){born.push([sim.tick,ref]);if(before)fresh.add(ref)},joined:ref=>tied.push([sim.tick,ref]),
    took(ref,items,back){if(!isSaid&&!sim.thing(ref).page)for(const item of items)guessed.set(ref+' '+item,{tick:sim.tick,ref,item,back})}})
  past?.note()

  // Takes news in. false: they were here already, are too old, are built on
  // others that are not here, or are for a world this player had before. Then
  // they do not count as come.
  function receive(bytes){
    const r=reader(bytes),n=newest+(r.bits(16)-newest<<16>>16)
    if(r.bits(2)!==(life&3)||n<=0||n<=newest-RING||got.has(n))return false
    const tick=r.number(),told=r.bits(1)?r.whole():null,near=[r.whole()*PLACE,r.whole()*PLACE,r.whole()*PLACE],first=r.number(),count=r.number(),last=first+count-1
    if(first>lastEvent+1)return false
    const lines=[],states=new Map(),list=use=>{let row=0;for(let i=r.number();i>0;i--)use(row+=r.number())},resting=[],holding=[]
    for(let i=0;i<count;i++)lines.push(r.text())
    let good=true
    list(row=>{
      const from=r.bits(1)?got.get(n-r.bits(6)):null,base=from?.states.get(row)??null
      if(from===undefined||from&&!base)good=false
      states.set(row,read(r,base,base?(tick-from.tick)*sim.dt:0,near))
    })
    if(!good)return false
    const all=r.bits(1)
    list(row=>resting.push(row));list(row=>holding.push(row))

    // All of it is good: from here on it counts.
    const events=[],said=[],holds=[],added=new Set()
    lines.forEach((line,i)=>{
      if(!line)return
      const what=JSON.parse(line),[kind,ref]=what,number=first+i
      if(kind===EVENT.add){
        what[2]=withKnown(what[2],known)
        if(what[2].without)what[2]={...what[2],without:unrun(what[2].without)}
        const state=stateFrom(what[2])
        if(!states.has(ref&ROW)){states.set(ref&ROW,state);added.add(ref&ROW)}
        if(number>lastEvent){rows[ref&ROW]={ref,since:number};truth.set(ref,{tick,state})}
      }
      if(number<=lastEvent)return
      if(kind===EVENT.remove){if(rows[ref&ROW]?.ref===ref)rows[ref&ROW]=undefined;truth.delete(ref)}
      if(kind===EVENT.join){tieRows[ref&ROW]={ref,since:number};made.set(ref,what[2])}
      if(kind===EVENT.unjoin){if(tieRows[ref&ROW]?.ref===ref)tieRows[ref&ROW]=undefined}
      if(kind===EVENT.tune&&made.has(ref))made.set(ref,{...made.get(ref),...what[2]})
      events.push(what)
    })
    lastEvent=Math.max(lastEvent,last)
    // Older news than some that came: their rows may be another thing's by now.
    const there=(list,row)=>{const t=list[row];return t&&t.since<=last?t.ref:0}
    for(const [row,state] of states){
      const ref=there(rows,row);if(!ref)continue
      said.push([ref,state,added.has(row)])
      if(!(truth.get(ref)?.tick>tick))truth.set(ref,{tick,state})
    }
    for(const row of resting){const ref=there(rows,row),t=ref&&truth.get(ref);if(t&&t.tick<=tick&&!states.has(row))said.push([ref,t.state])}
    for(const row of holding){const ref=there(tieRows,row);if(ref)holds.push(ref)}
    got.set(n,{tick,states});newest=Math.max(newest,n)
    if(told!==null)late=Math.max(late??-Infinity,told)
    if(all)whole=true
    heard=Math.max(heard,tick)
    for(const k of got.keys())if(k<=newest-RING)got.delete(k)
    let at=due.length;while(at&&(due[at-1].tick>tick||due[at-1].tick===tick&&due[at-1].number>n))at--
    due.splice(at,0,{number:n,tick,events,said,holds})
    return true
  }

  // How far something that flies has come in so many seconds: up to the first
  // thing in its way, so that it is not under the floor or behind the wall
  // when news of it come late. The next ones say it better.
  function flown({shape,weight:pull=1,at,speed=[0,0,0]},seconds,skip=0){
    const {size,radius}=shape??{},half=radius??(size===undefined?.05:Math.min(...[size].flat())/2)
    at=[...at];speed=[...speed]
    for(let left=seconds;left>1e-6;){
      const t=Math.min(left,.1),way=speed.map((v,i)=>v*t+gravity[i]*pull*t*t/2),far=Math.sqrt(way[0]*way[0]+way[1]*way[1]+way[2]*way[2])
      const hit=far>1e-6&&sim.ray(at,way.map(v=>v*(1+half/far)),{skip})
      if(hit){
        const k=Math.max(0,hit.far-half)/far,into=Math.min(0,speed[0]*hit.normal[0]+speed[1]*hit.normal[1]+speed[2]*hit.normal[2])
        return {at:at.map((v,i)=>v+way[i]*k),speed:speed.map((v,i)=>v-into*hit.normal[i])}
      }
      at=at.map((v,i)=>v+way[i]);speed=speed.map((v,i)=>v+gravity[i]*pull*t);left-=t
    }
    return {at,speed}
  }

  // What came, went and was changed.
  const DO={
    add(ref,thing,tick){
      if(sim.has(mine.get(ref)??0))return
      // One's own, done before the server could say so.
      const mineAlready=own.get(keys.get(thing.key))?.my
      if(sim.has(mineAlready??0))return is(ref,mineAlready)
      thing=withFrom(sim,thing,mine.get(thing.from?.thing)??0)
      if(!thing.shape&&thing.type!=='walker')return wrong(`A thing was part ${thing.from?.item} of another one that is not here`)
      // What flies has come further since.
      const t=(sim.tick-tick)*sim.dt
      if(t>0&&(thing.type??'loose')==='loose'&&!thing.asleep)thing={...thing,...flown(thing,t)}
      const my=sim.add(thing);is(ref,my)
      if(sim.get(my).type!=='still')rests(my)
    },
    remove(ref){const my=mine.get(ref);if(my&&sim.has(my))sim.remove(my);dead.push([sim.tick,mine,ref])},
    set(ref,values){
      const my=mine.get(ref);if(!sim.has(my??0))return
      if(sim.get(my).type!=='walker')return sim.set(my,values)
      const part=can=>Object.fromEntries(Object.entries(values).filter(([k])=>k in WALKER===can)),gait=part(true),other=part(false)
      if(Object.keys(gait).length)sim.gait(my,gait)
      if(Object.keys(other).length)sim.set(my,other)
    },
    // Parts of a pack: how is 0 when they went, 1 when they came back, and 2
    // says that exactly these are gone.
    take(ref,[items,how]){
      const my=mine.get(ref),list=unrun(items);if(!sim.has(my??0))return
      for(const i of list)guessed.delete(my+' '+i)
      isSaid=true
      try{
        if(how===2){const gone=new Set(list);sim.putBack(my,(sim.thing(my).without??[]).filter(i=>!gone.has(i)&&!guessed.has(my+' '+i)))}
        if(how===1)sim.putBack(my,list);else sim.take(my,list)
      }finally{isSaid=false}
    },
    // The server never said so.
    untake(ref,{item,back}){isSaid=true;try{if(sim.has(ref))if(back)sim.take(ref,item);else sim.putBack(ref,item)}finally{isSaid=false}},
    join(ref,{thing,to,releases,...rest}){
      const a=mine.get(thing)??0,b=to?mine.get(to)??0:null,free=ties.get(releases)??0
      if(sim.joint(ties.get(ref)??0)||!sim.has(a)||to&&!sim.has(b))return
      tie(ref,sim.join(a,b,sim.joint(free)?{...rest,releases:free}:rest))
    },
    unjoin(ref,broke){const my=ties.get(ref);if(my&&sim.joint(my)){if(broke)broken.push([my,...broke]);sim.unjoin(my)}dead.push([sim.tick,ties,ref])},
    tune(ref,values){const my=ties.get(ref);if(my&&sim.joint(my))sim.tune(my,values)},
    gravity(_,g){sim.gravity(gravity=g)},
    wind(_,w){sim.wind(w,{exact:true})},
    // Both must have begun with the same, or numbers mean different things.
    begin(_,theirs){
      const [build,settings,things,joints,tick,hash]=theirs,tell=why=>`This world is not the one the server has: ${why}. Both have to be made in the same way, up to createShare there and to following it here`
      // Then nothing said here means what it means there.
      if(things!==began[2]||joints!==began[3])throw RangeError(tell(`that one began with ${things} things and ${joints} joints, this one with ${began[2]} and ${began[3]}`))
      const why=
        build!==began[0]?'that one has another build of the physics module':
        settings!==began[1]?`that one has other settings, ${settings}, here they are ${began[1]}`:
        tick!==began[4]?`that one was at tick ${tick} when it was first shared, this one at ${began[4]} when it began to follow`:
        hash!==began[5]?'there are as many things, but not the same ones, or not in the same order, or not to the last digit':null
      if(why&&!strange)wrong(tell(why))
      strange=!!why
    },
    // One's own that the server never told of.
    drop(id){const my=own.get(id)?.my;if(sim.has(my??0)&&!theirs.has(my))sim.remove(my)}
  }

  // Whether a thing is so far from what is said of it that it matters.
  const apart=(a,k,p,o)=>{const x=a[0]/k-p[o],y=a[1]/k-p[o+1],z=a[2]/k-p[o+2];return x*x+y*y+z*z}
  function differs(state,p,my){
    const near=state.asleep?REST:close
    if(apart(state.at,PLACE,p,1)>near*near||apart(state.speed,SPEED,p,8)>FAST*FAST)return true
    if(state.walks)return (state.does^p[4])&3||apart(state.want,SPEED,p,11)>4e-4
    const q=state.turn,k=q[0]*p[4]+q[1]*p[5]+q[2]*p[6]+q[3]*p[7],least=state.asleep?3.4e-6:1.5e-4,round=roundness(sim.thing(my))
    if(!round)return 1-Math.abs(k)>least||apart(state.spin,SPIN,p,11)>TURNS*TURNS
    // What rolls a millimetre farther has turned a good deal more when it is
    // small. How far it has turned about the axis it is round about counts by
    // how far that takes its surface, and so does how fast it spins.
    const {radius,ball}=round,may=Math.min(1,near/radius/2),fast=Math.max(TURNS,FAST/radius)
    if(apart(state.spin,SPIN,p,11)>fast*fast)return true
    if(1-Math.abs(k)<=least)return false
    const d=turnTurn(q,back(p.subarray(4,8))),axis=ball?null:turnVector(p.subarray(4,8),[0,1,0]),all=d[0]*d[0]+d[1]*d[1]+d[2]*d[2],about=ball?all:(d[0]*axis[0]+d[1]*axis[1]+d[2]*axis[2])**2
    return about>Math.max(may*may,2*least)||all-about>2*least
  }
  // Something the server has and I have not: gone here before that tick, not
  // since then, which would only be what is still to come there.
  const missing=(ends,my,tick)=>my!==undefined&&tick>=(ends.get(my)??Infinity)
  // What waits here for its ground (pages.js) goes nowhere by itself: it is where
  // it is told to be, and nobody has to go back for that.
  const fits=({events,said,holds,tick})=>!events.length&&
    said.every(([ref,state])=>{const my=mine.get(ref);if(!sim.has(my??0))return !missing(ended,my,tick);if(sim.waits(my))return true;const p=then(my,tick);return !!p&&!differs(state,p,my)})&&
    holds.every(ref=>{const my=ties.get(ref);return !!sim.joint(my??0)||!missing(untied,my,tick)})

  // Whether he came down from a jump here a moment before that tick. Who still
  // falls there has not jumped once more, he only lands a little later.
  const hasLanded=(my,tick)=>{for(let t=tick-1;t>tick-10;t--)if(then(my,t)?.[4]&8)return true;return false}

  // Puts a thing where it is said to have been after `tick`.
  function put(ref,state,tick){
    let my=mine.get(ref)
    if(!sim.has(my??0)){
      const thing=missing(ended,my,tick)&&sim.thing(my)
      if(!thing)return
      my=sim.add({...thing,at:state.at.map(v=>v/PLACE),...state.turn&&{turn:state.turn}});is(ref,my)
    }
    const waits=sim.waits(my),was=waits?now(my):then(my,tick)
    // What was not here then, or so long ago that nobody knows: newer news
    // will tell.
    if(was?!differs(state,was,my):tick<sim.tick)return
    let at=state.at.map(v=>v/PLACE),speed=state.speed.map(v=>v/SPEED),spin=state.spin?.map(v=>v/SPIN),{turn,asleep}=state,how=state.does
    if(state.walks){
      const [a,b,c]=state.want.map(v=>v/SPEED);sim.walk(my,{want:[a,b,c],crouch:!!(state.does&1),fly:!!(state.does&2)})
      if(state.does&8&&was&&!(was[4]&8)&&!(speed[1]<0&&hasLanded(my,tick)))jumps.push([my,tick])
    }
    // What had come to rest then will still be there now. Else it is moved now
    // by a part of what it was off then, a smaller one the longer that is ago,
    // and so is what is written down of it since: the next news are not to
    // say the same again.
    if(tick<sim.tick&&!asleep&&!waits){
      const k=1/(1+(sim.tick-tick-1)/6),here=now(my),off=[1,2,3,8,9,10].map((o,i)=>k*((i<3?at[i]:speed[i-3])-was[o])),spun=spin?.map((v,i)=>k*(v-was[11+i])),bent=turn&&part(turnTurn(turn,back(was.subarray(4,8))),k)
      const move=p=>{
        if(!p)return
        for(let i=0;i<3;i++){p[1+i]+=off[i];p[8+i]+=off[3+i];if(spun)p[11+i]+=spun[i]}
        if(bent)p.set(unit(turnTurn(bent,p.subarray(4,8))),4)
      }
      const from=[...here.subarray(1,4)],said=at,fast=speed
      for(let t=tick;t<=sim.tick;t++)move(written(my,t))
      move(rest.get(my)?.pose);move(here)
      at=[...here.subarray(1,4)];speed=[...here.subarray(8,11)];how=here[4]
      // None of that may lead through a floor or a wall. Then it is rather
      // where it was said, and has gone on from there.
      const through=a=>{const way=at.map((v,i)=>v-a[i]);return way[0]*way[0]+way[1]*way[1]+way[2]*way[2]>1e-8&&!!sim.ray(a,way,{skip:my})}
      if(!state.walks&&(through(from)||through(said))){
        ({at,speed}=flown({...sim.thing(my),at:said,speed:fast},(sim.tick-tick)*sim.dt,my))
        for(let t=tick;t<=sim.tick;t++){
          const p=written(my,t),part=(t-tick)/(sim.tick-tick)
          if(p)for(let i=0;i<3;i++){p[1+i]=said[i]+(at[i]-said[i])*part;p[8+i]=fast[i]+(speed[i]-fast[i])*part}
        }
      }
      if(turn){turn=[...here.subarray(4,8)];spin=[...here.subarray(11,14)]}
    }
    sim.right(my,{at,turn,speed,spin,asleep,standing:!!(how&4),jumped:!!(how&8)})
    written(my,sim.tick)?.set(now(my))
    if(asleep)rests(my)
  }
  const happen=({events,tick})=>{for(const [kind,ref,values] of events)DO[WHAT[kind]??kind]?.(ref,values,tick)}
  function apply(news){
    const {said,holds,tick}=news
    happen(news)
    // What rests first: that puts all it touches to sleep, awake or not. What
    // has only just been added is where it was told.
    for(const asleep of [true,false])for(const [ref,state,added] of said)if(state.asleep===asleep&&!(added&&tick<sim.tick))put(ref,state,tick)
    for(const ref of holds)if(!sim.joint(ties.get(ref)??0)&&missing(untied,ties.get(ref),tick))DO.join(ref,made.get(ref))
  }

  // What is seen of putting right: where a thing was before it, from where it
  // is now.
  function shift(ref,was){
    ref=things.now(ref)
    if(!sim.has(ref))return
    const here=now(ref),more=shifts.get(ref),walks=x.px_mind(ref)
    let at=[was[1]-here[1],was[2]-here[2],was[3]-here[3]],turn=walks?[0,0,0,1]:turnTurn(was.subarray(4,8),back(here.subarray(4,8)))
    if(!more&&at[0]*at[0]+at[1]*at[1]+at[2]*at[2]<1e-6&&1-Math.abs(turn[3])<1e-6)return
    if(more){at=at.map((v,i)=>v+more.at[i]);turn=turnTurn(turn,more.turn)}
    shifts.set(ref,{at,turn:unit(turn)})
  }
  // What waits here for its ground is where the server says, news for news.
  function lead({said,tick}){
    for(const [ref,state] of said){
      const my=mine.get(ref)??0
      if(!sim.waits(my))continue
      const was=now(my);put(ref,state,tick);shift(my,was)
    }
  }
  const touched=news=>news.said.map(([ref])=>mine.get(ref)).filter(my=>sim.has(my??0))

  // Uses all news about ticks up to now.
  function settle(){
    while(due.length&&due[0].tick<=sim.tick){
      const news=due[0]
      if(news.tick<sim.tick&&past&&news.tick>=past.from){
        if(fits(news)){due.shift();news.at=news.tick;done.push(news);lead(news);continue}
        if((sim.tick-news.tick)*cost+way<=budget){again(()=>replay(news.tick),news.tick);continue}
        way*=.9
      }
      const were=touched(news).map(ref=>[ref,now(ref)])
      due.shift();news.at=sim.tick;done.push(news);apply(news)
      for(const [ref,was] of were)shift(ref,was)
      // From here on the past has this tick as it was put right.
      if(news.tick===sim.tick||news.events.length)past?.note()
    }
  }
  function on(){
    const at=performance.now()
    act?.(sim.tick);sim.step();keep();after?.(sim.tick);past?.note()
    cost+=(performance.now()-at-cost)*.05
  }
  function clear(){shifts.clear();renamed.length=retied.length=paired.length=jumps.length=broken.length=0}
  function step(){
    clear()
    // What the player did and the server has not told of for that long.
    const undo=event=>{const news={number:0,tick:sim.tick,at:sim.tick,events:[event],said:[],holds:[]};happen(news);done.push(news);past?.note()}
    while(unsaid.length&&heard>unsaid[0][0]+PATIENCE){const [,id]=unsaid.shift();if(!theirs.has(own.get(id)?.my))undo(['drop',id])}
    for(const [key,guess] of guessed)if(heard>guess.tick+PATIENCE){guessed.delete(key);undo(['untake',guess.ref,guess])}
    settle();on();settle()
    forget(sim.tick-long*2)
    return sim.moves
  }
  function forget(old){
    while(done.length&&Math.max(done[0].tick,done[0].at)<sim.tick-long)done.shift()
    for(const list of [born,tied])while(list.length&&list[0][0]<old)list.shift()
    for(;dead.length&&dead[0][0]<old;dead.shift()){
      const [,map,ref]=dead[0],my=map.get(ref)
      if(map===mine&&!sim.has(my??0)){mine.delete(ref);theirs.delete(my);rest.delete(my);ended.delete(my)}
      if(map===ties&&!sim.joint(my??0)){ties.delete(ref);tiesBack.delete(my);made.delete(ref);untied.delete(my)}
    }
    things.forget(old);joints.forget(old)
    if(sim.tick%256)return
    for(const [id,{my,tick}] of own)if(tick<old&&!sim.has(my)){own.delete(id);rest.delete(my)}
    for(const [id,{my,tick}] of owned)if(tick<old&&!sim.joint(my))owned.delete(id)
    for(const [key,id] of keys)if(!own.has(id))keys.delete(key)
  }

  // Goes back to that tick, puts right what the news about it say and what was
  // put right since, and plays on to where the world was.
  function replay(from){
    const at=performance.now(),to=sim.tick,moved=new Set(),mean=[...done.filter(n=>n.tick>from),...due.filter(n=>n.tick<=to)]
    for(let t=from+1;t<=to;t++){const e=ring[t%ring.length];if(e.tick===t)for(let i=0;i<e.count;i++)moved.add(e.data[i*SIZE])}
    for(const news of mean)for(const ref of touched(news))moved.add(ref)
    before=new Map();fresh.clear()
    for(const ref of moved)if(sim.has(ref))before.set(ref,now(ref))
    past.back(from)
    // What came to rest since then is not at rest now, or was there before.
    for(const ref of moved)if(rest.get(ref)?.tick>from){if(sim.has(ref)&&!awake(ref))rests(ref);else rest.delete(ref)}
    // What was given a number since then gets another one now, so that no
    // number ever means two things. And what ended since then has not.
    const undone=list=>{const out=[];while(list.length&&list[list.length-1][0]>=from)out.push(list.pop()[1]);return out}
    sim.spend({things:undone(born),joints:undone(tied)})
    for(const ends of [ended,untied])for(const [ref,tick] of ends)if(tick>from)ends.delete(ref)
    // What came, went or was changed before this tick, but was only done after
    // it, because the news were late: else it would never be.
    for(const n of done.filter(n=>n.tick<=from&&n.at>from).sort((a,b)=>a.number-b.number)){n.at=from;happen(n)}
    const old=done.filter(n=>n.tick>from)
    for(;;){
      const here=old.filter(n=>n.tick===sim.tick)
      while(due.length&&due[0].tick<=sim.tick){here.push(due[0]);done.push(due.shift())}
      if(here.length){
        for(const n of here.sort((a,b)=>a.number-b.number)){n.at=sim.tick;apply(n)}
        past.note()
      }
      if(sim.tick>=to)break
      on()
    }
    done.sort((a,b)=>a.tick-b.tick)
    const all=before;before=null
    for(const [ref,was] of all)shift(ref,was)
    way+=(Math.max(0,performance.now()-at-(to-from)*cost)-way)*.2
  }

  return {
    receive,step,shifts,renamed,retied,paired,jumps,broken,
    // Goes to another tick at once, with everything as it was last said to be.
    // For those who join later and have only the level, and after a page was
    // away for long.
    start(tick){
      clear();sim.skip(tick)
      while(due.length&&due[0].tick<=tick)happen(due.shift())
      done.length=0;for(const e of ring)e.tick=-1
      for(const asleep of [true,false])for(const [ref,t] of truth)if(t.state.asleep===asleep&&sim.has(mine.get(ref)??0)&&!sim.thing(mine.get(ref)).path)put(ref,t.state,tick)
      for(const ref of rest.keys())if(sim.has(ref))rests(ref);else rest.delete(ref)
      past?.start()
    },
    // One's own things and joints: see above.
    add(thing,id=thing.key){
      const first=!own.has(id),my=call(own,things,id,sim.add(thing))
      if(thing.key!=null){keys.set(thing.key,id);if(first)unsaid.push([sim.tick,id])}
      rests(my)
      return my
    },
    join:(thing,to,how,id)=>call(owned,joints,id,sim.join(thing,to,how)),
    own:id=>own.get(id)?.my??0,owned:id=>owned.get(id)?.my??0,
    // By a number it once had: the one it has now, and the first it had.
    now:things.now,first:things.first,jointNow:joints.now,
    // What to tell the server: the newest news, and which of the 32 before it.
    get have(){let bits=0;for(let i=1;i<=32;i++)if(got.has(newest-i))bits|=1<<i-1;return [newest,bits>>>0]},
    // The newest tick anything is known of, and whether all that is not as it
    // was at first has been told once.
    get heard(){return heard},get whole(){return whole},
    // What the server said since the last time about the clock that share.have
    // was given: its tick then less that clock, in sixteenths. Or null.
    late(){const l=late;late=null;return l},
    of:ref=>mine.get(ref)??0,theirs:ref=>theirs.get(ref)??0,joint:ref=>ties.get(ref)??0,jointTheirs:ref=>tiesBack.get(ref)??0,
    dispose:stop
  }
}
