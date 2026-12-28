import {DENSE,GRID,HARDEST} from './space-wgsl.js'
import {STROKE} from './systems.js'
import {EXTRAS,FROM,RAIN,STORM} from './weather-state.js'
import {CELL,pours} from './wind.js'

// The weather core as a small object. All memory belongs to the module.
export const weatherModule=new URL('./weather.wasm',import.meta.url)
const RULES=69,TOWERS=1200,BUBBLE=8,OPEN=64*64*16/4
const MAP=GRID.map
const plain=w=>Array.isArray(w)?{parts:w}:w
const nearest=v=>v-GRID.tile*Math.round(v/GRID.tile)

export async function weatherCore(bytes=null){
  bytes??=await (await fetch(weatherModule)).arrayBuffer()
  const {instance}=await WebAssembly.instantiate(bytes)
  return new Core(instance.exports)
}

// The ways to look at the clouds. "near" is all around one place in full,
// "far" the whole square as it looks from tens of kilometres away, and
// "spot" a few kilometres in full, for a question about another place. Each
// is "half" as wide to both sides, with 64 by 64 lists of bubbles. A list
// holds all that come within "margin" of its map square of "cell" metres.
const VIEWS={
  near:{half:GRID.middle/2,cell:GRID.middle/GRID.bins,margin:512,afar:0,room:60000},
  far:{half:GRID.tile/2,cell:GRID.tile/GRID.bins,margin:1024,afar:1,room:160000},
  spot:{half:4096,cell:1024,margin:512,afar:0,room:16000}
}

