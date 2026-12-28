import {GRID} from './space-wgsl.js'

// Weather systems that move over a large map: fronts with a wall of storms,
// rain that a warm wind brings, groups of storms, fields of one kind of
// cloud and clear air between them. Each is a plain function of the seed
// and the shared time, so nobody has to know what was before, and every
// machine finds the same ones: only + - * / and square roots are used here.
//
// A system lives on the square that drifts with the wind, and moves on it.
// It is a few bands of weather side by side. The core paints them into maps
// that say how much of each kind of weather a place has.
const KM=1000,TILE=GRID.tile
// Numbers of one stroke, in the order of `Stroke` in weather.rs.
export const STROKE=16
const clamp=v=>Math.max(0,Math.min(1,v))
const ease=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t)}
const lerp=([a,b],t)=>a+(b-a)*t
const home=v=>v-TILE*Math.floor(v/TILE)
export const nearest=v=>v-TILE*Math.round(v/TILE)
function unit(x,z){const l=Math.sqrt(x*x+z*z);return l>1e-6?[x/l,z/l]:[1,0]}

// A stream of numbers from 0 to 1 that belongs to one place in the list and
// one turn of it.
function chance(seed,slot,turn){
  let h=Math.imul(seed+1,0x9e3779b1)^Math.imul(slot+7,0x85ebca6b)^Math.imul(turn+11,0xc2b2ae35)
  return ()=>{
    h=(h+0x9e3779b9)|0
    let x=h^h>>>16
    x=Math.imul(x,0x7feb352d);x^=x>>>15;x=Math.imul(x,0x846ca68b)
    return ((x^x>>>16)>>>8)/16777216
  }
}

// What each sort of system is made of. A band is a kind of weather, from
// where to where it reaches, and over how many kilometres it comes in. In a
// front they count from its line, and what lies ahead is positive. In a round
// one they count from its rim inwards. Later bands cover the ones before.
//
// long: from the middle to the end. bow: how far the middle runs ahead.
// speed: metres a second on top of the wind.
//
// No edge is straight. The core bends them all by a slow pattern of the air.
const AHEAD=1e3
const SORTS={
  // Cold air pushes under warm air: ice first, then towers, a wall of storms,
  // rain behind it, and a sky that breaks up and clears.
  cold:{front:true,long:[84,126],bow:[12,30],speed:[5,10],
    bands:({after})=>[['feathers',12,76,18],['towering',7,44,13],[after,-108,-60,18],['broken',-74,-33,14],['rain',-43,-4,10],['storm',-13,13,6,1]]},
  // Warm air glides up over cold air: a veil that thickens and sinks, and
  // steady rain.
  warm:{front:true,long:[78,118],bow:[-18,12],speed:[2,5],
    bands:()=>[['feathers',42,104,22],['veiled',25,63,18],['overcast',-2,35,13],['rain',-35,4,11],['broken',-68,-29,15]]},
  // Storms that have grown together on a hot afternoon, with their ice in
  // the wind far above.
  cluster:{long:[22,40],round:[.6,1],speed:[0,4],
    bands:()=>[['feathers',-16,AHEAD,16,0,24],['towering',-15,AHEAD,10],['storm',1,AHEAD,8,.9]]},
  field:{long:[44,88],round:[.5,1],speed:[0,2],bands:({kind})=>[[kind,0,AHEAD,18]]},
  // Rain and grey cloud round the middle of a low. Both its fronts begin here.
  low:{long:[40,58],round:[.8,1],speed:[4,8],spiral:true,bands:()=>[['feathers',-32,AHEAD,22],['broken',-20,AHEAD,16],['overcast',-7,AHEAD,13],['rain',5,AHEAD,11]]}
}
// What a field may be, and how often. "null" is the weather of the world.
const FIELDS=[['clear',2.4],['mackerel',1.1],['streets',1.1],['broken',1.3],['overcast',.7],['towering',.9],['feathers',.6],['veiled',.4],[null,1]]
const FIELD_SUM=FIELDS.reduce((s,[,w])=>s+w,0)
const AFTER=['clear','streets','fair','clear']
// Every kind that a system may bring.
export const SYSTEM_KINDS=['clear','fair','mackerel','feathers','veiled','towering','streets','broken','overcast','rain','storm']

// The places in the list. Each holds one system after another, and some of
// them stay empty: "there" is how often one is not. "pace" is how long one
// lasts, in spells.
const SLOTS=[
  ...[0,1,2,3,4].map(i=>({sort:'field',i,there:1,pace:[4,7]})),
  ...[0,1,2].map(i=>({sort:'cluster',i,there:.62,pace:[2,3.4]})),
  ...[['cold',.42],['warm',.3],['cold',.26],['low',.32]].map(([sort,there],i)=>({sort,i,there,pace:[4,6.4],front:true}))
]

