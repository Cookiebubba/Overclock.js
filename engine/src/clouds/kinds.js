import {SYSTEM_KINDS} from './systems.js'

// Weather in plain words. Each kind is a set of numbers for the weather
// core. A game names one, changes a few of its numbers, or writes its own.
// Lengths in metres, times in seconds, shares from 0 to 1.
const TEMPERATURE=16
const still={
  // "rows" sets heaps in streets along the wind and lays a layer in rolls.
  // Warm air lies on a layer like a lid. "level" is how evenly it fills
  // the room under that: at 0 each of its lumps has a height of its own.
  region:16000,contrast:.55,change:2600,lean:.12,
  heap:0,spacing:1700,narrow:380,wide:2100,squat:.42,tall:1,base:1250,life:1900,rows:0,fray:.04,
  layer:0,cell:1500,thick:420,floor:1300,smooth:.3,linger:2600,load:1,level:0,
  // Storms: how many, how wide and high they usually get, how far their
  // anvils spread, how much one differs from the next (0 makes them all
  // alike), how many towers step up to them, how often they flash, and how
  // hard they blow over the land.
  storm:0,girth:6800,summit:9800,spread:1,varied:1,cascade:1,flashes:1,gusts:1,
  // How much clouds differ and gather from place to place, 0 is even.
  variety:1,
  // How far the hour of the day is followed, and clouds far above:
  // small cells at middle height and how many of them trail streaks of
  // falling ice, feathers of ice, an even veil of ice.
  daily:1,mid:0,midHeight:4300,midThick:320,fall:.35,high:.25,veil:0,highHeight:8800,
  // How hard it rains, from cloud deeper than so many metres. 1 is a good
  // shower. A storm of the usual strength does that, a giant four times it.
  rain:0,drop:230,
  // What the mountains do: how much the land counts at all, caps and plumes
  // at summits and lenses in the waves behind them, wisps on wet slopes, and
  // how closely a layer follows the valley floors.
  land:1,cap:.3,wisps:0,cling:0,
  // Torn cloud that races along under dark bases, where rain has wetted the
  // air.
  scud:0,
  // How much mist gathers on low ground before dawn, after a still night.
  dew:0,
  // How dull the air below is, per kilometre. 0.4 hides hills at 8 km.
  murk:0,
  // Degrees Celsius at the height from which the scene counts, by day. Each
  // kilometre up is 6.5 degrees colder, and rain falls there as snow.
  temperature:TEMPERATURE
}
const kind=(numbers,wind=[5,1])=>Object.freeze({...still,wind,...numbers})
export const KINDS=Object.freeze({
  clear:kind({high:.12,cap:.15,dew:.75}),
  // Fair weather: separate heaps with level bases and blue between them.
  fair:kind({heap:.62,dew:.6}),
  // Rows of small cells at middle height, a mackerel sky.
  mackerel:kind({mid:.62,high:.35,heap:.12,cap:.6,dew:.35},[6,3]),
  // Feathers of ice in front of a change of weather, and a milky sun.
  feathers:kind({high:.7,heap:.2,cap:.75,dew:.3},[9,2]),
  veiled:kind({veil:.75,high:.5,cap:.8,dew:.2},[10,3]),
  // Tall heaps that still grow, a few of them large.
  towering:kind({heap:.6,spacing:2700,narrow:700,wide:4400,squat:.8,tall:1.5,base:1350,life:2600,contrast:.8,dew:.4}),
  // Lines of heaps along a fresh wind.
  // It is the cold air behind a front.
  streets:kind({temperature:TEMPERATURE-7,heap:.8,spacing:1450,narrow:360,wide:1500,squat:.4,tall:.7,rows:1,contrast:.35,cap:.45},[11,2]),
  // A layer of rolls and lumps with gaps.
  broken:kind({temperature:TEMPERATURE-5,layer:.68,cell:1600,thick:520,floor:1350,level:.25,contrast:.6,rows:.7,murk:.02,cap:.4,wisps:.12}),
  // A closed grey layer, and one that rains.
  overcast:kind({temperature:TEMPERATURE-3,layer:1.25,cell:1900,thick:760,floor:1100,smooth:.45,level:.4,contrast:.2,rows:.5,murk:.035,cap:.2,wisps:.35}),
  rain:kind({temperature:TEMPERATURE-4,layer:1.5,cell:2300,thick:1500,floor:750,smooth:.6,contrast:.15,rain:.55,murk:.16,high:0,cap:0,wisps:.8,scud:.8},[7,2]),
  // Cloud that fills the valleys and leaves the peaks in the sun.
  sea:kind({temperature:TEMPERATURE-6,layer:1.7,cell:1500,thick:430,floor:420,smooth:.22,level:.75,contrast:.1,rows:.8,linger:4200,cap:.15},[1.2,.4]),
  // Ground mist around dawn, thin enough to walk through.
  mist:kind({temperature:TEMPERATURE-8,layer:1.3,cell:1500,thick:190,floor:-20,smooth:1,contrast:.35,load:.05,linger:3800,high:.2,murk:.03,cling:1,cap:.1,wisps:.25},[.7,.3]),
  storm:kind({storm:.9,heap:.62,spacing:3000,narrow:900,wide:4600,squat:.8,tall:1.4,base:1050,life:2400,
    layer:.56,cell:2100,thick:600,floor:1150,contrast:.7,rain:1,drop:900,murk:.05,cap:.1,wisps:.45,scud:.9},[9,3])
})
// Order of `Rules` in tools/engine/weather-core/weather.rs.
export const ORDER=['seed','region','contrast','change','windX','windZ','lean','heap','spacing','narrow','wide','squat','tall','base','life',
  'rows','fray','layer','cell','thick','floor','smooth','linger','load','level','storm','girth','summit','spread','varied','cascade','flashes','variety','speed','driftX','driftZ','heat','land','cap','wisps','cling','scud','highX','highZ']
