// A physical world that runs one tick when told to. The same file and the
// same results in a page, in a worker and on a server: nothing here knows
// about drawing, frames or clocks. A page normally takes createPhysics
// (physics.js), which runs one of these on a thread of its own.
//
//   const sim=await createSim({gravity:[0,-9.81,0]})
//   sim.add({type:'still',shape:{type:'box',size:[20,1,20]},at:[0,-.5,0],matter:'stone'})
//   const crate=sim.add({shape:{type:'box',size:.5},at:[0,3,0],matter:'wood'})
//   for(let i=0;i<60;i++)sim.step()
//   sim.get(crate).at        // [0,.25,0]
//
// People: they go where they are told, up stairs and slopes, and are stopped
// by walls, trees and rocks.
//
//   const me=sim.add({type:'walker',at:[4,0,0]})   // its feet
//   sim.walk(me,{want:[1.4,0]})                    // m/s along x and z, until told otherwise
//   sim.walking(me)          // {at, speed, standing, ground, matter, ..}
//
// What holds things together: joints.js.
//
//   const hinge=sim.join(door,null,{type:'hinge',at:[1,1,0],axis:[0,1,0],limits:[0,110]})
//
// A thing is known by one number, which is never used again for another.
// Metres, kilograms, seconds; y points up. Places are exact at any distance.
import {assemble} from './assembly.js'
import {physicsCore} from './core.js'
import {breeze,sameWind} from './air.js'
import {countOf,itemOf} from './items.js'
import {checkJoint,checkTuning,readJoint,writeJoint} from './joints.js'
import {createLedger} from './ledger.js'
import {matterTable,nameOf} from './matter.js'
import {createPages} from './pages.js'
import {along,pathOf} from './paths.js'
import {saving} from './saving.js'
import {carveReady,solid} from './carve.js'
import {coarseReady} from './coarse.js'
import {corners,reach,shapeKit,threeOf} from './shapes.js'
import {component,LARGEST,MOST,number,plain,sinCosDegrees,turnTurn,turnVector,turned,vector,spot,whole} from './turns.js'

export const SIM_DEFAULTS={
  gravity:[0,-9.81,0],
  air:1.225,      // kg/m3, how thick the air is: 0 is none, .02 as on Mars
  rate:60,        // ticks a second
  detail:8,       // small steps in a tick: more make stacks and joints stiffer
  matter:{},      // materials of the game's own, see matter.js
  pairs:[],       // [['ice','rubber',{friction:.1,bounce:0}],..] where the two together are not as each alone
  kinds:['thing','person'], // up to 64 kinds of things ..
  passes:[],      // .. and which go through each other: [['debris','person'],..]
  hit:1,          // hits slower than this are not told, m/s
  bounce:.5,      // slower than this nothing bounces, m/s
  fastest:400,    // nothing moves faster, m/s
  floor:-1000,    // whatever falls below this height is taken out of the world
  room:64         // for so many things memory is taken at once; it grows by itself
}

// What a walker can do. Its shape is an upright capsule.
export const WALKER={
  height:1.8,     // m, standing
  low:1.1,        // m, crouching
  radius:.3,      // m
  step:.4,        // m, the highest step it takes without a jump
  steep:48,       // degrees, the steepest ground it stands on
  mass:80,        // kg
  strength:600,   // N, with which it pushes loose things
  quick:25,       // m/s2, how fast it gets to the speed it is to have ..
  brake:35,       // .. and to a stop
  air:6,          // .. and either while it is in the air
  jump:1,         // m, how high
  grace:.1,       // s, so long after the ground ended a jump still counts, and so long before it lands
  weight:1,       // how much gravity has hold of it
  legs:3.5,       // swings a second of the spring in its legs: less is softer on stairs
  light:.15       // loose things below this part of its mass are kicked away, not stepped on
}
const GAIT=Object.keys(WALKER),MIND={standing:1|256,sliding:2,low:4,jumped:8,landed:16,squeezed:32,stopped:64,waits:512}

const TYPES=['still','driven','loose','walker'],ALL=0xffffffff
// The number of a thing holds its row in the world, and how often that row was
// used before.
export const ROW=0xfffff
// The flag of a thing that waits for its ground (bodyWaits in px.h).
export const WAITS=1<<20
// No history may go back further, in ticks (STAYS in forms.c).
export const LONGEST=600
// Whose a line of an outline is, by its number (ask.c).
export const LINES=['still','driven','awake','asleep','walker','feels','touch']
// What `set` can change, and its number in world.c. That knows `asleep` and
// `off` the other way round.
const SETTINGS={type:0,asleep:1,off:2,weight:3,slowing:4,slowingSpin:5,fast:6,restless:7,noAir:8,tells:9,quiet:10}
const THING={shape:1,at:1,turn:1,type:1,matter:1,friction:1,bounce:1,roll:1,density:1,mass:1,centre:1,speed:1,spin:1,weight:1,slowing:1,slowingSpin:1,restSpeed:1,
  kind:1,group:1,part:1,feels:1,tells:1,quiet:1,belt:1,blast:1,fast:1,restless:1,asleep:1,upright:1,wheel:1,noAir:1,deck:1,off:1,tag:1,path:1,name:1,look:1,key:1,origin:1,page:1,without:1,from:1}

