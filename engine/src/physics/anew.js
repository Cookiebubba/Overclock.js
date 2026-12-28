// The world once more, from what the page knows of it.
//
// What goes wrong inside the module is put right there, and nobody notices
// (rescue.js). But a thread can also end, be ended by the browser, or not come
// back from what it does. Then the page takes another one and tells it what
// there was: every thing where it was last, as fast as it was, asleep if it
// slept, and every joint holding the two where it held them. That costs
// nothing as long as all goes well: the page knows these things anyway.
//
// It is not the same world to the last bit. How hard things pressed on each
// other is not known, so what was stacked and awake settles once more.

// Orders that are still true in the new world. All others say what the page
// knows of its things, and that is told anyway.
const STILL=new Set(['push','twist','speed','drive','blast','tell'])
// Shapes that cannot be made without their lists: of what the rules of a game
// made in the thread the page was only told what kind of shape it is.
const LISTS={mesh:'points',hull:'points',heights:'heights',many:'items',pieces:'pieces'}

const known=shape=>{
  const list=shape?.pieces?'pieces':LISTS[shape?.type]
  return !list||!!(shape[list]??shape.of??shape.ready)
}

// A thing as it is now, to be added again: null when the page does not know
// what it was made from. now: {at, turn, speed, spin, asleep} as last heard.
export function thingAgain(made,now){
  if(!known(made.shape))return null
  // Where it is on its path the time says.
  if(made.path)return made
  const {at,turn,speed,spin,asleep}=now,out={...made,at}
  if(made.type!=='walker')out.turn=turn
  if((made.type??'loose')==='loose'||made.type==='walker'){
    delete out.asleep;delete out.speed;delete out.spin
    if(asleep)out.asleep=true;else Object.assign(out,speed&&{speed},spin&&made.type!=='walker'&&{spin})
  }
  return out
}

// A path that began when its thing was added, as one that began at some time.
export const pathAgain=(made,tick,rate)=>made.path?.start==='now'?{...made,path:{...made.path,start:-tick/rate}}:made

// A joint: frames says where it holds the two, each in its own axes.
export function jointAgain({at,axis,end,...made},frames){
  return {...made,frames,...made.turn!=null&&{turn:frames[1].turn}}
}

// What was said and not done yet, with the numbers that things and joints have
// now. number(n): the new one, or 0 when it is gone.
export function ordersAgain(orders,number){
  const out=[]
  for(const o of orders){
    // Where something is driven to in so many seconds the page knows itself.
    if(!STILL.has(o.do)||o.do==='drive'&&o.seconds>0)continue
    if(o.thing===undefined)out.push(o)
    else{const thing=number(o.thing);if(thing)out.push({...o,thing})}
  }
  return out
}

// The same for a question.
export function askAgain(what,args,number){
  if(what==='state'||what==='touching'||what==='joint')return [number(args[0]),...args.slice(1)]
  return args.map(a=>a?.skip?{...a,skip:[a.skip].flat().map(number)}:a)
}
