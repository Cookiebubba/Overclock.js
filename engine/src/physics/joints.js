// What holds one thing to another, or to the world: the hinge of a door, the
// rope of a lamp, the neck of a puppet. A joint is plain data like a thing:
//
//   physics.join(door,frame,{type:'hinge',at:[1,1,0],axis:[0,1,0],limits:[0,110],friction:2})
//   physics.join(lamp,null,{type:'rope',at:lampTop,end:hook,breaks:{force:400}})
//
// `at` is where they are held together, a place in the world at that moment.
// null instead of a second thing is the world itself. Angles are in degrees
// and grow as the first thing turns around the axis, counted from how the two
// are when they are joined.
//
//   fixed    as if glued
//   hinge    turns around `axis`: doors, lids, knees
//   ball     turns around a point: `cone` is how far it swings away from
//            `axis`, `limits` how far it turns around it
//   slider   moves along `axis`: drawers, pistons
//   rope     `at` never gets further from `end` than `length`. With a spring
//            it gives way like rubber
//   rod      `at` is always `length` from `end`
//   spring   `at` is pulled and pushed until it is `length` from `end`
//   hold     is pulled with `at` to `end`, and turned as `turn` says: for what
//            somebody carries or drags. Give a new `end` whenever it moves
//   upright  its `axis` keeps its direction
//   apart    holds nothing: the two just never touch each other
//
// All of them take
//   breaks   {force, twist}: the most it bears, in N and N m
//   touch    true: the two stop each other as well. Otherwise they pass
//            through each other as long as they are joined
//   stiff    how stiff the joint itself is, in swings a second, and `damping`.
//            Nothing: as stiff as can be
//   releases another joint that is let go when this one ends
// and those that can move
//   limits   [from, to]: degrees, or metres for a slider
//   friction what it takes to move it: N m, or N for a slider. Or
//   motor    {speed, force}: degrees a second and N m, or m/s and N
//   spring   {to, stiff, damping, force}: pulls it to an angle or a place, so
//            many swings a second fast, with at most so much force
import {MOST,number,turned,vector,spot} from './turns.js'

const RAD=Math.PI/180,UP=[0,1,0]
// The number of each kind in joints.c, and what it knows besides the common words.
const COMMON=['type','at','breaks','touch','stiff','damping','releases','frames','name']
const KINDS={
  fixed:[0,[]],
  hinge:[1,['axis','limits','friction','motor','spring']],
  ball:[2,['axis','cone','limits','friction','motor','spring']],
  slider:[3,['axis','limits','friction','motor','spring']],
  rope:[4,['end','length','spring','motor']],
  rod:[4,['end','length']],
  spring:[4,['end','length','spring','limits','motor']],
  hold:[5,['end','turn','friction','spring']],
  upright:[6,['axis','spring']],
  apart:[7,[]]
}
const PLACED=['at','end','axis','frames','touch','type','releases'],GROUPS={motor:['speed','force'],spring:['to','stiff','damping','force','twist'],breaks:['force','twist']}
const HAS={limit:1,motor:2,spring:4,cone:8,touch:16,frames:32,turn:64,pull:128,end:256}
// How springs are when nothing is said about them.
const SPRING={hinge:[2,.5],ball:[2,.5],slider:[2,.5],rope:[2,.3],spring:[2,.3],hold:[6,1],upright:[2,.7]}

const list=v=>[...v].join(', ')
// Forces and limits may be without end: as strong, or as far, as can be.
const endless=(v,name,least)=>v===Infinity||v===-Infinity&&least===undefined?v:number(v,name,least)
function range(v,name){
  if(!Array.isArray(v)||v.length!==2)throw RangeError(`${name} must be [from, to], not ${JSON.stringify(v)}`)
  const [a,b]=v.map(n=>endless(n,name))
  if(a>b)throw RangeError(`${name} must begin with the smaller one, not ${JSON.stringify(v)}`)
  return [a,b]
}

// Whether this can be the description of a joint, told in plain words if not.
export function checkJoint(made){
  const type=made?.type??'fixed',kind=KINDS[type]
  if(!kind)throw RangeError(`Unknown joint "${type}". Known: ${list(Object.keys(KINDS))}`)
  for(const key in made)if(!COMMON.includes(key)&&!kind[1].includes(key))throw RangeError(`A joint of type "${type}" has no "${key}". Known: ${list([...COMMON,...kind[1]])}`)
  for(const group in GROUPS)if(made[group])for(const key in made[group])if(!GROUPS[group].includes(key))throw RangeError(`The ${group} of a joint has no "${key}". Known: ${list(GROUPS[group])}`)
  return type
}
// What of a joint can be changed later.
export function checkTuning(made,values){
  for(const key in values)if(PLACED.includes(key)&&!(key==='end'&&made.type==='hold'))throw RangeError(`The "${key}" of a joint cannot be changed: join the two anew`)
  return checkJoint({...made,...values})
}