// One set of clouds: what stands in a view at a moment.
class Clouds{
  constructor(core,view){
    Object.assign(this,{core,x:core.x,...VIEWS[view],count:0,words:0,low:0,deep:0,top:0,time:NaN,centre:[0,0],list:0})
  }
  // The memory is taken when it is first needed.
  open(words=0){
    const {x}=this
    if(!this.list){
      this.list=x.alloc(this.room*BUBBLE)
      this.binRoom=this.room*4
      this.bins=x.alloc(this.binRoom)
    }
    if(words>this.binRoom){
      x.release(this.bins,this.binRoom)
      this.binRoom=Math.ceil(words*1.3)
      this.bins=x.alloc(this.binRoom)
    }
  }
  // weather: what at() of weather-state.js returns, or only its parts: one
  // array from coreRules for each weather that is somewhere in the sky.
  // centre: the place in the middle of the view, on the drifting square.
  place(weather,time,centre=[0,0]){
    const {x,core,cell,margin}=this,room=this.room*BUBBLE,{parts,systems}=plain(weather)
    this.open()
    const where=core.lay(systems,time)
    let count=0,low=1e9,deep=1e9,top=0
    new Float32Array(x.memory.buffer,core.view,4).set([...centre,this.half,this.afar])
    for(const rules of parts){
      new Float32Array(x.memory.buffer,core.rules,RULES).set(rules)
      count+=x.weather(core.rules,where,core.land,time,core.view,this.list+count*BUBBLE*4,room-count*BUBBLE,core.edges)
      const [a,b,c]=new Float32Array(x.memory.buffer,core.edges,3)
      low=Math.min(low,a);top=Math.max(top,b);deep=Math.min(deep,c)
    }
    this.time=time;this.centre=[...centre]
    this.count=count
    this.low=count?low:0
    // Torn cloud hangs below the bases.
    this.deep=count?deep:0
    this.top=top
    let words=x.sort(this.list,count,cell,margin,this.bins,this.binRoom)
    if(words>this.binRoom){
      this.open(words)
      words=x.sort(this.list,count,cell,margin,this.bins,this.binRoom)
    }
    this.words=words
    return this
  }
  // Whether it can answer for a place.
  knows(x,z){return this.count>=0&&Math.abs(nearest(x-this.centre[0]))<=this.half&&Math.abs(nearest(z-this.centre[1]))<=this.half}
  // Metres of dense cloud over a place, all of it or what is above a height.
  column(x,z,from=-1e9){return this.count?this.x.column(this.list,this.bins,this.cell,x,z,Math.max(this.low,from),this.top):0}
  // The same where it can rain, on the ground or at a height.
  rains(x,z,from=-1e9){return this.count?this.x.rains(this.list,this.bins,this.cell,x,z,this.low,this.top,from):0}
  // Metres inside a cloud's body at a place on the weather square.
  at(x,altitude,z){
    const {core}=this
    if(!this.list)return {inside:-1e6,soft:0,water:0}
    this.x.cloud_at(this.list,this.bins,this.cell,x,altitude,z,core.edges)
    const [inside,soft,water]=new Float32Array(this.x.memory.buffer,core.edges,3)
    return {inside,soft,water}
  }
  // The nearest clouds around a place in bands of elevation, from straight
  // down to straight up: one over the distance in kilometres, 0 for a band
  // without any within "reach".
  nearness(x,altitude,z,out=new Float32Array(24),reach=2500){
    const {bubbles}=this,n=out.length,band=v=>Math.max(0,Math.min(n-1,Math.floor((v/Math.PI+.5)*n)))
    // The last number of a bubble holds its base under its smaller heads.
    // Ice and lenses have none.
    const FOOT=16384,NONE=FOOT-1
    out.fill(0)
    for(let i=0;i<bubbles.length;i+=BUBBLE){
      const r=bubbles[i+3],across=nearest(bubbles[i]-x),deep=nearest(bubbles[i+2]-z)
      if(Math.abs(across)>r+reach||Math.abs(deep)>r+reach)continue
      const h=r*bubbles[i+4],flat=Math.hypot(across,deep),up=bubbles[i+1]-altitude,far=Math.hypot(flat,up)
      if(far>r+reach)continue
      // How far it is to its skin on the way to its middle, or straight up or
      // down to it, and between which heights it stands.
      const a=flat*flat-r*r,c=up*up-h*h,within=(flat/r)**2+(up/h)**2<1
      const own=bubbles[i+7]%FOOT,under=own<NONE?own-altitude:0,inside=within&&under<=0
      let away=far-far/Math.hypot(flat/r,up/h),rise=up*away/far,low=-1.6,high=1.6
      const upright=a<0?Math.abs(up)-h*Math.sqrt(1-(flat/r)**2):away
      if(upright<away){away=upright;rise=Math.sign(up)*upright}
      // From under the level base the nearest place is on that, unless the
      // sides bulge out over it.
      if(under>0){
        const cut=(under-up)/h
        if(cut>=1)continue
        if(cut>-1){
          const edge=r*Math.sqrt(1-cut*cut)
          if(within||rise<under)away=Math.hypot(Math.max(0,flat-edge),under)
          low=Math.atan(under/(flat+edge))
        }
      }
      if(!within){
        const root=Math.sqrt(Math.max(0,(up*flat)**2-a*c)),t=[(up*flat-root)/a,(up*flat+root)/a]
        if(a>0){low=Math.max(low,Math.atan(t[0]));high=Math.atan(t[1])}
        else if(up>0)low=Math.max(low,Math.atan(Math.min(Math.abs(t[0]),Math.abs(t[1]))))
        else high=-Math.atan(Math.min(Math.abs(t[0]),Math.abs(t[1])))
      }
      const near=inside?20:1000/Math.max(50,away*.94)
      for(let k=band(low),m=band(high);k<=m;k++)if(near>out[k])out[k]=near
    }
    return out
  }
  // The sky around the middle: how much of a straight beam and how much
  // light in all comes through, from the depth of cloud over some eighty
  // places. They stand still on the square and count less towards
  // the edge, so nothing jumps while the middle moves on.
  survey(extinction=DENSE){
    const step=5957.8,reach=this.half-2048,[cx,cz]=this.centre,n=Math.ceil(reach/step)
    let open=0,through=0,sum=0
    for(let j=-n;j<=n;j++)for(let i=-n;i<=n;i++){
      const x=(Math.round(cx/step)+i+.37)*step,z=(Math.round(cz/step)+j+.61)*step,d=((x-cx)**2+(z-cz)**2)/reach**2
      if(d>=1)continue
      const w=(1-d)**2,depth=extinction*this.column(x,z)
      sum+=w;open+=w*Math.exp(-depth);through+=w/(1+.11*depth)
    }
    return {open:open/sum,through:through/sum}
  }
  // How far the air is open around each coarse cell, a byte each in steps
  // of a sixteenth of its width, for the rays. See "open_air" in weather.rs.
  openAir(){
    const {x,core}=this
    x.open_air(this.list,this.count,this.cell,GRID.top,GRID.bend,core.air)
    return new Uint32Array(x.memory.buffer,core.air,OPEN)
  }
  // Views into the module. Copy or upload them before the next call.
  get bubbles(){return new Float32Array(this.x.memory.buffer,this.list,this.count*BUBBLE)}
  get order(){return new Uint32Array(this.x.memory.buffer,this.bins,this.words)}
  // Takes over what another instance worked out, for questions here.
  load({bubbles,order,low,deep,top,time,centre}){
    const {x}=this
    this.open(order.length)
    new Float32Array(x.memory.buffer,this.list,bubbles.length).set(bubbles)
    new Uint32Array(x.memory.buffer,this.bins,order.length).set(order)
    Object.assign(this,{count:bubbles.length/BUBBLE,words:order.length,low,deep,top,time,centre})
    return this
  }
}

