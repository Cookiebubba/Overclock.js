// What a game does to the shape of a thing while it is on the screen: is it
// another one by now, and does it go on changing? (adopt.js)
import {numberOf,ofEach} from './asks.js'

const mix=(n,x)=>{n=Math.imul(n^x,0x9e3779b1);return n^n>>>15}
const listed=(n,a)=>mix(mix(n,numberOf(a)),(a.data??a).version)
// Its vertices or triangles as they are now: which lists it has, what state
// they are in, and what of them has which material. (What it has for each
// instance is followed by itself.) sum: what a part of a batch is known by, for
// that is put into lists of its own again and again (units.js).
export function cutOf(g){
  if(!g||g.sum)return g?.sum??0
  const {start,count}=g.drawRange
  let n=mix(mix(1,start),count<Infinity?count:-1)
  if(g.index)n=listed(n,g.index)
  for(const k in g.attributes){const a=g.attributes[k];n=ofEach(a)?mix(n,7):listed(n,a)}
  for(const k in g.morphAttributes)for(const a of g.morphAttributes[k])n=listed(n,a)
  for(const {start,count,materialIndex} of g.groups)n=mix(mix(mix(n,start),count<Infinity?count:-1),materialIndex)
  return n
}

// What has been given another shape three times within a few seconds goes on
// changing. It is Three's until it has been left alone for a while, and each
// time that turns out to have been too soon the while is twice as long.
const FEW=5e3,CALM=1e4
const all=new WeakMap()
// what: a geometry whose vertices the game writes, or an object to which it
// gives one after another. state: tells one shape from the next. Many objects
// may have the same geometry, and each of them says so.
export function changed(what,state,now=performance.now()){
  if(!all.has(what))all.set(what,{state:null,times:[],until:0,calm:CALM/2})
  const one=all.get(what)
  if(one.state===state)return
  one.state=state
  one.times=[...one.times.filter(t=>now-t<FEW),now]
  if(one.times.length<3)return
  if(one.until<=now)one.calm*=2
  one.until=now+one.calm
}
export const restless=(what,now=performance.now())=>all.get(what)?.until>now
// Some games make a new mesh each time. One that takes the place of another is
// that one with another shape, and what has been counted goes on with it.
export function inherit(what,from){
  const one=all.get(from)??all.get(from.geometry)
  if(one)all.set(what,one)
}