// Changes of weather on their way over the land, four numbers each. The
// number after them says which map the weather has.
export const FRONTS=6
export const LIMITS={region:[2000,262144],contrast:[0,1],change:[60,1e6],lean:[-1,1],heap:[0,2],spacing:[700,16000],narrow:[100,8000],wide:[100,12000],
  squat:[.05,4],tall:[.05,4],base:[50,8000],life:[60,1e6],rows:[0,1],fray:[0,1],layer:[0,2],cell:[820,16000],thick:[60,4000],floor:[-500,9000],
  smooth:[0,1],linger:[60,1e6],load:[.01,1],level:[0,1],storm:[0,1.4],girth:[1000,14000],summit:[2000,12500],spread:[0,3],varied:[0,2],cascade:[0,2],flashes:[0,10],gusts:[0,3],variety:[0,2],
  daily:[0,1],mid:[0,1],midHeight:[1500,8000],midThick:[60,900],fall:[0,1],high:[0,1],veil:[0,1],highHeight:[4000,14000],rain:[0,4],drop:[50,8000],murk:[0,20],land:[0,1],cap:[0,1],wisps:[0,1],cling:[0,1],scud:[0,1],dew:[0,1],temperature:[-60,60]}

// The dials of a whole world, for every kind of weather it has. Each is 1 as
// in nature. Half of it means half as often, half as large or half as much.
// Only the temperature is in degrees, those of a fair day. Rain and the air
// behind a cold front stay as much colder than that as they were.
export const DIALS={
  storms:[0,3,(w,v)=>{w.storm*=v}],
  stormSize:[.3,2,(w,v)=>{w.girth*=v;w.summit*=.75+.25*v}],
  stormVariety:[0,2,(w,v)=>{w.varied*=v}],
  cascade:[0,2,(w,v)=>{w.cascade*=v}],
  lightning:[0,10,(w,v)=>{w.flashes*=v}],
  variety:[0,2,(w,v)=>{w.variety*=v}],
  rain:[0,3,(w,v)=>{w.rain*=v}],
  wind:[0,3,(w,v)=>{w.wind=w.wind.map(x=>Math.max(-80,Math.min(80,x*v)))}],
  gusts:[0,3,(w,v)=>{w.gusts*=v}],
  // These two are for "changing", which has fronts and systems.
  fronts:[0,3,()=>{}],
  systemSize:[.5,2,()=>{}],
  temperature:[-40,45,(w,v)=>{w.temperature+=v-TEMPERATURE}]
}
export const CLIMATE=Object.freeze({...Object.fromEntries(Object.keys(DIALS).map(k=>[k,1])),temperature:TEMPERATURE})
function climateOf(input){
  if(typeof input!=='object'||Array.isArray(input))throw RangeError('A climate is an object of dials: '+Object.keys(DIALS).join(', '))
  for(const [k,v] of Object.entries(input)){
    if(!Object.hasOwn(DIALS,k))throw RangeError('Unknown dial '+k+'. A climate has '+Object.keys(DIALS).join(', '))
    const [lo,hi]=DIALS[k]
    if(!Number.isFinite(v)||v<lo||v>hi)throw RangeError('Climate '+k+' goes from '+lo+' to '+hi)
  }
  return input
}