// What of it is one number, from where on; a whole one, up to where; and three.
const NUMBERS={friction:0,bounce:0,roll:0,density:0,mass:0,slowing:0,slowingSpin:0,restSpeed:0,weight:-MOST,blast:-MOST}
const WHOLE={tag:0xffffffff,group:0x7fffffff,part:0xffff},PLACES=['at','speed','spin','centre','belt']
function checkNumbers(o){
  for(const key in NUMBERS)if(o[key]!=null)number(o[key],key,NUMBERS[key])
  for(const key in WHOLE)if(o[key]!=null)whole(o[key],key,0,WHOLE[key])
  for(const key of PLACES)if(o[key]!=null)vector(o[key],key,key==='centre'?LARGEST:MOST)
}
const typeOf=name=>{const i=TYPES.indexOf(name);return i<0?unknown('type',name,TYPES):i}
// Whether this can be the description of a thing, told in plain words if not.
export function checkThing(thing){
  const type=typeOf(thing?.type??'loose'),walks=type===3
  for(const key in thing)if(!(key in THING)&&!(walks&&key in WALKER))throw RangeError(`A ${walks?'walker':'thing'} has no "${key}". Known: ${[...Object.keys(THING),...walks?GAIT:[]].join(', ')}`)
  if(!thing.shape&&!walks&&!thing.from)throw RangeError('A thing needs a shape')
  checkNumbers(thing);nameOf(thing.matter);turned(thing.turn)
  if(thing.path){if(type!==1)throw RangeError("Only what is 'driven' goes along a path");pathOf(thing)}
  if(thing.without!=null)inPack(thing,thing.without,'without')
  return type
}

// Numbers of items or rows, of a pack that has so many.
function inPack(thing,items,name){
  const count=countOf(thing.shape)
  if(!count)throw RangeError(`Only a shape of type 'many' has parts that can be taken out of it, not one of type '${thing.shape?.type}'`)
  for(const i of items)whole(i,name,0,count-1)
}

// The same for what is to be changed of one: it is made of `thing` until now.
export function checkValues(values,thing){
  for(const key in values)if(!(key in SETTINGS)&&!['kind','group','tag','path'].includes(key))unknown('setting',key,[...Object.keys(SETTINGS),'kind','group','tag','path'])
  if('type' in values)typeOf(values.type)
  checkNumbers(values)
  if(values.path)checkThing({...thing,...values})
}

