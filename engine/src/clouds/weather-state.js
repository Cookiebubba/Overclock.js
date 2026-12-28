import {CLIMATE,weatherNumbers,coreRules,highWinds,alike,between,FRONTS,ORDER} from './kinds.js'
import {placedStorms,placedStroke,STORMS,strokesOf,systemsAt} from './systems.js'
import {GRID} from './space-wgsl.js'

// The weather every player shares: what it is now, what it is turning
// into and since when, on the clock the game shares anyway. It holds a
// few numbers, never clouds. Give two machines the same state, time and
// hour and they compute the same sky, whatever their frame rates.
//
// What a weather has besides its clouds in the volumes, its "extras": ice
// in feathers, an even veil, small cells at middle height, how many of them
// trail ice, rain, from how deep a cloud it falls, dull air, and how warm it
// is. How deep is
// kept as a square root and by its share of the rain, so that a map of
// several weathers can hold it in a byte.
//
// A layer rains evenly. Storms rain as hard as each of them is strong, only
// under themselves, see wind.js. For them the number says how hard one of the
// usual strength does.
const TILE=GRID.tile,DEEP=8000
export const EXTRAS=8,RAIN=4,FROM=5,STORM=ORDER.indexOf('storm')
const extrasOf=(w,s)=>[w.high*s,w.veil*s,w.mid*s,w.fall*s,w.rain*s,w.rain*s*Math.sqrt(w.drop/DEEP),w.murk*s,w.temperature*s]
// The sum of all parts at a place, where each has its share there, and
// "pours", how hard storms rain on it.
export function extrasAt({parts,extras,bases},shares=null,pours=0){
  const sum=new Array(EXTRAS).fill(0)
  let base=1e9,much=0,deepest=0
  bases.forEach((b,i)=>{
    const s=shares?.[i]??1,storm=parts[i][STORM]>0
    for(let k=0;k<EXTRAS;k++)if(!storm||k!==RAIN&&k!==FROM)sum[k]+=s*extras[i*EXTRAS+k]
    if(storm){much+=extras[i*EXTRAS+RAIN];deepest+=extras[i*EXTRAS+FROM]}
    if(s>.12)base=Math.min(base,b)
  })
  if(much>0){sum[RAIN]+=pours;sum[FROM]+=pours*deepest/much}
  const [high,veil,mid,fall,rain,deep,murk,temperature]=sum
  return {high,veil,mid,fall,rain,drop:rain>1e-6?(deep/rain)**2*DEEP:400,murk,temperature,base}
}
// The state keeps what is over for so many seconds, see "forget".
export const REMEMBERS=21600
// A change that takes less than this many seconds is no front.
const SOON=120
const clamp=v=>Math.max(0,Math.min(1,v))
const smooth=v=>{const t=clamp(v);return t*t*(3-2*t)}
const wrap=v=>v-TILE*Math.floor(v/TILE)

// Sunlight warms the land and the warm land feeds heaped clouds. They grow
// through the morning, are tallest in the early afternoon and collapse in
// the evening. Layers do the reverse and are thickest around dawn.
export function warmth(hour){
  // A cosine without the library's, so that all machines agree.
  let x=((hour-14.2)/24)%1
  x=Math.abs(x-Math.round(x))
  const c=x<.25?1-19.6*x*x+58*x**4:-(1-19.6*(.5-x)**2+58*(.5-x)**4)
  return smooth((c+.18)/1.02)
}
// Mist on low ground: it thickens from midnight to dawn and is gone when
// the sun has warmed the valley.
export function dawn(hour){
  const h=((hour%24)+24)%24
  return smooth((h-.5)/4.5)*(1-smooth((h-6.6)/2.6))
}
const mist=weatherNumbers('mist')
export function dayWeather(w,hour){
  if(hour==null||!w.daily)return w
  const heat=warmth(hour),k=w.daily
  const by=(a,b)=>1+k*(a+(b-a)*heat-1)
  return {...w,heat,heap:w.heap*by(.12,1.12),tall:w.tall*by(.55,1.12),squat:w.squat*by(.7,1.05),wide:w.wide*by(.7,1.05),
    // Low mist burns off when the land has warmed, high layers only thin.
    base:w.base+k*(heat-.6)*320,temperature:w.temperature+k*(heat-.6)*8,layer:Math.max(0,w.layer)*Math.max(0,w.floor<300?1+k*(1.1-1.75*heat-1):by(1.22,.86)),storm:w.storm*by(.7,1)}
}