class Core{
  constructor(exports){
    this.x=exports
    this.rules=exports.alloc(RULES)
    this.view=exports.alloc(4)
    this.edges=exports.alloc(3)
    this.storms=exports.alloc(TOWERS*CELL)
    this.air=exports.alloc(OPEN)
    this.land=0
    this.landRoom=0
    this.point=exports.alloc(2)
    this.share=exports.alloc(1)
    this.laid={block:exports.alloc(5),strokes:0,strokeRoom:0,maps:0,mapRoom:0,systems:null,time:NaN}
    for(const view of Object.keys(VIEWS))this[view]=new Clouds(this,view)
  }
  // Tells the core which weather is where, for the calls that follow. It
  // paints a place of its maps when one of them asks for it. Nothing means
  // that every weather is everywhere.
  lay(systems,time){
    if(!systems)return 0
    const {x,laid}=this,{strokes,start}=systems
    if(laid.systems===systems&&laid.time===time)return laid.block
    const words=strokes.length+start.length,maps=x.map_words(start.length)
    if(words>laid.strokeRoom){
      if(laid.strokes)x.release(laid.strokes,laid.strokeRoom)
      laid.strokeRoom=Math.ceil(words*1.5);laid.strokes=x.alloc(laid.strokeRoom)
    }
    if(maps>laid.mapRoom){
      if(laid.maps)x.release(laid.maps,laid.mapRoom)
      laid.mapRoom=maps;laid.maps=x.alloc(maps)
    }
    new Float32Array(x.memory.buffer,laid.strokes,words).set(start)
    new Float32Array(x.memory.buffer,laid.strokes+start.length*4,strokes.length).set(strokes)
    new Uint32Array(x.memory.buffer,laid.block,5).set([laid.strokes+start.length*4,strokes.length/STROKE,laid.strokes,start.length,laid.maps])
    x.wipe(laid.maps)
    Object.assign(laid,{systems,time})
    return laid.block
  }
  // How much of each part of a weather there is at a place of the square.
  // They need not add up to 1: a front may bring one before it has the other
  // gone.
  shares(weather,time,px,pz){
    const {x}=this,{parts,systems,varied}=plain(weather),where=this.lay(systems,time)
    return parts.map((rules,i)=>{
      if(varied&&!varied[i])return 1
      new Float32Array(x.memory.buffer,this.rules,RULES).set(rules)
      new Float32Array(x.memory.buffer,this.point,2).set([px,pz])
      x.shares(this.rules,where,time,this.point,1,this.share)
      return new Float32Array(x.memory.buffer,this.share,1)[0]
    })
  }
  // The map of all that the parts have besides their clouds in the volumes,
  // MAP by MAP places with EXTRAS numbers each, and the most of each number.
  // View into the module, see "bubbles" above.
  besides(weather,time){
    const {x}=this,{parts,extras,systems,varied}=plain(weather),all=MAP*MAP*EXTRAS
    this.map??=x.alloc(all+EXTRAS)
    const numbers=this.map+all*4,most=new Array(EXTRAS).fill(0),even=most.slice(),where=this.lay(systems,time)
    new Float32Array(x.memory.buffer,this.map,all).fill(0)
    const showers=[]
    parts.forEach((rules,i)=>{
      const own=extras.slice(i*EXTRAS,(i+1)*EXTRAS)
      if(rules[STORM]>0){
        // Its rain falls from its storms.
        if(own[RAIN]>0)showers.push({root:own[FROM]/own[RAIN],cells:this.towers(rules,where,time,own[RAIN])})
        own[RAIN]=own[FROM]=0
      }
      if(!varied[i])return own.forEach((v,k)=>{even[k]+=v})
      new Float32Array(x.memory.buffer,this.rules,RULES).set(rules)
      new Float32Array(x.memory.buffer,numbers,EXTRAS).set(own)
      x.thin(this.rules,where,time,numbers,this.map)
    })
    const map=new Float32Array(x.memory.buffer,this.map,all),size=GRID.tile/MAP
    for(let i=0;i<all;i++)map[i]+=even[i%EXTRAS]
    for(const {cells,root} of showers)for(let k=0;k<cells.length;k+=CELL){
      const [u,v]=[cells[k]/size-.5,cells[k+1]/size-.5],r=Math.ceil(pours.reach(cells,k)/size)
      for(let j=Math.floor(v)-r;j<=v+r+1;j++)for(let i=Math.floor(u)-r;i<=u+r+1;i++){
        const hard=pours(cells,k,((i-u)**2+(j-v)**2)*size*size)
        if(!(hard>0))continue
        const at=(((j%MAP)+MAP)%MAP*MAP+((i%MAP)+MAP)%MAP)*EXTRAS
        map[at+RAIN]+=hard;map[at+FROM]+=hard*root
      }
    }
    for(let i=0;i<all;i+=EXTRAS){
      const over=map[i+RAIN]/HARDEST
      if(over>1){map[i+RAIN]/=over;map[i+FROM]/=over}
      for(let k=0;k<EXTRAS;k++)if(map[i+k]>most[k])most[k]=map[i+k]
    }
    return {map,most}
  }
  // The towers of one part of a weather. "rains" is how hard its storms do.
  towers(rules,where,time,rains=1){
    const {x}=this
    new Float32Array(x.memory.buffer,this.rules,RULES).set(rules)
    const n=x.cells(this.rules,where,time,this.storms),out=new Float32Array(x.memory.buffer,this.storms,n*CELL).slice()
    for(let k=7;k<out.length;k+=CELL)out[k]*=rains
    return out
  }
  // What the clouds need to know about a game's land, from its heights: a
  // grid of nx by nz, "cell" metres apart, its corner at "origin". Heights
  // of the result count from the datum. A server makes the same chart.
  chart({heights,nx,nz,origin,cell},datum=0){
    if(![nx,nz].every(n=>Number.isSafeInteger(n)&&n>=2)||heights?.length!==nx*nz||!(cell>0)||origin?.length!==2)throw RangeError('Land is a grid of heights with nx, nz, origin and cell')
    const {x}=this,room=8+256*256*4+400,from=x.alloc(nx*nz),to=x.alloc(room)
    new Float32Array(x.memory.buffer,from,nx*nz).set(heights)
    const words=x.chart(from,nx,nz,origin[0],origin[1],cell,datum,to,room)
    const out=new Float32Array(x.memory.buffer,to,words).slice()
    x.release(from,nx*nz);x.release(to,room)
    if(!out.every(Number.isFinite))throw RangeError('Land heights must be numbers')
    return out
  }
  // Clouds follow this land from now on, a grid of heights or a chart made
  // from one. Nothing means open country.
  setLand(land,datum=0){
    const {x}=this,chart=land&&!(land instanceof Float32Array)?this.chart(land,datum):land
    if(this.land)x.release(this.land,this.landRoom)
    this.land=0
    if(!chart)return this
    this.landRoom=chart.length
    this.land=x.alloc(chart.length)
    new Float32Array(x.memory.buffer,this.land,chart.length).set(chart)
    return this
  }
  // The towers of all storms of the square at a moment, CELL numbers each,
  // see wind.js. Lightning, rain and gusts follow them.
  cells(weather,time){
    const out=[],{parts,systems,extras}=plain(weather),where=this.lay(systems,time)
    parts.forEach((rules,i)=>{if(rules[STORM]>0)out.push(...this.towers(rules,where,time,extras?extras[i*EXTRAS+RAIN]:1))})
    return out
  }
}