export async function createSim(options={},{bytes=null,module=null,alive=null}={}){
  for(const key of Object.keys(options))if(!(key in SIM_DEFAULTS))throw RangeError(`Physics has no setting "${key}". Known: ${Object.keys(SIM_DEFAULTS).join(', ')}`)
  const settings={...SIM_DEFAULTS,...options},{rate,detail}=settings,dt=1/rate
  if(!(rate>=10&&rate<=240))throw RangeError(`rate must be from 10 to 240 ticks a second, not ${rate}`)
  if(!(Number.isInteger(detail)&&detail>=1&&detail<=32))throw RangeError(`detail must be a whole number from 1 to 32, not ${detail}`)
  const [core]=await Promise.all([physicsCore({bytes,module,alive}),coarseReady(),carveReady()]),{x}=core
  x.px_new(...vector(settings.gravity,'gravity'),rate*detail/8,number(settings.hit,'hit',0),number(settings.bounce,'bounce',0),number(settings.fastest,'fastest',1e-3),whole(settings.room,'room',0,ROW))
  x.px_floor(settings.floor===-Infinity?-Infinity:number(settings.floor,'floor'))
  if(!(settings.air>=0&&settings.air<=2000))throw RangeError(`air is how thick it is, from 0 to 2000 kg/m3, not ${settings.air}`)
  x.px_air(settings.air)

  const table=matterTable(settings.matter),matterNames=[...table.keys()],matterIndex=new Map(matterNames.map((n,i)=>[n,i]))
  matterNames.forEach((n,i)=>{const m=table.get(n);x.px_matter(i,m.friction,m.bounce,m.soak,m.roll,m.density)})
  const matter=(name='plain')=>matterIndex.get(name)??unknown('material',name,matterNames)
  const own=(v,name)=>v==null?-1:number(v,name,0)
  for(const [a,b,{friction,bounce}={}] of settings.pairs)if(!x.px_pair(matter(a),matter(b),own(friction,'friction'),own(bounce,'bounce')))throw RangeError('No more than 255 pairs of materials')

  const kinds=[...settings.kinds],through=kinds.map(()=>[0,0])
  if(!kinds.length||kinds.length>64||new Set(kinds).size<kinds.length)throw RangeError('kinds must be 1 to 64 different names')
  const kindOf=name=>{const i=kinds.indexOf(name);return i<0?unknown('kind',name,kinds):i}
  const bit=(mask,i)=>{mask[i>>5]=(mask[i>>5]|1<<(i&31))>>>0;return mask}
  for(const [a,b] of settings.passes){bit(through[kindOf(a)],kindOf(b));bit(through[kindOf(b)],kindOf(a))}
  const bits=names=>[names].flat().reduce((mask,n)=>bit(mask,kindOf(n)),[0,0])

  const kit=shapeKit(core,matter),flaws=[]
  // What moves is convex pieces. A mesh is cut into some, and they stand in its
  // place from then on: in what is saved, and in what other players are told.
  const carving={matter,names:matterNames,table:matterNames.map(n=>table.get(n)),drawn:s=>kit.drawn(s)}
  const kept=thing=>{
    if(!thing.shape||thing.type==='still'||thing.type==='walker')return thing
    const shape=solid(thing.shape,carving,thing.matter,thing.density)
    return shape===thing.shape?thing:{...thing,shape}
  }
  const plan=x.px_plan()>>2,pen=x.px_pen()>>2,question=x.px_question()>>2,gait=x.px_gait()>>2
  // What is written there is read by these calls.
  core.area(plan*4,96,'px_body','px_walker');core.area(gait*4,GAIT.length*4,'px_walker','px_setgait');core.area(x.px_link(),184,'px_join','px_retune')
  core.area(pen*4,92,'px_box','px_ball','px_capsule','px_form','px_filter','px_walker','px_setgait');core.area(question*4,116+128*12);core.area(x.px_answer(),65536)
  // What each thing and each joint was made from, for descriptions, drawing
  // and other players. What is gone stays here for a while.
  const things=new Map(),links=new Map(),gone=[],ledger=createLedger(),spent={things:new Map(),joints:new Map()}
  let hits=null,touches=null,ends=null,ending=0,paging=null
  const watchers=new Set(),say=(name,...what)=>{for(const w of watchers)w[name]?.(...what)}
  core.brought=what=>say('recovered',what)
  // Who is there, by all that was told. null: ask the world.
  let present=null
  // What goes along a path, always in the same order, however it came here.
  let paths=null
  const onPaths=()=>paths??=[...things].filter(([ref,t])=>t.path&&x.px_state(ref)).map(([ref])=>ref).sort((a,b)=>a-b)
  const put=(ref,thing)=>{if(thing.path||things.get(ref)?.path)paths=null;ledger.set(things,ref,thing)}

  function setPen(s,thing,at,turn){
    if(s!==thing)checkNumbers(s)
    const {f32,u32,i32}=core,kind=kindOf(s.kind??thing.kind??kinds[0]),felt=(thing.type??'loose')!=='still'
    f32[pen]=s.friction??thing.friction??-1;f32[pen+1]=s.bounce??thing.bounce??-1;f32[pen+2]=s.roll??thing.roll??-1;f32[pen+3]=s.density??thing.density??-1
    u32[pen+4]=matter(nameOf(s.matter??thing.matter));u32[pen+5]=s.part??thing.part??0
    u32.set(bit([0,0],kind),pen+6);u32[pen+8]=~through[kind][0];u32[pen+9]=~through[kind][1]
    i32[pen+10]=-(s.group??thing.group??0)
    u32[pen+11]=(s.feels??thing.feels?1:0)|(felt?2:0)|(s.tells??thing.tells?4:0)|(s.quiet??thing.quiet?8:0)|(s.feels??thing.feels?16:0)
    f32.set(at,pen+12);f32.set(turn,pen+15);f32.set(vector(s.belt??thing.belt??NONE,'belt'),pen+19);f32[pen+22]=s.blast??thing.blast??1
  }

  function setGait(values){
    const g={...WALKER,...values}
    for(const key of GAIT)number(g[key],`A walker's ${key}`,0)
    if(!(g.radius>.02&&g.mass>0&&g.low>=2*g.radius&&g.height>=g.low))throw RangeError(`A walker of ${g.height} m (${g.low} m crouching) with a radius of ${g.radius} m is no upright capsule`)
    if(g.step+2*g.radius>g.low)throw RangeError(`A walker ${g.low} m high when it crouches cannot take steps of ${g.step} m: at most ${(g.low-2*g.radius).toFixed(2)} m`)
    const {f32}=core
    GAIT.forEach((key,i)=>{f32[gait+i]=key==='steep'?sinCosDegrees(g.steep)[1]:g[key]})
  }

  // The number of something new. One that was given in a time that has been
  // undone since is used up: it goes back, and the next one is asked for. It
  // stays used up for as long as anybody can go back to before that.
  function fresh(make,drop,used){
    let ref=make()>>>0
    while(used.has(ref)){drop(ref);ref=make()>>>0}
    return ref
  }
  // A path that begins now, as one that began at some time.
  const begun=thing=>thing.path?.start==='now'?{...thing,path:{...thing.path,start:-sim.tick*dt}}:thing

  // Puts a thing into the world and gives its number.
  function add(thing){
    const type=checkThing(thing),walks=type===3
    // Who only says of what it was a part is that part, where it was.
    if(!thing.shape&&!walks)thing={...sim.item(thing.from.thing,thing.from.item),...thing}
    // What goes along a path is on it from the beginning.
    thing=kept(begun(thing))
    const where=thing.path?along(thing,sim.tick*dt):thing,at=spot(where.at??NONE,'at'),turn=turned(where.turn),speed=vector(thing.speed??NONE,'speed'),spin=vector(thing.spin??NONE,'spin')
    const {f32,f64,u32,i32}=core
    f64.set(at,plan>>1);f32.set(turn,plan+6);f32.set(speed,plan+10);f32.set(spin,plan+13)
    f32[plan+16]=thing.slowing??0;f32[plan+17]=thing.slowingSpin??0;f32[plan+18]=thing.weight??1;f32[plan+19]=thing.restSpeed??.05
    i32[plan+20]=type;u32[plan+22]=thing.tag??0
    u32[plan+21]=(thing.fast?1:0)|(thing.restless?2:0)|(thing.asleep?4:0)|(thing.upright?8:0)|(thing.wheel?16:0)|(thing.noAir?32:0)|(thing.deck?64:0)|(thing.off?128:0)
    if(walks){setGait(thing);setPen({},{kind:'person',matter:'flesh',...thing},NONE,[0,0,0,1])}
    const ref=fresh(walks?x.px_walker:x.px_body,x.px_remove,spent.things)
    if(!ref)throw RangeError('This cannot be put into the world: is it full?')
    if(walks){put(ref,thing);present?.things.add(ref);say('came',ref,thing);return ref}
    try{kit.put(ref,thing.shape,(s,a,q)=>setPen(s,thing,a,q),type===0,thing.matter)}catch(e){x.px_remove(ref);throw e}
    for(const f of kit.flaws.splice(0))flaws.push({thing:ref,...f})
    const c=thing.centre?vector(thing.centre,'centre'):NONE
    // (What turns it is its weight times its size squared, and has 32 bits.)
    const mass=x.px_done(ref,thing.mass??0,thing.centre?1:0,...c)
    if(!(mass<=1e18)){x.px_remove(ref);throw RangeError(`A thing cannot weigh more than 1e18 kg: this one has ${mass}`)}
    if(thing.without?.length)miss(ref,thing.without,false)
    put(ref,thing)
    present?.things.add(ref)
    say('came',ref,thing)
    return ref
  }
  // Parts of a pack go, or come back.
  function miss(ref,items,back){
    const bits=new Uint32Array((Math.max(...items)>>5)+1)
    for(const i of items)bits[i>>5]|=1<<(i&31)
    core.lend([bits],at=>x.px_miss(ref,at,bits.length,back?1:0))
  }
  // Gives which of them did.
  function move(ref,items,back){
    check(x.px_state(ref),ref)
    const thing=things.get(ref),gone=new Set(thing.without),moved=[],{without,...next}=thing
    inPack(thing,items,'item')
    for(const i of items)if(gone.has(i)===back){if(back)gone.delete(i);else gone.add(i);moved.push(i)}
    if(!moved.length)return moved
    miss(ref,moved,back)
    if(gone.size)next.without=[...gone].sort((a,b)=>a-b)
    put(ref,next);say('took',ref,moved,back)
    return moved
  }
  // One is not there any more, and maybe nobody asked for that (fell).
  function lose(ref,fell){
    present?.things.delete(ref);gone.push([sim.tick,ref,things])
    if(things.get(ref)?.path)paths=null
    say('went',ref,...fell?[true]:[])
  }
  function part(ref,tell=true){present?.joints.delete(ref);gone.push([sim.tick,ref,links]);if(tell)say('parted',ref)}
  // The module was brought back (rescue.js), and the last ticks went another
  // way than was told. What was told to be gone stays gone, and what has gone
  // now is told.
  function amend(){
    for(const ref of [...present.things])if(!x.px_state(ref))lose(ref,true)
    for(const ref of sim.all())if(!present.things.has(ref))x.px_remove(ref)
    for(const ref of [...present.joints])if(!x.px_held(ref))part(ref)
    for(const ref of sim.joints)if(!present.joints.has(ref))x.px_unjoin(ref)
  }
  const check=(done,ref)=>{if(!done)throw RangeError(`There is no thing ${ref} that this can be done to`)}
  const place=(ref,at,turn,use)=>{
    // Whoever says only where leaves it turned as it is.
    let q=turn,p=at&&spot(at,'at')
    if(at==null||turn==null){const s=get(ref);if(!s)check(0,ref);p??=s.at;q??=s.turn}
    q=turned(q)
    check(use(...p,...q),ref)
  }

  function get(ref){
    const o=x.px_state(ref)
    if(!o)return null
    const {f32,f64,u32,i32}=core,p=o>>2
    return {at:[...f64.subarray(o>>3,(o>>3)+3)],turn:[...f32.subarray(p+6,p+10)],speed:[...f32.subarray(p+10,p+13)],spin:[...f32.subarray(p+13,p+16)],
      mass:f32[p+16],centre:[...f32.subarray(p+17,p+20)],type:TYPES[i32[p+20]],awake:!!u32[p+21],waits:!!(u32[p+23]&WAITS),tag:u32[p+22],off:!!(u32[p+23]&128)}
  }

  // Questions: `kinds` counts only those, `skip` leaves out things, `felt`
  // counts areas too that only feel.
  function ask(shape,at,way,turn,{kinds:only=null,skip=null,felt=false}={},most=1){
    const type=ASK.indexOf(shape?.type??'ray'),points=type<0?reach(corners(shape)):null
    const {f32,f64,u32,i32}=core
    f64.set(vector(at,'at'),question>>1);f32.set(turned(turn),question+6);f32.set(vector(way,'way'),question+10)
    let size=NONE
    if(type===1||type===3)number(shape.radius,'radius',0)
    if(type===1)size=[shape.radius,0,0]
    else if(type===2)size=threeOf(shape.size,'size').map(v=>v/2)
    else if(type===3)size=[shape.radius,Math.max(0,number(shape.height,'height',0)/2-shape.radius),0]
    f32.set(size,question+13)
    if(points)f32.set(points,question+29)
    u32[question+16]=u32[question+17]=ALL
    u32.set(only?bits(only):[ALL,ALL],question+18)
    for(let i=0;i<4;i++)u32[question+20+i]=(Array.isArray(skip)?skip[i]:i?0:skip)??0
    i32[question+24]=type<0?4:type;i32[question+25]=points?points.length/3:0;i32[question+26]=most;i32[question+27]=felt?1:0
  }
  // What stands in a page (pages.js) says in which.
  const pageOf=ref=>{const page=things.get(ref)?.page;return page&&{page}}
  const found=(i,length)=>{
    const {f32,f64,u32,i32,u16}=core,o=x.px_answer()+i*72,p=o>>2
    return {thing:u32[p+10],...pageOf(u32[p+10]),at:[...f64.subarray(o>>3,(o>>3)+3)],normal:[...f32.subarray(p+6,p+9)],far:f32[p+9]*length,
      part:u16[(o>>1)+22],matter:matterNames[u16[(o>>1)+23]],item:i32[p+12],triangle:i32[p+13],local:[...f32.subarray(p+14,p+17)]}
  }
  const joint=ref=>{const at=ref&&x.px_held(ref);return at?{...readJoint(core,at,links.get(ref)?.made),made:links.get(ref)?.made??null}:null}
  const walk=i=>{
    const o=x.px_answer()+i*96,p=o>>2,{f32,f64,u32,i32,u16}=core,is=u32[p+21],out={thing:u32[p+23],at:[...f64.subarray(o>>3,(o>>3)+3)],speed:[...f32.subarray(p+6,p+9)],over:[...f32.subarray(p+9,p+12)],normal:[...f32.subarray(p+12,p+15)],
      height:f32[p+15],impact:f32[p+16],turn:f32[p+17],ground:u32[p+18],part:u16[p*2+38],matter:is&17?matterNames[u16[p*2+39]]:null,item:i32[p+20],aloft:i32[p+22]*dt}
    for(const key in MIND)out[key]=!!(is&MIND[key])
    return out
  }
  // A place in a thing as one in the world.
  const worldly=(ref,{at,turn})=>{const s=ref?get(ref):null;return s?{at:turnVector(s.turn,at).map((v,i)=>v+s.at[i]),turn:turnTurn(s.turn,turn)}:{at:[...at],turn:[...turn]}}
  const list=(count,length)=>Array.from({length:count},(_,i)=>found(i,length))
  const long=v=>{const [a,b,c]=vector(v,'way');return Math.sqrt(a*a+b*b+c*c)}

  const sim={
    core,settings,rate,dt,matters:matterNames,kinds,
    get tick(){return x.px_ticks()>>>0},
    get time(){return sim.tick*dt},
    get count(){return x.px_count()},
    get awake(){return x.px_awake()},
    add,get,
    has:ref=>x.px_state(ref)!==0,
    // Whether it waits for the ground to come (pages.js).
    waits(ref){const o=x.px_state(ref);return !!o&&!!(core.u32[(o>>2)+23]&WAITS)},
    // quietly: what lies on it and sleeps does not notice.
    remove(ref,{quietly=false}={}){const done=!!x.px_remove(ref,quietly?1:0);if(done)lose(ref);return done},
    // Tells whoever has to know (host.js, share.js) of all that comes, goes
    // and is changed: {came(ref,thing), went(ref,fell), took(ref,items,back),
    // joined(ref,link), parted(ref), changed(ref,values), tuned(ref,values),
    // gravity(g), wind(w), page(i,j,is), recovered(what)}. took: parts of a pack
    // went, or came back. recovered: the module had failed and goes on, see
    // createRescue in rescue.js. Gives a function that ends it.
    watch(who){watchers.add(who);return ()=>{watchers.delete(who)}},

    // Takes a part out of a pack ({type:'many'}): an item or a row by its number,
    // which is what hits and rays say as `item`. What lies on it falls. Gives
    // what it was, a description to be added again (items.js), or null if it
    // was not there any more; for a list of numbers a list.
    take(ref,items){
      const all=[items].flat(),moved=new Set(move(ref,all,false)),out=all.map(i=>moved.delete(i)?sim.item(ref,i):null)
      return Array.isArray(items)?out:out[0]
    },
    // And back to where it was, whatever is there by now. Gives which did.
    putBack:(ref,items)=>move(ref,[items].flat(),true),
    // What such a part is and where it stands, whether it is there or not.
    item(ref,i){
      const s=get(ref),thing=things.get(ref)
      if(!s)check(0,ref)
      inPack(thing,[i],'item')
      return itemOf(thing,ref,i,s)
    },

    // At once, whatever is in between.
    place(ref,at,turn=null){place(ref,at,turn,(...p)=>x.px_place(ref,...p))},
    // Within the next tick, taking along and pushing away what is there. For
    // lifts, doors, ships: things of type 'driven'.
    drive(ref,at,turn=null){place(ref,at,turn,(...p)=>x.px_drive(ref,...p,dt))},
    // by: kg m/s all at once, or N for this tick when `steady`. at: a point
    // of the world, or nothing for its middle.
    push(ref,by,{at=null,steady=false}={}){check(x.px_push(ref,steady?1:0,...vector(by,'by'),at?1:0,...(at?spot(at,'at'):NONE)),ref)},
    twist(ref,by,{steady=false}={}){check(x.px_twist(ref,steady?1:0,...vector(by,'by')),ref)},
    speed(ref,speed=null,spin=null){
      if(speed==null||spin==null){const s=get(ref);if(!s)check(0,ref);speed??=s.speed;spin??=s.spin}
      check(x.px_speed(ref,...vector(speed,'speed'),...vector(spin,'spin')),ref)
    },
    set(ref,values){
      const thing=things.get(ref)
      let filter=false
      checkValues(values,thing)
      if(values.kind!=null)kindOf(values.kind)
      for(const [key,value] of Object.entries(values)){
        if(key==='tag')check(x.px_tag(ref,value??0),ref)
        else if(key==='path')check(x.px_state(ref),ref)
        else if(key==='kind'||key==='group')filter=true
        else check(x.px_set(ref,SETTINGS[key],key==='type'?typeOf(value):key==='asleep'||key==='off'?+!value:key in NUMBERS?value??(key==='weight'?1:0):+!!value),ref)
      }
      const next=begun({...thing,...values})
      if(filter){setPen({},next,NONE,[0,0,0,1]);check(x.px_filter(ref,-1),ref)}
      put(ref,next);say('changed',ref,values)
    },
    // Puts right what went another way on another machine (follow.js): from
    // now on it is there, at that speed. Nothing around it is woken, and a
    // walker goes on as he was going, on the ground or off it; his speed is
    // that over the ground.
    right(ref,{at,turn=NOTURN,speed=NONE,spin=NONE,asleep=false,standing=true,jumped=false}){check(x.px_right(ref,...vector(at,'at'),...turned(turn),...vector(speed,'speed'),...vector(spin,'spin'),(asleep?0:1)|(standing?2:0)|(jumped?4:0)),ref)},
    // Pushes everything away from a point: `strength` in kg m/s for each
    // square metre that faces it.
    blast(at,{radius=3,falloff=radius,strength=500,kinds:only=null}={}){x.px_blast(...spot(at,'at'),number(radius,'radius',0),number(falloff,'falloff',0),number(strength,'strength'),...(only?bits(only):[ALL,ALL]))},
    gravity(g){x.px_gravity(...vector(g,'gravity'));say('gravity',vector(g))},
    // The wind from now on (air.js). It can be given in every tick: what is
    // nearly so already changes nothing, unless it has to be `exact`.
    wind(given,{exact=false}={}){
      const was=sim.blows,next=breeze(given,was,sim.tick)
      if(!exact&&sameWind(was,next,sim.tick,dt))return
      x.px_wind(...next.velocity,next.gusts,next.size,...next.drift,next.since);say('wind',next)
    },
    // The one there is; now: where its gusts are, `drift`: where they were at
    // the tick `since`.
    get blows(){
      const o=x.px_winds(dt),{f32,f64,u32}=core,p=o>>2,d=o>>3
      return {velocity:[...f32.subarray(p+1,p+4)],gusts:f32[p+4],size:f32[p+5],since:u32[p+6],drift:[f64[d+4],f64[d+5]],now:[f64[d+6],f64[d+7]]}
    },
    // The gravity there is, m/s2 along x, y and z.
    get falls(){const o=x.px_winds(dt)>>2;return [...core.f32.subarray(o+16,o+19)]},
    // How it blows at a place in this tick, m/s along x, y and z.
    windAt(at){x.px_windat(...vector(at,'at'),dt);const o=x.px_answer()>>2;return [...core.f32.subarray(o,o+3)]},

    // What a walker is to do until it is told otherwise. want: how fast along
    // x and z, or x, y and z when it flies. A jump is asked for once.
    walk(ref,{want=[0,0],jump=false,crouch=false,fly=false}={}){
      const w=want.length===2?[want[0],0,want[1]]:want
      check(x.px_walk(ref,...vector(w,'want'),(jump?1:0)|(crouch?2:0)|(fly?4:0)),ref)
    },
    // How it goes: {at (its feet), speed, over (the ground), height, standing,
    // sliding, low, jumped, landed, squeezed, stopped, aloft (s since it
    // stood), ground (what it stands on), part, item, matter, normal, impact
    // (m/s it landed with), turn (rad/s the ground turns under it)}.
    walking(ref){return ref&&x.px_walking(ref)?walk(0):null},
    // The same of all walkers, each with its number as `thing`.
    get walkers(){return Array.from({length:x.px_walking(0)},(_,i)=>walk(i))},
    // Changes what it can do: {height:1.2, jump:3, ..}.
    gait(ref,values){
      for(const key in values)if(!(key in WALKER))unknown('gait',key,GAIT)
      const next={...things.get(ref),...values}
      setGait(next);check(x.px_setgait(ref,0),ref);put(ref,next);say('changed',ref,values)
    },

    // Holds a thing to another, or to the world when `to` is null, and gives
    // the joint's number. What a joint can be: joints.js.
    join(thing,to=null,made={}){
      checkJoint(made)
      const here=get(thing),there=to?get(to):null
      if(!here)throw RangeError(`There is no thing ${thing} to join`)
      if(to&&!there)throw RangeError(`There is no thing ${to} to join it to`)
      if(thing===to)throw RangeError('A thing cannot be joined to itself')
      if(here.type==='walker'&&made.type!=='apart')throw RangeError('A walker goes where it wants: join the other thing to it')
      if(made.releases!=null&&!x.px_held(made.releases))throw RangeError(`There is no joint ${made.releases} to release`)
      const {length}=writeJoint(core,made,{thing,to:to??0,here:here.at,there:there?.at??null}),ref=fresh(x.px_join,x.px_unjoin,spent.joints)
      if(!ref)throw RangeError('This joint cannot be made: is the world full?')
      // Where it is on the two is known to the module. Of what is held it is
      // kept here, to be given again.
      const {at,axis,frames,...rest}=made
      if(length!==undefined)rest.length=length
      if(made.type==='hold'&&frames){const f=worldly(to,frames[1]);rest.end=f.at;if(made.turn!=null)rest.turn=f.turn}
      const link={thing,to:to??0,made:rest}
      ledger.set(links,ref,link)
      present?.joints.add(ref)
      say('joined',ref,link)
      return ref
    },
    unjoin(ref){const done=!!x.px_unjoin(ref);if(done)part(ref);return done},
    // Changes what can change: {motor:{speed:90,force:40}, breaks:null, ..},
    // and the `end` and `turn` of what is held.
    tune(ref,values){
      const link=links.get(ref),state=joint(ref)
      if(!link||!state)throw RangeError(`There is no joint ${ref}`)
      checkTuning(link.made,values)
      const made={...link.made,...values}
      for(const key in values)if(values[key]==null)delete made[key]
      // What is said again changes nothing, and wakes nobody.
      if(same(made,link.made))return
      if(made.type==='hold')made.end??=worldly(link.to,state.frames[1]).at
      const w=writeJoint(core,made,{thing:link.thing,to:link.to,here:NONE,there:state.frames[1].at})
      if(made.type==='hold'&&('end' in values||'turn' in values))w.held()
      x.px_retune(ref,dt)
      ledger.set(links,ref,{...link,made});say('tuned',ref,values)
    },
    // How it is now, or null when it is gone: {type, thing, to, value, speed,
    // second, force, twist, apart, awake, frames, made}.
    joint,
    // What it was made from: {thing, to, made}.
    link:ref=>links.get(ref)??null,
    // Numbers of all joints that are there.
    get joints(){const out=[];for(let i=1,n=x.px_jointrows();i<n;i++){const ref=x.px_jointrow(i)>>>0;if(ref)out.push(ref)}return out},
    // What of scenery could not be made, as long as nobody takes it from here:
    // {thing, item (its place in the list), message}. All else of it stands.
    get flaws(){return flaws},
    // Which joints ended since the last tick, and in it: {joint, thing, to,
    // why:'broke'|'gone', at, force, twist}. gone: one of the two is gone.
    get ended(){
      if(ends)return ends
      const start=x.px_endedlist(),{f32,f64,u32}=core
      return ends=Array.from({length:ending},(_,i)=>{const o=start+i*48,p=o>>2;return {joint:u32[p+6],thing:u32[p+7],to:u32[p+8],why:WHY[u32[p+9]],at:[...f64.subarray(o>>3,(o>>3)+3)],force:f32[p+10],twist:f32[p+11]}})
    },
    get endings(){return ending},
    // Everything that changes while it walks, as bytes, and back. And one
    // tick of walking for it alone while the world stands still. So a player
    // can walk ahead of the server and be put right by it.
    mind(ref,bytes=null){
      const at=x.px_mind(ref),size=x.px_mindsize();check(at,ref)
      if(!bytes)return core.u8.slice(at,at+size)
      if(bytes.length!==size)throw RangeError(`A mind has ${size} bytes, not ${bytes.length}`)
      core.write(['px_mind',ref],bytes.slice())
    },
    walkAlone(ref){check(x.px_walkalone(ref,dt),ref)},
    // These numbers of things and joints are not given again, although the
    // world is one now in which they never were (follow.js).
    spend(what){
      for(const kind in spent){
        const used=spent[kind]
        for(const [ref,at] of used)if(at<sim.tick-LONGEST)used.delete(ref)
        for(const ref of what[kind]??[])used.set(ref,sim.tick)
      }
    },
    // Ground that comes in squares as somebody gets near, for worlds that are
    // too large to be there all at once: pages.js. Gives {look, ready, has,
    // renew, there, dispose}.
    pages(options){const earlier=paging;earlier?.dispose();return paging=createPages(sim,options,say,earlier)},
    get paged(){return !!paging&&!paging.over},

    // From now on it is that tick, without anything having happened. What goes
    // along a path is where it is then.
    skip(tick){
      x.px_setticks(tick);paging?.skip(tick)
      for(const ref of onPaths()){const p=along(things.get(ref),tick*dt);x.px_place(ref,...p.at,...p.turn)}
    },

    // The nearest thing a ray meets: {thing, at, normal, far, part, matter,
    // item, triangle, local}, or null. local: the same place in the axes of
    // the thing, for what is to stay there when the thing moves on. way: how
    // far the ray goes, not only where to.
    ray(at,way,options){ask(null,at,way,null,options);return x.px_cast()?found(0,long(way)):null},
    rayAll(at,way,options){ask(null,at,way,null,options,1000);return list(x.px_cast(),long(way)).sort((a,b)=>a.far-b.far)},
    // The same for a shape that is pushed along.
    sweep(shape,at,way,{turn=null,...options}={}){ask(shape,at,way,turn,options);return x.px_cast()?found(0,long(way)):null},
    // All things that reach into a shape.
    within(shape,at,{turn=null,...options}={}){ask(shape,at,NONE,turn,options,1000);const n=x.px_overlap(),{u32}=core,o=x.px_answer()>>2;return [...new Set(Array.from({length:n},(_,i)=>u32[o+i*18+10]))]},
    // What it feels around a place, up to `radius` m along each axis, as lines
    // to look at (outline.js): 28 bytes each, from f32x3 and to f32x3 seen from
    // the place, whose it is u8 (LINES), matter u8, part u16. At most `most`
    // of `count` lines: where there are more, the short edges of meshes and of
    // the ground are left out, all below `fine` metres.
    outline(at,{radius=12,most=20000,...options}={}){
      if(!(radius>0&&radius<=1000))throw RangeError(`An outline has a radius from 0 to 1000 m, not ${radius}`)
      ask(null,at,NONE,null,{felt:true,...options})
      const count=x.px_outline(radius,0,0)
      let fine=0,left=count
      for(let i=radius/256;left>most&&i<radius;i*=1.5)left=x.px_outline(radius,fine=i,0)
      const own=Math.min(left,most),bytes=new Uint8Array(own*28)
      for(let i=0;i<own;i+=2340){if(i)x.px_outline(radius,fine,i);const o=x.px_answer();bytes.set(core.u8.subarray(o,o+Math.min(2340,own-i)*28),i*28)}
      return {tick:sim.tick,at:vector(at,'at'),count,fine,bytes}
    },
    // What a thing touches: [{thing, at, normal, force, part, other, item}].
    touching(ref){
      const n=x.px_contacts(ref,rate),{f32,f64,u32,i32,u16}=core
      return Array.from({length:n},(_,i)=>{const o=x.px_answer()+i*56,p=o>>2
        return {thing:u32[p+10],...pageOf(u32[p+10]),at:[...f64.subarray(o>>3,(o>>3)+3)],normal:[...f32.subarray(p+6,p+9)],force:f32[p+9],part:u16[(o>>1)+22],other:u16[(o>>1)+23],item:i32[p+12],deep:f32[p+13]}})
    },

    // One tick. What moved, hit and touched in it can be read until the next.
    step(){
      hits=touches=ends=null
      present??={things:new Set(sim.all()),joints:new Set(sim.joints)}
      paging?.before()
      for(const ref of onPaths()){const p=along(things.get(ref),(sim.tick+1)*dt);x.px_drive(ref,...p.at,...p.turn,dt)}
      moves.count=x.px_step(dt,detail)
      ending=x.px_ended()
      const now=x.px_ticks()>>>0
      for(const ref of sim.lost)lose(ref,true)
      for(let i=0,u=core.u32,o=x.px_endedlist()>>2;i<ending;i++)part(u[o+i*12+6],false)
      if(core.other)amend()
      // Who goes back in time finds what a thing was made from.
      for(;gone.length&&gone[0][0]+LONGEST*2<now;gone.shift()){const [,ref,map]=gone[0];if(!(map===links?x.px_held(ref):x.px_state(ref)))map.delete(ref)}
      return moves
    },
    // What moved: count, and `each(use)` with number, place, turn and how:
    // 1 it fell asleep, 2 it was put there.
    get moves(){return moves},
    // Numbers of what fell below the floor and is gone.
    get lost(){const n=x.px_lost(),o=x.px_lostlist()>>2;return [...core.u32.subarray(o,o+n)]},
    // Who hit whom: {a, b, at, normal (from a to b), speed, push (kg m/s),
    // partA, partB, matterA, matterB, item}.
    get hits(){
      if(hits)return hits
      const n=x.px_hits(),start=x.px_hitlist(),{f32,f64,u32,i32,u16}=core
      return hits=Array.from({length:n},(_,i)=>{const o=start+i*64,p=o>>2,h=o>>1
        return {a:u32[p+11],b:u32[p+12],at:[...f64.subarray(o>>3,(o>>3)+3)],normal:[...f32.subarray(p+6,p+9)],speed:f32[p+9],push:f32[p+10],
          partA:u16[h+26],partB:u16[h+27],matterA:matterNames[u16[h+28]],matterB:matterNames[u16[h+29]],item:i32[p+15]}})
    },
    // Who begins or ends to touch whom, of things that `tells` or `feels`:
    // {a, b, partA, partB, begins, felt}.
    get touches(){
      if(touches)return touches
      const n=x.px_touches(),start=x.px_touchlist(),{u32,u16}=core
      return touches=Array.from({length:n},(_,i)=>{const p=(start>>2)+i*4;return {a:u32[p],b:u32[p+1],partA:u16[p*2+4],partB:u16[p*2+5],begins:!!(u32[p+3]&1),felt:!!(u32[p+3]&2)}})
    },

    // What a thing was made from, as it was given.
    thing:ref=>things.get(ref)??null,
    // Numbers of all that is there, and of all that is the game's own: without
    // what stands in pages (pages.js), which every player has for himself.
    all(){const out=[];for(let i=1,n=x.px_rows();i<n;i++){const ref=x.px_row(i)>>>0;if(ref)out.push(ref)}return out},
    get own(){return sim.all().filter(ref=>!things.get(ref)?.page)},

    // The world to the last bit, see saving.js, and what lies beside its
    // memory, for those who go back in it (history.js).
    ...saving(core,{maps:{things:[things,()=>sim.all()],links:[links,()=>sim.joints]},settings:JSON.stringify(settings),tick:()=>sim.tick,after(){ledger.anew();sim.refresh()}}),
    ledger,
    refresh(){hits=touches=ends=paths=present=null;moves.count=ending=0},

    // The world as plain data: a file, an editor, another program.
    // createSim(settings) and put() make it again; it goes on from there, but
    // not to the last bit. For that take save(). A joint says which of the
    // things it holds: their places in the list.
    // What stands in pages comes by itself again.
    describe(){
      const refs=sim.own,place=new Map(refs.map((ref,i)=>[ref,i])),held=sim.joints,among=new Map(held.map((ref,i)=>[ref,i]))
      const {velocity,gusts,size,now}=sim.blows,{falls}=sim,other=falls.some((v,i)=>v!==Math.fround(component(settings.gravity,i)))
      return {settings:{...options,...other&&{gravity:falls}},...velocity.some(v=>v)&&{wind:{velocity,gusts,size,drift:now}},tick:sim.tick,things:refs.map(ref=>{
        const s=get(ref),out=plain(things.get(ref))
        // Its shape stands here whole.
        delete out.from
        // A path says where it is, from where it was given.
        if(!out.path)Object.assign(out,{at:s.at,turn:s.turn})
        if(s.type==='loose')Object.assign(out,{speed:s.speed,spin:s.spin,asleep:!s.awake})
        if(s.type==='walker'){out.speed=s.speed;delete out.turn}
        return out
      }),joints:held.map(ref=>{
        const {thing,to,made}=links.get(ref),{end,turn,releases,...rest}=made,{frames}=joint(ref)
        if(things.get(to)?.page)frames[1]=worldly(to,frames[1])
        return {thing:place.get(thing),to:place.get(to)??null,...rest,frames,...turn!=null&&{turn:frames[1].turn},...among.has(releases)&&{releases:among.get(releases)}}
      })}
    },
    // A description as it is kept: with a mesh of something that moves in
    // convex pieces.
    kept,
    // Several things and what holds them together, as describe() gives them,
    // see assembly.js. at and turn: where all of it is to be. Gives the
    // numbers of both, in the order of the lists. A joint to a thing that is
    // here already says {ref}.
    put(parts,where={}){
      const number=n=>n&&typeof n==='object'?n.ref:n
      if(parts.wind)sim.wind(parts.wind)
      return assemble(parts,where,{add,join:(thing,to,made)=>sim.join(number(thing),number(to),{...made,...made.releases!=null&&{releases:number(made.releases)}})})
    },
    // Bytes: all of the module's memory, what of it is the world, its shapes and
    // working memory; and beside it the copies of the world for when it fails.
    get memory(){return {bytes:core.bytes,state:x.px_pages(1)*65536,shapes:x.px_pages(2)*65536,scratch:(x.px_pages(3)+x.px_pages(4))*65536,copies:core.copies}},
    dispose(){paging?.end();things.clear();links.clear()}
  }
  const moves={count:0,
    get at(){return x.px_moves()},
    each(use){
      const {f64,f32,u32}=core
      for(let i=0,o=x.px_moves();i<moves.count;i++,o+=48){const d=o>>3,p=o>>2;use(u32[p+10],f64[d],f64[d+1],f64[d+2],f32[p+6],f32[p+7],f32[p+8],f32[p+9],u32[p+11])}
    }}
  return sim
}

const NONE=[0,0,0],NOTURN=[0,0,0,1],ASK=['ray','ball','box','capsule'],WHY=['','broke','gone']
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
function unknown(what,name,known){throw RangeError(`Unknown ${what} "${name}". Known: ${[...known].join(', ')}`)}