// The numbers of a weather that a game places. Where the world has no storms
// by its dial, the one that the game calls for comes all the same, alone.
function placed(weather){
  const n=weatherNumbers(weather)
  if(!n.spell&&!(n.storm>0)&&weatherNumbers({...weather,climate:undefined}).storm>0)n.storm=1e-6
  return n
}

export function weatherState(input='fair',{seed=1}={}){
  if(!Number.isSafeInteger(seed)||seed<0||seed>0xffffff)throw RangeError('A weather seed is a whole number up to 16777215')
  // One weather holds from the start. Each change begins at a time and
  // takes a while. drift is where the wind had carried the sky by "since".
  let state={seed,since:0,drift:[0,0],steps:[{at:0,over:0,weather:copy(input)}]}
  let numbers=[weatherNumbers(input)],own=[]
  let upper=highWinds(seed),changes=0,before=null
  // What was set since "sudden" was last asked: when it begins, and how long
  // it takes.
  let news=[]
  function copy(v){return typeof v==='string'?v:JSON.parse(JSON.stringify(v))}
  // Change the weather at a shared time, over so many seconds. It comes
  // "from" where the wind comes from, or "everywhere" at once. Several
  // changes may be planned ahead. With "now" the state forgets what has been
  // over for hours at that shared time. The land may still be wet from what
  // came after that, see ground.js.
  function set(next,{at=0,over=600,from='wind',now=null}={}){
    if(!Number.isFinite(at)||!Number.isFinite(over)||over<0)throw RangeError('A change of weather needs a time and a duration in seconds')
    if(from!=='wind'&&from!=='everywhere')throw RangeError('Weather comes from the wind or from everywhere')
    // The dials of the world stay as they are unless this turns them.
    const dials=climate()
    if(dials&&next?.climate==null)next={...(typeof next==='string'?{kind:next}:next),climate:dials}
    const n=weatherNumbers(next)
    if(at<state.steps.at(-1).at)throw RangeError('This change begins before the last one')
    if(now!=null)forget(now)
    state={...state,steps:[...state.steps,{at,over,weather:copy(next),...(from==='wind'?{}:{from})}]}
    numbers.push(n);changes++;news.push([at,over])
  }
  // Weather over one part of the land: a storm for a battle, clear air
  // over a town. "at" is its middle in the world, "radius" where it is half
  // of what there is. It comes and goes over so many seconds and moves with
  // the wind, or "stays" over its place. Returns a number to end it with.
  // One with storms has one in its middle. "build" names its sort and "look"
  // is any whole number for its details, both are up to chance otherwise.
  function place(next,{at,radius=20000,from=0,over=600,lasts=3600,stays=false,build=null,look=null,now=null}={}){
    if(!Array.isArray(at)||at.length!==2||!at.every(Number.isFinite))throw RangeError('Weather is placed at X and Z in metres')
    if(!Number.isFinite(radius)||radius<4000||radius>TILE*.45)throw RangeError('Placed weather reaches from 4000 to '+Math.floor(TILE*.45)+' metres')
    if(![from,over,lasts].every(Number.isFinite)||over<0||lasts<=0)throw RangeError('Placed weather needs a time, how long it takes to come, and how long it lasts')
    if(now!=null)forget(now)
    if((state.placed??[]).filter(p=>now==null||p.from+p.lasts>now).length>=8)throw RangeError('No more than eight weathers can be placed at a time')
    const dials=climate(),weather={...(typeof next==='string'?{kind:next}:copy(next))}
    if(dials&&weather.climate==null)weather.climate=dials
    const n=placed(weather)
    if(n.spell)throw RangeError('Changing weather cannot be placed, only one kind')
    if(build!=null&&!(STORMS.includes(build)&&n.storm>0))throw RangeError('A placed storm is a '+STORMS.join(', '))
    if(look!=null&&!(Number.isSafeInteger(look)&&look>=0&&look<=0xffffff))throw RangeError('The look of a storm is a whole number up to 16777215')
    const [dx,dz]=stays?[0,0]:path(from),id=(state.last??0)+1
    state={...state,last:id,placed:[...state.placed??[],{id,weather,x:stays?at[0]:wrap(at[0]-dx),z:stays?at[1]:wrap(at[1]-dz),radius,from,over,away:over,lasts,stays:!!stays,...(build!=null&&{build}),...(look!=null&&{look})}]}
    own=[...own,n];changes++;news.push([from,over])
    return id
  }
  // Ends one of them from a time on, over so many seconds.
  function lift(id,{at=0,over=600}={}){
    const k=(state.placed??[]).findIndex(p=>p.id===id)
    if(k<0)return false
    const p=state.placed[k],lasts=Math.max(0,at+over-p.from)
    // One that ends by itself before that goes on doing so.
    if(lasts<p.lasts){state={...state,placed:state.placed.map((q,i)=>i===k?{...q,lasts,away:over,whole:q.whole??q.lasts,fade:q.fade??q.away}:q)};changes++;news.push([at,over])}
    return true
  }
  // The dials of the world as they were last set, null if nobody did.
  const climate=()=>state.steps.at(-1).weather?.climate??null
  // Turn some of them. The weather stays what it is and follows everywhere
  // at once, over so many seconds.
  function setClimate(dials,options={}){
    const last=state.steps.at(-1).weather
    set({...(typeof last==='string'?{kind:last}:last),climate:{...climate(),...dials}},{from:'everywhere',...options})
  }
  // What is left stays small, however often a game changes its weather.
  function forget(now){
    prune(now-REMEMBERS)
    if(state.steps.length>24)prune(Math.min(now,state.steps.at(-24).at))
    const over=(state.placed??[]).filter(p=>p.from+p.lasts<=now)
    if(over.length>8)prune(now-REMEMBERS,new Set(over.slice(0,-8)))
  }
  // Drop what no longer shows at a time and keep how far the sky has gone.
  function prune(time,these=new Set()){
    if(state.placed?.some(p=>p.from+p.lasts<=time||these.has(p))){
      const left=state.placed.map(p=>p.from+p.lasts>time&&!these.has(p))
      own=own.filter((_,i)=>left[i])
      state={...state,placed:state.placed.filter((_,i)=>left[i])}
    }
    const {steps}=state
    let k=steps.length-1
    while(k>0&&!(time>=steps[k].at+steps[k].over))k--
    if(k<1)return
    const [x,z]=path(steps[k].at+steps[k].over)
    state={...state,since:steps[k].at+steps[k].over,drift:[x,z],steps:[{at:steps[k].at+steps[k].over,over:0,weather:steps[k].weather},...steps.slice(k+1)]}
    numbers=numbers.slice(k)
  }
  // Which weathers show at a time. The newest covers the older ones.
  // "share" is how much of the whole sky a weather has. A change is a front
  // that goes over the land with its wind, and the core knows how far it
  // has come at each place. Only what changes everywhere at once is "flat".
  function showing(changes,time){
    const steps=[]
    for(const {own,at,over,from} of changes){
      const done=!steps.length||time>=at+over?1:time<=at?0:(time-at)/over,last=steps.at(-1)
      if(done<=0)break
      // More of the same, or another wind: the clouds that are there stay.
      if(done<1&&alike(last.own,own))last.own=between(last.own,own,smooth(done))
      else steps.push({own,done,flat:over<SOON||from==='everywhere'})
    }
    const out=[],later=[]
    let share=1,flat=1
    for(let i=steps.length-1;i>=0;i--){
      const {own,done,flat:even}=steps[i],s=smooth(done),front=[done,...way(own.wind)]
      out.unshift({own,share:share*s,flat:even?flat*s:flat,fronts:even||done>=1?[...later]:[[...front,1],...later]})
      if(done>=1)break
      share*=1-s
      if(even)flat*=1-s
      else later.push([...front,-1])
    }
    return out
  }
  // The way of a wind as shares along X and Z. In a calm the wind far above
  // brings the weather.
  function way([x,z]){
    if(Math.abs(x)+Math.abs(z)<.5)[x,z]=upper.high.way
    const l=Math.abs(x)+Math.abs(z)
    return [x/l,z/l]
  }
  // The wind turns evenly from one weather to the next. Its path is the
  // exact integral, so skipping time or replaying it ends at one place.
  const path=time=>wind(time).drift
  function wind(time){
    let [x,z]=state.drift,t=state.since,wind=numbers[0].wind
    for(let i=1;i<numbers.length;i++){
      const {at,over}=state.steps[i],begin=Math.max(t,Math.min(at,time))
      x+=wind[0]*(begin-t);z+=wind[1]*(begin-t);t=begin
      if(time<=at)break
      const next=numbers[i].wind,stop=Math.min(time,at+over,state.steps[i+1]?.at??Infinity),f=over?(stop-at)/over:1
      const now=wind.map((v,k)=>v+(next[k]-v)*f)
      if(over){x+=(wind[0]+now[0])*.5*(stop-t);z+=(wind[1]+now[1])*.5*(stop-t);t=Math.max(t,stop)}
      wind=now
    }
    return {velocity:[...wind],drift:[x+wind[0]*(time-t),z+wind[1]*(time-t)]}
  }
  // The systems that travel over a changing world at a time, in world
  // metres, for a game's map of the weather. See systems.js.
  function systems(time){
    const [dx,dz]=path(time),out=[]
    for(const o of showing(state.steps.map((s,i)=>({...s,own:numbers[i]})),time)){
      if(!o.own.spell)continue
      for(const {bands,...s} of systemsAt(o.own,state.seed,time,way(o.own.wind),upper.high.way))
        out.push({...s,x:s.x+dx,z:s.z+dz,much:s.much*o.share,bands:bands.map(({kind,from,to})=>({kind,from,to}))})
    }
    return out
  }
  // Everything the drawing and the core need for one moment: a part for
  // each weather that is somewhere in the sky. One that is not everywhere
  // has a map, painted by the core from the strokes of its systems.
  function at(time,hour=null){
    const drift=path(time).map(wrap),strokes=[],start=[],all=[],parts=[],extras=[],varied=[],bases=[],names=[],evens=[]
    const here=(state.placed??[]).map((p,i)=>({p,own:own[i]})).filter(({p})=>time>=p.from&&time<p.from+p.lasts)
    for(const o of showing(state.steps.map((s,i)=>({...s,own:numbers[i]})),time)){
      if(o.share<=1e-4)continue
      if(!o.own.spell){all.push({...o,map:here.length?start.push(1):0});continue}
      // The home of all others holds the sky, until the systems cover it.
      const first=start.length,maps=new Map(),found=systemsAt(o.own,state.seed,time,way(o.own.wind),upper.high.way)
      all.push({...o,own:o.own.home,map:start.push(1)})
      for(const s of found)for(const {kind} of s.bands){
        if(!(s.much>.002)||maps.has(kind))continue
        maps.set(kind,start.length)
        all.push({...o,own:o.own.kinds[kind],share:0,map:start.push(0)})
      }
      strokesOf(found,k=>maps.get(k),first,start.length,strokes)
    }
    const mix={wind:[0,0],gusts:0,high:0,mid:0,veil:0,rain:0,drop:0,murk:0,midHeight:0,midThick:0,fall:0,highHeight:0}
    let base=1e9,total=0
    for(const {own,share:s} of all){
      mix.wind=mix.wind.map((v,k)=>v+s*own.wind[k])
      mix.gusts+=s*own.gusts
      total+=s
    }
    for(const {p,own} of here){
      const map=start.length
      start.push(0)
      strokes.push(...placedStroke(p,map,time,drift),...(own.storm>0?placedStorms(p,map,time,drift):[]))
      // They go where the wind of the world goes.
      all.push({own:{...own,wind:mix.wind},share:0,flat:1,fronts:[],map:map+1})
    }
    const put=(name,w,even,fronts,map,s,own)=>{
      names.push(name);evens.push(even)
      parts.push(coreRules(w,state.seed,even,drift,fronts,map))
      extras.push(...s)
      varied.push(map>0||fronts.length>0)
      bases.push(own)
    }
    for(const {own,share:s,flat,fronts:every,map} of all){
      const w=dayWeather(own,hour),fronts=every.slice(0,FRONTS)
      // More changes at one time than the core can follow go evenly.
      let even=flat
      for(const [done,,,brings] of every.slice(FRONTS))even*=brings>0?smooth(done):1-smooth(done)
      const low=Math.min(w.heap>0||w.storm>0?w.base:1e9,w.layer>0?w.floor:1e9)
      put(own.kind,w,even,fronts,map,extrasOf(w,even),low)
      const dew=hour==null?0:w.dew*dawn(hour)
      if((s||1)*dew>.02)put('mist',{...dayWeather(mist,hour),wind:w.wind},even*dew,fronts,map,[0,0,0,0,0,0,even*dew*mist.murk,0],1e9)
      if(!s)continue
      base=Math.min(base,low)
      for(const k of ['high','mid','veil','rain','drop','murk','midHeight','midThick','fall','highHeight'])mix[k]+=s*w[k]
      mix.murk+=s*dew*mist.murk
    }
    return {names,evens,parts,extras:Float32Array.from(extras),varied,bases,systems:start.length?{strokes:Float32Array.from(strokes),start:Float32Array.from(start)}:null,
      base:base>8e8?all[0].own.base:base,drift,...mix,aloft:[upper.mid,upper.high].map(({speed,from})=>[speed*time+from[0],from[1]]),breeze:[...upper.high.way,...upper.mid.way],total,rush:Math.min(6,rush(time)),life:rush(time)}
  }
  // How many times faster than by themselves the clouds grow and fade at a
  // time, because somebody gave a change little time. A tower takes half an
  // hour to rise. In a front that needs so many seconds from one horizon to
  // the other each cloud has a third of them. "rush" is how much sooner they
  // are drawn anew, which has a limit, and "life" is the number itself.
  function rush(time){
    let least=Infinity
    state.steps.forEach((s,i)=>{if(i&&time>s.at&&time<s.at+s.over)least=Math.min(least,s.over*(s.from==='everywhere'||s.over<SOON?.6:.35))})
    for(const {from,over,lasts,away} of state.placed??[])
      for(const [t,takes] of [[time-from,over],[from+lasts-time,away]])if(t>0&&t<takes)least=Math.min(least,takes)
    return Math.max(1,1500/least)
  }
  // The moment that a sky shows which stands still: all that has begun by a
  // shared time has come. "over" is how long the last of it takes.
  function settled(time,first=0){
    let at=first,over=0
    const later=(t,o)=>{if(t>at){at=t;over=o}}
    for(const s of state.steps)if(s.at<=time)later(s.at+s.over,s.over)
    for(const {from,over:o,lasts,away} of state.placed??[]){
      if(from<=time)later(from+Math.min(o,lasts),o)
      if(from+lasts-away<=time)later(from+lasts,away)
    }
    return {time:at,over}
  }
  // Whether the sky at a shared time is not what it was a moment ago: a
  // change that takes less than half a second has come since "from", or was
  // set since anybody asked, or one that was set now had begun long before,
  // or another state was put in that differs.
  function sudden(from,to,anew=false){
    const old=before,comes=(at,over)=>over<.5&&at<=to&&(at>from||anew&&at>from-1)
    const late=news.some(([at,over])=>smooth((to-at)/Math.max(over,.5))>.1)
    before=null;news=[]
    if(late)return true
    if(old&&JSON.stringify(old)!==JSON.stringify(state)){
      const other=weatherState('clear')
      other.setState(old)
      if(other.hash(to)!==hash(to))return true
    }
    return state.steps.some((s,i)=>i>0&&comes(s.at,s.over))||(state.placed??[]).some(p=>comes(p.from,p.over)||comes(p.from+p.lasts-p.away,p.away))
  }
  const getState=()=>JSON.parse(JSON.stringify(state))
  function setState(next){
    if(!next||!Array.isArray(next.steps)||!next.steps.length||!Number.isSafeInteger(next.seed))throw RangeError('Not a weather state')
    const n=next.steps.map(s=>weatherNumbers(s.weather)),p=(next.placed??[]).map(s=>placed(s.weather))
    before??=state;changes++
    state=JSON.parse(JSON.stringify(next));numbers=n;own=p;upper=highWinds(state.seed)
  }
  // One number to compare between machines, for a shared time. It does not
  // matter which of them has already forgotten the past.
  function hash(time=0){
    const other=weatherState('clear')
    other.setState(state);other.prune(time)
    let h=2166136261
    for(const c of JSON.stringify(other.getState()))h=Math.imul(h^c.charCodeAt(0),16777619)>>>0
    return h
  }
  // "changes" counts everything that was set, for whoever keeps a result.
  // wind(time): {velocity, drift}, metres a second and metres since the start.
  return {set,setClimate,place,lift,systems,drift:time=>path(time).map(wrap),get climate(){return {...CLIMATE,...climate()}},at,prune,settled,sudden,wind,getState,setState,hash,get changes(){return changes},get seed(){return state.seed},get current(){return copy(state.steps.at(-1).weather)}}
}