// A copy that lives in "room" when it fits, so that the same two pieces of
// memory go back and forth between the threads.
function keep(from,room){
  const memory=room?.byteLength>=from.byteLength?room:new ArrayBuffer(Math.ceil(from.byteLength*1.25/4)*4)
  const out=new from.constructor(memory,0,from.length)
  out.set(from)
  return out
}
// The map of ice, small cells and rain as the graphics card takes it: two
// layers of four bytes for each place. The second has the two numbers of the
// rain as shares of the hardest there is, each with a byte for what is left of
// it, which a mean over several places keeps right. The most of each number
// comes along.
export function weatherMap(core,weather,time,room){
  if(!weather.extras)return {}
  const {map,most}=core.besides(weather,time),n=MAP*MAP
  const out=new Uint8Array(room?.byteLength>=n*8?room:new ArrayBuffer(n*8))
  for(let i=0;i<n;i++){
    for(let k=0;k<4;k++)out[i*4+k]=map[i*8+k]*255+.5
    for(let k=0;k<2;k++){
      const v=Math.min(1,map[i*8+4+k]/HARDEST)*255,whole=Math.floor(v)
      out[(n+i)*4+k]=whole
      out[(n+i)*4+2+k]=(v-whole)*255+.5
    }
  }
  return {map:out,most}
}
// Everything a frame needs from the core, as plain arrays: the clouds in one
// view of it. Only the near one says how much light comes through, and only
// the far one has the map of all that is not in the volumes.
export function answer(core,{id,view='near',weather,time,centre=[0,0],room=[]}){
  const start=performance.now(),set=core[view].place(weather,time,centre)
  const {count,low,deep,top}=set
  return {id,view,time,centre,count,low,deep,top,...view==='near'?set.survey():weatherMap(core,plain(weather),time,room[3]),
    bubbles:keep(set.bubbles,room[0]),order:keep(set.order,room[1]),openAir:keep(set.openAir(),room[2]),ms:performance.now()-start}
}
// The memory of an answer, to hand it on.
export const memoryOf=r=>[r.bubbles,r.order,r.openAir,r.map].filter(Boolean).map(v=>v.buffer)