// Puts a description where px_join and px_retune read it (Link in joints.c).
// places: {thing, to} as numbers, `here` and `there` where the two are now.
// What it releases is a number by now.
export function writeJoint(core,made,{thing=0,to=0,here=null,there=null}={}){
  const {f32,f64,u32,i32,x}=core,p=x.px_link()>>2,type=made.type??'fixed',[kind]=KINDS[type],k=type==='slider'?1:RAD
  let has=made.touch?HAS.touch:0
  f32.fill(0,p,p+45);u32[p+45]=made.releases??0
  u32[p+23]=thing;u32[p+24]=to;i32[p+25]=kind

  // Where.
  const frames=made.frames
  let at=here,end=there
  if(frames){
    has|=HAS.frames
    at=spot(frames[0].at,'frames');end=spot(frames[1].at,'frames')
    f32.set(turned(frames[0].turn),p+15);f32.set(turned(frames[1].turn),p+19)
  }else{
    if(made.at)at=spot(made.at,'at')
    if(made.end)end=spot(made.end,'end')
    f32.set(vector(made.axis??UP,'axis'),p+12)
    f32[p+18]=f32[p+22]=1
    if(type==='hold'&&made.turn!=null)f32.set(turned(made.turn),p+19)
  }
  if(at)f64.set(at,p>>1)
  if(end)f64.set(end,(p>>1)+3)
  else if(!to&&kind===4&&!frames)throw RangeError(`A ${type} that is tied to the world needs an "end": where`)

  // How far.
  const limit=(v,name,scale)=>{const [a,b]=range(v,name).map(n=>Math.max(-MOST,Math.min(MOST,n)));f32[p+27]=a*scale;f32[p+28]=b*scale;has|=HAS.limit}
  if(kind===4){
    let far=made.length
    if(far===undefined){
      if(!at||!end||frames)throw RangeError(`A ${type} needs a "length"`)
      const a=at[0]-end[0],b=at[1]-end[1],c=at[2]-end[2]
      far=Math.sqrt(a*a+b*b+c*c)
    }
    f32[p+31]=number(far,'length',0)
    if(type==='rope'&&!made.spring){f32[p+27]=0;f32[p+28]=far;has|=HAS.limit}
    if(type==='rope')has|=HAS.pull
    if(made.limits)limit(made.limits,'limits',1)
  }else if(made.limits)limit(made.limits,'limits',k)
  if(made.cone!==undefined){f32[p+35]=number(made.cone,'cone',0,178)*RAD;has|=HAS.cone}

  // With what force.
  if(made.motor){
    f32[p+29]=number(made.motor.speed??0,'motor.speed')*(kind===4?1:k);f32[p+30]=endless(made.motor.force??Infinity,'motor.force',0);has|=HAS.motor
  }else if(made.friction){f32[p+30]=endless(made.friction,'friction',0);has|=HAS.motor}
  const s=made.spring??(['spring','hold','upright'].includes(type)?{}:null)
  if(s){
    const [stiff,damping]=SPRING[type]
    f32[p+32]=number(s.stiff??stiff,'spring.stiff',0);f32[p+33]=number(s.damping??damping,'spring.damping',0);f32[p+34]=endless(s.force??Infinity,'spring.force',0)
    f32[p+40]=endless(s.twist??Infinity,'spring.twist',0);has|=HAS.spring
    if(s.to!==undefined&&s.to!==null){
      if(type==='ball')f32.set(turned(s.to),p+41)
      else if(type==='hinge'||type==='slider')f32[p+31]=number(s.to,'spring.to')*k
      else throw RangeError(`The spring of a ${type} has no "to"`)
    }else f32[p+44]=1
  }else f32[p+44]=1
  if(type==='hold'&&made.turn!=null)has|=HAS.turn
  f32[p+36]=endless(made.breaks?.force??0,'breaks.force',0);f32[p+37]=endless(made.breaks?.twist??0,'breaks.twist',0)
  f32[p+38]=number(made.stiff??0,'stiff',0);f32[p+39]=number(made.damping??(type==='fixed'&&made.stiff?1:0),'damping',0)
  u32[p+26]=has
  return {
    // Of a rope how long it is, also when that was not said.
    length:kind===4?f32[p+31]:undefined,
    // Says that what is held is to be at another place.
    held(){core.u32[p+26]|=HAS.end}
  }
}

// How a joint is now: {type, thing, to, value, speed, second, force, twist,
// apart, awake, frames}.
export function readJoint(core,at,made){
  const {f32,f64,u32}=core,p=at>>2,type=made?.type??'fixed',k=type==='slider'||KINDS[type][0]===4?1:1/RAD
  return {type,thing:u32[p+27],to:u32[p+28],
    // Degrees, or metres of sliders and ropes. Of a ball how far it leans.
    value:f32[p+23]*k,speed:f32[p+24]*k,
    // Of a ball how far it is twisted.
    second:f32[p+25]/RAD,
    force:[...f32.subarray(p+17,p+20)],twist:[...f32.subarray(p+20,p+23)],apart:f32[p+26],awake:!!u32[p+30],
    // Where it is held on the two, each in its own axes: joins them again as
    // they were, however they are turned by then.
    frames:[{at:[...f32.subarray(p+6,p+9)],turn:[...f32.subarray(p+9,p+13)]},{at:[...f64.subarray(at>>3,(at>>3)+3)],turn:[...f32.subarray(p+13,p+17)]}]}
}