function roof(v){
  if(v!=null&&typeof v!=='function')throw RangeError('Roofs are a function of x and z that gives a height or null')
  return v
}
// input: a kind of weather, an object with its numbers, or a weatherState
// that a game keeps and shares. settings.quality and seed are optional.
// {picture} asks for a saved sky instead, see sky-picture.js.
export function cloudRequest(input){
  if(input==null||input==='off'||input===false)return null
  if(input?.picture!=null){
    const {picture,turn=0,gain=null,sun=null,quality,raindrops,roofs,terrain,...rest}=input,[other]=Object.keys(rest)
    if(other)throw RangeError(`A sky picture has its own weather and does not take "${other}"`)
    if(!Number.isFinite(turn)||gain!=null&&!(gain>0&&Number.isFinite(gain)))throw RangeError('A sky picture is turned by degrees, and its gain is above 0')
    if(sun!=null&&!(sun>=0&&sun<=1))throw RangeError('The sun of a sky picture reaches the land by a share from 0 to 1')
    return {picture,turn,gain,sun,quality,terrain,roofs:roof(roofs),raindrops:raindrops!=='off'&&raindrops!==false}
  }
  if(input?.set&&input?.at)return {weather:input}
  if(input==='on')input={}
  if(typeof input==='string')return {weather:weatherState(input)}
  const {seed=1,quality,weather,pace=1,start=0,forecast=[],places=[],terrain,lightning,raindrops,roofs,still,...rest}=input
  if(!Number.isFinite(pace)||pace<0||pace>1e5)throw RangeError('Weather pace goes from 0 to 100000')
  if(!Number.isFinite(start))throw RangeError('Weather starts at a number of seconds')
  const state=weather?.set?weather:weatherState(weather??(Object.keys(rest).length?rest:'fair'),{seed})
  // Changes planned from the start, at seconds of the shared time.
  for(const {weather,at,over,from} of forecast)state.set(weather,{at,over,from})
  for(const {weather,...where} of places)state.place(weather,where)
  // One picture for good, or a new one every so many seconds of the weather.
  const stands=still===true||still==='on'?Infinity:still==null||still===false||still==='off'?0:Number(still)
  if(!(stands===0||stands>=30))throw RangeError('A still sky is true, or a number of seconds from 30 on')
  return {weather:state,quality,pace,start,terrain,lightning,raindrops:raindrops!=='off'&&raindrops!==false,roofs:roof(roofs),still:stands}
}