// The systems at a time. "wind" is the way that weather travels, "above"
// that of the wind far above, both as shares along X and Z. "story" comes
// from changing() in kinds.js: how long a spell is, how many fronts and
// groups of storms there are, and how large everything is.
export function systemsAt({spell,fronts=1,storms=1,size=1},seed,time,wind,above=wind){
  const out=[]
  SLOTS.forEach(({sort,i,there:p,pace,front:turned=false},slot)=>{
    const dial=turned?fronts:sort==='cluster'?storms:1,there=p*dial/(1+p*(dial-1))
    const fixed=chance(seed,slot,-1),lasts=spell*lerp(pace,fixed()),clock=time/lasts+fixed(),turn=Math.floor(clock),b=clock-turn
    const c=chance(seed,slot,turn),rare=c()
    if(rare>=there)return
    // While somebody turns the dial, no front is there all at once.
    const much=ease(0,.2,b)*(1-ease(.76,1,b))*ease(0,.05,there-rare)
    let kind=null
    const pick=c()
    if(sort==='field'){
      let s=pick*FIELD_SUM
      kind=FIELDS.find(([,w])=>(s-=w)<0)?.[0]??null
      if(!kind)return
    }
    const {long,round,bow=[0,0],speed}=SORTS[sort]
    // They are spread over the square so that few lie on top of each other.
    const spread=(k,q)=>{const v=(i+1)*k+q+.34*(c()-.5);return (v-Math.floor(v))*TILE}
    const x0=spread(.7548777,fixed()),z0=spread(.5698403,fixed())
    // A front goes about where the wind goes.
    const aside=(turned?1.1:3)*(c()-.5),way=unit(wind[0]-wind[1]*aside,wind[1]+wind[0]*aside)
    const along=lerp(long,c())*KM*size,across=round?along*lerp(round,c()):0,v=lerp(speed,c()),gone=v*(b-.5)*lasts
    const after=AFTER[Math.floor(c()*AFTER.length)]
    const x=x0+way[0]*gone,z=z0+way[1]*gone
    // No system is so large that it meets itself behind the square's edge.
    const put=(name,x,z,way,along,across,bow)=>{
      const {front=false,spiral,bands}=SORTS[name]
      out.push({name,...kind?{kind}:{},x:home(x),z:home(z),way,speed:v,front,...spiral?{spiral}:{},long:Math.min(along,.48*TILE),wide:Math.min(across,.48*TILE),bow,much,age:b,lasts,
        bands:bands({kind,after}).map(([kind,from,to,soft,wall=0,off=0])=>({kind,from:from*KM*size,to:to*KM*size,soft:soft*KM*Math.min(1.4,size),wall,
          x:above[0]*off*KM*size,z:above[1]*off*KM*size}))})
    }
    if(sort==='low'){
      // Its warm front runs on ahead and to the right, its cold front trails
      // to the right and behind, and warm air lies between the two.
      const arm=(name,[a,r],long,bow)=>{
        const e=unit(way[0]*a-way[1]*r,way[1]*a+way[0]*r),l=long*KM*size
        put(name,x+e[0]*l,z+e[1]*l,[e[1],-e[0]],l,0,bow*KM*Math.min(size,1.3))
      }
      arm('warm',[.86,.5],lerp([56,74],c()),lerp([-6,14],c()))
      arm('cold',[-.34,.94],lerp([62,86],c()),lerp([14,30],c()))
    }
    // For a round one "bow" says how ragged its rim is.
    put(sort,x,z,way,along,across,round?1:lerp(bow,c())*KM*Math.min(size,1.3))
  })
  return out
}

// The stroke of a weather that a game has placed. It covers all others.
export function placedStroke({x,z,radius,from,over,away=over,lasts,stays},map,time,drift){
  const t=time-from,much=(over?ease(0,over,t):t>=0?1:0)*(away?1-ease(lasts-away,lasts,t):t<lasts?1:0),[dx,dz]=stays?drift:[0,0]
  return [map,0,map,1,home(x-dx),home(z-dz),1,0,radius,radius,Math.min(1,radius/70000),0,AHEAD*KM,Math.max(4000,Math.min(18000,radius*.5)),much,0]
}

// The storms of a weather that a game has placed. One stands where the game
// wants it: grown when the weather has come, dying when it goes. What lasts
// longer than a storm lives has several, and the next one rises beside the
// last before that tires. "whole" and "fade" are what was planned before
// somebody lifted the weather early.
export const STORMS=['low','tower','family','line','giant']
const LIVES=9000,NEXT=3600,RISES=2400
export function placedStorms({id,x,z,from,over,away=over,lasts,stays,whole=lasts,fade=away,build,look=id},map,time,drift){
  const t=time-from,[dx,dz]=stays?drift:[0,0],latest=whole>LIVES?Math.floor(t/NEXT):0,out=[]
  if(!(t>=0&&t<lasts))return out
  for(let k=Math.max(0,latest-2);k<=latest;k++){
    const gone=t-k*NEXT,plan=Math.min(LIVES,whole-k*NEXT),end=Math.min(plan,lasts-k*NEXT)
    // Nobody misses one that would only just have grown.
    if(k&&plan<2*RISES||!(gone<end))continue
    const rise=Math.min(k?RISES:over,.5*plan),sink=Math.min(plan+k*NEXT===whole?fade:RISES,.5*plan),last=end<plan?away:sink
    const at=s=>s<rise?.3*s/rise:.3+.42*clamp((s-rise)/Math.max(1,plan-rise-sink)),tired=Math.max(0,end-last),old=at(Math.min(gone,tired))
    const age=gone>tired?old+(1-old)*(gone-tired)/(end-tired):old
    if(age>0)out.push(map,0,0,3,home(x-dx),home(z-dz),1,0,age,gone,build?STORMS.indexOf(build):-1,look,k%65536,0,1,0)
  }
  return out
}

// The strokes of some systems, as numbers for the core. "place" says which
// map belongs to a kind, "first" and "end" which maps share the sky.
export function strokesOf(systems,place,first,end,out=[]){
  for(const s of systems)for(const b of s.bands){
    const map=place(b.kind)
    if(map==null||!(s.much>.002))continue
    out.push(map,first,end,s.front?0:s.spiral?2:1,home(s.x+b.x),home(s.z+b.z),s.way[0],s.way[1],s.long,s.wide,s.bow,b.from,b.to,b.soft,s.much,b.wall)
  }
  return out
}