// Places clouds on other threads and hands over the latest finished sets,
// each view on a thread of its own. "now" works at once on this thread, for a
// first picture or a still. The result only depends on the parts, the time
// and the view, never on which thread.
export async function cloudCrew({bytes=null,worker=true}={}){
  bytes??=await (await fetch(weatherModule)).arrayBuffer()
  const core=await weatherCore(bytes)
  const spots=[]
  // How many places far from the eye are kept, and for how many seconds.
  let count=0,failed=null,stale=null,weather=null,many=4,keeps=0
  const hands=Object.fromEntries(['near','far'].map(view=>{
    const hand={thread:null,busy:false,done:null,held:null,spare:null,since:0}
    if(worker&&typeof Worker!=='undefined'){
      hand.thread=new Worker(new URL('./core-worker.js',import.meta.url),{type:'module'})
      hand.busy=true
      hand.thread.onmessage=({data})=>{
        hand.busy=false
        // An answer from before a jump in time is no longer wanted.
        if(!data.ready&&data.id>hand.since)hand.done=data
      }
      // Without the thread the same work runs here.
      hand.thread.onerror=e=>{failed=e.message??'Weather thread failed';hand.thread?.terminate();hand.thread=null;hand.busy=false}
      hand.thread.postMessage({start:true,bytes})
    }
    return [view,hand]
  }))
  const local=(view,weather,time,centre)=>{
    if(view==='near')stale=null
    return answer(core,{id:++count,view,weather:told(weather),time,centre})
  }
  // Only what the core needs goes to another thread.
  const told=w=>{const {parts,extras,varied,systems}=plain(w);return {parts,extras,varied,systems}}
  // The set that can answer for a place: the last one round the eye, or one
  // made for the question.
  function known(){
    if(stale){core.near.load(stale);stale=null}
    return core.near
  }
  function about(x,z){
    const near=known()
    if(near.knows(x,z)||!weather)return near
    // A game may ask about several places far from the eye in turn.
    const k=spots.findIndex(s=>Math.abs(s.time-near.time)<=keeps&&s.knows(x,z))
    const spot=k<0?spots.length<many?new Clouds(core,'spot'):spots.pop():spots.splice(k,1)[0]
    spots.unshift(spot)
    return k<0?spot.place(weather,near.time,[x,z]):spot
  }
  return {
    now(next,time,centre,all=true){
      weather=next
      return Object.fromEntries((all?['near','far']:['near']).map(view=>{hands[view].done=null;hands[view].since=count+1;return [view,local(view,next,time,centre)]}))
    },
    // Ask for a later moment. False while the last one is still running.
    ask(view,next,time,centre){
      const hand=hands[view]
      if(view==='near')weather=next
      if(!hand.thread){if(!hand.done)hand.done=local(view,next,time,centre);return true}
      if(hand.busy)return false
      hand.busy=true
      const {spare}=hand,room=spare?memoryOf(spare):[]
      hand.spare=null
      hand.thread.postMessage({id:++count,view,weather:told(next),time,centre,room},room)
      return true
    },
    // The finished set of a view, once.
    take(view){
      const hand=hands[view],r=hand.done
      hand.done=null
      // The set before this one is no longer needed by anyone.
      if(r&&hand.thread){
        hand.spare=hand.held;hand.held=r
        if(view==='near')stale=r
      }
      return r
    },
    // For a machine that draws nothing: the moment that questions are about.
    // Every place is worked out by itself then and holds for a second.
    tell(next,time){
      weather=next;stale=null;many=32;keeps=1
      Object.assign(core.near,{time,centre:[NaN,NaN]})
    },
    // Without "all" a place far from the eye counts as open air.
    at(x,altitude,z,all=true){
      const set=all?about(x,z):known()
      return set.knows(x,z)?set.at(x,altitude,z):{inside:-1e6,soft:0,water:0}
    },
    column:(x,z,from)=>about(x,z).column(x,z,from),
    rains:(x,z,from)=>about(x,z).rains(x,z,from),
    nearness:(x,altitude,z,out)=>known().nearness(x,altitude,z,out),
    cells:(weather,time)=>core.cells(weather,time),
    // How much of each part of a weather a place has.
    shares:(weather,time,x,z)=>core.shares(weather,time,x,z),
    // The land under the clouds, for all instances.
    setLand(land,datum=0){
      const chart=land&&core.chart(land,datum)
      core.setLand(chart)
      for(const {thread} of Object.values(hands))thread?.postMessage({land:chart??null})
    },
    busy:view=>hands[view].busy,stats:()=>({threads:Object.values(hands).filter(h=>h.thread).length,failed}),
    dispose(){for(const hand of Object.values(hands)){hand.thread?.terminate();hand.thread=null}}
  }
}