// Accepts a kind's name or an object with a kind and any of its numbers.
// "cover" is the usual way to ask for more or less of the same, "climate"
// turns the dials of the whole world.
export function weatherNumbers(input){
  if(typeof input==='string')input={kind:input}
  if(!input||typeof input!=='object'||Array.isArray(input))throw RangeError('Describe the weather by name or as an object')
  if(input.kind==='changing')return changing(input)
  const {kind:name='fair',cover=1,wind,climate,...own}=input
  if(!Object.hasOwn(KINDS,name))throw RangeError('Unknown weather '+name+'. Use changing, '+Object.keys(KINDS).join(', '))
  if(!Number.isFinite(cover)||cover<0||cover>2)throw RangeError('Weather cover goes from 0 to 2')
  const all={...KINDS[name],...own}
  if(wind!=null)all.wind=wind
  if(!Array.isArray(all.wind)||all.wind.length!==2||!all.wind.every(v=>Number.isFinite(v)&&Math.abs(v)<=80))throw RangeError('Wind is X and Z in metres a second')
  for(const [key,[lo,hi]] of Object.entries(LIMITS))
    if(!Number.isFinite(all[key])||all[key]<lo||all[key]>hi)throw RangeError('Weather '+key+' goes from '+lo+' to '+hi)
  for(const key of Object.keys(all))if(key!=='wind'&&!Object.hasOwn(LIMITS,key))throw RangeError('Unknown weather number '+key)
  const w={...all,kind:name,wind:[...all.wind],heap:all.heap*cover,layer:all.layer*cover,storm:all.storm*cover}
  for(const [k,v] of Object.entries(climateOf(climate??{})))DIALS[k][2](w,v)
  // No dial leads out of what the core can do.
  for(const k of ['storm','girth','summit','varied','cascade','flashes','gusts','variety','rain','temperature'])w[k]=Math.min(LIMITS[k][1],Math.max(LIMITS[k][0],w[k]))
  return w
}

// A whole world of weather: fronts, storms and fields of cloud travel over
// the map, see systems.js. One wind carries them all. "home" is the weather
// between them. A system lives for two to seven spells of so many seconds.
// Over the rain of a front lies ice, which nobody sees from below.
const ABOVE={rain:{veil:.6,high:.45},overcast:{veil:.3,high:.4}}
function changing({kind,cover=1,wind=[6,2],spell=3600,home='fair',climate,...rest}){
  const unknown=Object.keys(rest)[0]
  if(unknown)throw RangeError('Unknown number for changing weather '+unknown)
  if(!Number.isFinite(spell)||spell<300||spell>1e6)throw RangeError('A spell of weather lasts from 300 to 1000000 seconds')
  const own=k=>weatherNumbers({...(typeof k==='string'?{kind:k}:k),cover,wind,...(climate?{climate}:{})})
  if(home?.kind===kind||home===kind)throw RangeError('Changing weather needs a plain one as its home')
  const first=own(home),{fronts=1,storms=1,systemSize:size=1}=climate??{}
  return {wind:first.wind,spell,fronts,storms,size,home:first,kinds:Object.fromEntries(SYSTEM_KINDS.map(k=>[k,own({kind:k,...ABOVE[k]})]))}
}

// Winds far above keep one direction for a whole game, so the long strands
// of ice never swing round when the weather below changes. The seed turns
// them, to one of the directions in which a pattern of long streaks fits
// the repeating square: eight squares along X for a whole number along Z.
// It also says where in their patterns the ice and the small cells begin, in
// metres along and across their wind.
export function highWinds(seed){
  const n=Math.floor((seed*7919)%97*15/97)-7,l=Math.sqrt(64+n*n),[x,z]=[8/l,n/l]
  const from=(a,b)=>[a,b].map(v=>Math.floor((seed*v+v)%65521*4))
  return {mid:{speed:12,way:[x*.955336+z*.29552,z*.955336-x*.29552],from:from(40503,30011)},high:{speed:24,way:[x,z],from:from(52711,48271)}}
}
// What decides which cloud stands where. Between two weathers that agree
// in these, the same clouds only grow or shrink.
const PLACES=['region','change','spacing','life','rows','cell','linger']
export const alike=(a,b)=>a.spell||b.spell?a.spell===b.spell&&alike(a.home,b.home):PLACES.every(k=>a[k]===b[k])
export function between(a,b,s){
  const out={...a,wind:a.wind.map((v,i)=>v+(b.wind[i]-v)*s)}
  if(!a.spell)for(const k of Object.keys(LIMITS))out[k]=a[k]+(b[k]-a[k])*s
  else{
    for(const k of ['fronts','storms','size'])out[k]=a[k]+(b[k]-a[k])*s
    out.home=between(a.home,b.home,s)
    out.kinds=Object.fromEntries(Object.keys(a.kinds).map(k=>[k,between(a.kinds[k],b.kinds[k],s)]))
  }
  return out
}
// The numbers as the core wants them, faded for a change of weather. Each
// front is how far it has come, its way along X and Z, and 1 if it brings
// this weather or -1 if it ends it. "map" is the number of the map that says
// where this weather is, 0 for one that is everywhere.
export function coreRules(w,seed,share=1,drift=[0,0],fronts=[],map=0){
  const speed=Math.sqrt(w.wind[0]**2+w.wind[1]**2),[highX,highZ]=highWinds(seed).high.way
  const v={heat:.6,...w,seed,speed,highX,highZ,driftX:drift[0],driftZ:drift[1],cap:w.cap*share,wisps:w.wisps*share,windX:speed?w.wind[0]/speed:1,windZ:speed?w.wind[1]/speed:0,heap:w.heap*share,layer:w.layer*share,storm:w.storm*share}
  const out=new Float32Array(ORDER.length+FRONTS*4+1)
  out.set(ORDER.map(k=>v[k]))
  fronts.forEach((f,i)=>out.set(f,ORDER.length+i*4))
  out[ORDER.length+FRONTS*4]=map
  return out
}
