export const PARTICLE_KINDS=['spawn','move','stop','clear']
// Positions are whole 1/1024 m; directions and scale whole 1/1024.
const UNIT=1024
const ENDLESS=0x7fffffff
const mix=(h,v)=>{h=Math.imul(h^(v|0),0x9e3779b1);return (h^h>>>15)>>>0}
const whole=(v,k=UNIT)=>Math.round(v*k)
const triple=(v,name)=>{if(!Array.isArray(v)||v.length!==3||!v.every(Number.isFinite))throw TypeError(`particles: ${name} must be three numbers`)}

// How many particles an emitter gives at tick k: its rate is in 1/65536 of a
// particle a step, and the fractions carry so that no step rounds any away.
// The whole particles are counted apart, so the products stay exact for two
// billion steps.
const PART=65536
export function emitted(e,k){
  if(k<e.start||k>=e.end)return 0
  const n=k-e.start,part=e.per%PART
  return Math.floor(e.per/PART)+Math.floor(((n+1)*part+PART/2)/PART)-Math.floor((n*part+PART/2)/PART)
}

// effects: the names of the effects, in an order every machine shares; an
// event names its effect by name or by index. rate: steps a second.
// window: steps an event may be late by and still be applied where it belongs.
export function particleSystem({effects=[],rate=20,window=64}={}){
  if(!(rate>0))throw RangeError('particles: rate')
  const names=[...effects]
  let tick=0,emitters=[],log=[],snaps=[],order=0,out=[],sent=new Set(),version=0
  const perTick=metresPerSecond=>whole(metresPerSecond/rate)
  const effectOf=e=>{
    const i=typeof e==='string'?names.indexOf(e):e??0
    if(!Number.isInteger(i)||i<0||(names.length&&i>=names.length))throw RangeError(`particles: unknown effect ${e}`)
    return i
  }
  const place=(e,k)=>e.p.map((v,a)=>v+e.v[a]*(k-e.at))
  function record(e,k,count){
    const p=place(e,k)
    return {tick:k,id:e.id,effect:e.effect,count,position:p.map(v=>v/UNIT),direction:e.d.map(v=>v/UNIT),
      velocity:e.v.map(v=>v/UNIT*rate),scale:e.scale/UNIT,seed:mix(e.seed,k),once:e.end-e.start===1}
  }
  function give(e,k){
    const count=emitted(e,k)
    if(!count)return
    // A step run again after a late event gives only what it had not given.
    const key=`${e.id}:${e.start}:${k}`
    if(sent.has(key))return
    sent.add(key)
    out.push(record(e,k,count))
  }
  function start(e){
    if(e.type==='spawn'){
      const duration=e.count!==undefined?1:e.duration===undefined?ENDLESS:Math.max(1,Math.round(e.duration*rate))
      // count: that many at once; rate: so many a second for the duration.
      const per=Math.min(4096*PART,Math.max(0,Math.round(e.count!==undefined?e.count*PART:(e.rate??10)/rate*PART)))
      const made={id:e.id,effect:e.effect,start:e.tick,end:duration===ENDLESS?ENDLESS:e.tick+duration,per,at:e.tick,
        p:(e.position??[0,0,0]).map(v=>whole(v)),v:(e.velocity??[0,0,0]).map(perTick),d:(e.direction??[0,1,0]).map(v=>whole(v)),
        scale:whole(e.scale??1),seed:(e.seed??mix(0x51ed270b,e.id))>>>0}
      emitters=emitters.filter(q=>q.id!==e.id)
      emitters.push(made)
      emitters.sort((a,b)=>a.id-b.id)
    }else if(e.type==='move'){
      const q=emitters.find(q=>q.id===e.id)
      if(!q)return
      // Where it is now becomes where it starts from, so a new velocity bends the path here.
      q.p=e.position?e.position.map(v=>whole(v)):place(q,e.tick)
      q.at=e.tick
      if(e.velocity)q.v=e.velocity.map(perTick)
      if(e.direction)q.d=e.direction.map(v=>whole(v))
    }else if(e.type==='stop'){
      const q=emitters.find(q=>q.id===e.id)
      if(q)q.end=Math.min(q.end,e.tick)
    }else if(e.type==='clear')emitters=[]
  }
  function advance(){
    for(const e of log)if(e.tick===tick)start(e)
    for(const e of emitters)give(e,tick)
    emitters=emitters.filter(e=>e.end>tick+1)
    tick++;version++
  }
  const copy=()=>({tick,emitters:emitters.map(e=>({...e,p:[...e.p],v:[...e.v],d:[...e.d]}))})
  function restore(s){tick=s.tick;emitters=s.emitters.map(e=>({...e,p:[...e.p],v:[...e.v],d:[...e.d]}))}
  function run(to){
    let steps=0
    while(tick<to){
      if(snaps.at(-1)?.tick!==tick){
        snaps.push(copy())
        while(snaps.length>window+1)snaps.shift()
      }
      advance();steps++
    }
    const oldest=snaps[0]?.tick??tick
    log=log.filter(e=>e.tick>=oldest)
    if(sent.size>4096)for(const key of sent)if(Number(key.slice(key.lastIndexOf(':')+1))<oldest)sent.delete(key)
    return steps
  }

  const api={
    rate,effects:names,
    get tick(){return tick},
    get time(){return tick/rate},
    // Counts up with every step.
    get version(){return version},
    // The live emitters where they are at this step, in metres: for sound, for lights (particleLamps), for checks.
    get emitters(){return emitters.map(e=>({id:e.id,effect:e.effect,position:place(e,tick).map(v=>v/UNIT),direction:e.d.map(v=>v/UNIT),
      velocity:e.v.map(v=>v/UNIT*rate),perSecond:e.per/PART*rate,scale:e.scale/UNIT,start:e.start,end:e.end===ENDLESS?Infinity:e.end}))},
    // Advance to a time in seconds (or to a tick): returns the steps taken.
    step(time){return run(Math.floor(time*rate+1e-9))},
    stepTo(target){return run(target)},
    // The records made since the last call, oldest first: {tick, id, effect,
    // count, position, direction, velocity, scale, seed, once}. Not replicated:
    // each machine hands its own to what draws them.
    take(){const records=out;out=[];return records},
    // An event from the game: {type: 'spawn' | 'move' | 'stop' | 'clear',
    // time or tick, id, ...}. Events of one tick apply in order of id, so
    // give ids that are the same on every machine. One whose tick has passed
    // rewinds to the snapshot before it and runs forward again, which gives
    // the records it should have given by now (their age is their tick's);
    // returns false when it is older than the window (it is then applied at
    // the oldest step still held).
    apply(event){
      if(!PARTICLE_KINDS.includes(event?.type))throw TypeError('particles: unknown event')
      for(const k of ['position','direction','velocity'])if(event[k]!==undefined)triple(event[k],k)
      const e={...event,tick:Number.isInteger(event.tick)?event.tick:Math.floor((event.time??tick/rate)*rate+1e-9),id:event.id??order,order:order++}
      delete e.time
      if(e.type==='spawn')e.effect=effectOf(e.effect)
      let inTime=true
      const now=tick
      if(e.tick<now){
        let s=null
        for(const snap of snaps)if(snap.tick<=e.tick)s=snap
        if(!s){s=snaps[0];inTime=false;if(s)e.tick=s.tick;else e.tick=now}
        if(s){restore(s);snaps=snaps.filter(q=>q.tick<s.tick)}
      }
      log.push(e)
      log.sort((a,b)=>a.tick-b.tick||a.id-b.id||a.order-b.order)
      run(now)
      return inTime
    },
    // rate: particles a second for `duration` seconds (endless without one);
    // count: that many at once. velocity: metres a second the emitter moves.
    spawn(e){return api.apply({...e,type:'spawn'})},
    move(id,e={}){return api.apply({...e,id,type:'move'})},
    stop(id,e={}){return api.apply({...e,id,type:'stop'})},
    clear(e={}){return api.apply({...e,type:'clear'})},
    // A number that differs when two machines' emitters differ.
    hash(){
      let h=mix(0x811c9dc5,tick)
      for(const e of emitters)for(const v of [e.id,e.effect,e.start,e.end,e.per,e.at,...e.p,...e.v,...e.d,e.scale,e.seed])h=mix(h,v)
      return h
    },
    // Everything needed to carry on from here on another machine.
    getState(){
      return new TextEncoder().encode(JSON.stringify({particles:1,rate,tick,emitters,events:log.filter(e=>e.tick>=tick)})).buffer
    },
    // warm: seconds of records the live emitters are asked for again, so
    // that a machine that joins sees what they gave lately. What finished
    // emitters left in the air is not remade.
    setState(buffer,{warm=0}={}){
      const head=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer)))
      if(head.particles!==1||head.rate!==rate)throw RangeError('particles: state is for another system')
      ;({tick,emitters}=head)
      log=head.events;snaps=[];order=log.length;out=[];sent=new Set();version++
      // Where each was then is as far as its last move tells.
      for(let k=Math.max(0,tick-Math.round(warm*rate));k<tick;k++)for(const e of emitters)give(e,k)
      return api
    },
  }
  return api
}

// The lights the live emitters are: lights[effect] = {colour: [r, g, b],
// reach: metres, lift: metres above the emitter}. For the lamps of
// src/scene/gpu-light.js or any other light list; brightest first.
export function particleLamps(system,lights,most=8){
  const lamps=[]
  for(const e of system.emitters){
    const l=lights[e.effect]??lights[system.effects[e.effect]]
    if(!l)continue
    lamps.push({position:[e.position[0],e.position[1]+(l.lift??0),e.position[2]],colour:l.colour.map(c=>c*e.scale),reach:l.reach*Math.sqrt(e.scale)})
  }
  return lamps.sort((a,b)=>Math.max(...b.colour)-Math.max(...a.colour)).slice(0,most)
}
