// The air of a world, and its wind (air.c). Things that move are held back by
// the air, a ball that spins flies a curve, a card tumbles; `air` in the
// settings says how thick it is, `noAir` on a thing leaves it out.
//
//   physics.wind({velocity:[6,2]})              m/s along x and z
//   physics.wind({velocity:[6,0,2],gusts:.4,size:15})
//   physics.wind(wind.at(time))                 in every frame, with a
//                                               sharedWind of render/shared-wind.js
//
// Its gusts are those of the engine's grass and plants when both have the
// same wind: at the same places, as strong. gusts: how much of the wind comes
// and goes with them, 0 to 1. size: how large they are, m. drift: how far they
// have come, m along x and z; without it they go on from where they are.
// A wind wakes nobody: what is asleep stays where it lies.
import {MOST} from './turns.js'

const finite=v=>v.every(Number.isFinite),round=(v,n)=>Math.round(v*n)/n

// What was given as all there is to know of a wind. was: the one until now.
export function breeze(given,was,tick){
  const {velocity=[0,0],gusts=.7,size=28,drift=null,since=tick}=given??{},v=[...velocity].map(Number)
  if(v.length===2)v.splice(1,0,0)
  if(v.length!==3||!finite(v)||v.some(n=>Math.abs(n)>200))throw RangeError('A wind has a velocity along x and z, or x, y and z, in metres a second')
  if(!(gusts>=0&&gusts<=1))throw RangeError(`gusts is how much of the wind comes and goes, from 0 to 1, not ${gusts}`)
  if(!(size>=1&&size<=1e4))throw RangeError(`The size of gusts is from 1 to 10000 m, not ${size}`)
  if(drift&&!(drift.length===2&&finite([...drift])&&drift.every(n=>Math.abs(n)<=MOST)))throw RangeError('drift is how far the gusts have come, along x and z')
  return {velocity:v.map(n=>round(n,1e3)),gusts:round(gusts,1e3),size:round(size,100),drift:[...drift??was.now].map(n=>round(n,1e3)),since:drift?since:tick}
}
// Where its gusts are at that tick, so many seconds long.
export const gone=(wind,tick,dt)=>wind.drift.map((v,i)=>v+wind.velocity[i*2]*(tick-wind.since)*dt)
// Whether nobody could tell the one from the other.
export const sameWind=(a,b,tick,dt)=>{
  const p=gone(a,tick,dt),q=gone(b,tick,dt)
  return a.velocity.every((v,i)=>Math.abs(v-b.velocity[i])<.02)&&Math.abs(a.gusts-b.gusts)<.01&&Math.abs(a.size-b.size)<.02*b.size&&p.every((v,i)=>Math.abs(v-q[i])<.02*b.size)
}
