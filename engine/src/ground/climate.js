import {range} from './materials.js'
import {change,clamp,remove,units} from './bed.js'

// World weather is sampled once by the authority. The water equivalent of
// precipitation is mm/h. Convert to loose snow thickness in mm/s.
// An optional sharedWater query supplies inundation on a bank. Sample
// once on the authority for a single weather region. Do not use a
// client's camera-local wave height as a multiplayer input.
export function groundWeather(world,point,{density=102,pace=1,water,time,top}={}){
  const sky=world.weatherAt?.(point)??{}
  const damp=world.wetAt?.(point)
  const air=world.windAt?.(point)
  const wind=air?[air.x,air.z]:sky.wind??[0,0]
  const snowfall=(sky.rainfall??0)*(sky.snow??0)*1000/(3600*density)
  let wet=damp?.wet??sky.rain??0
  if(water){
    if(!Number.isFinite(time))throw RangeError('Expected shared water time')
    const level=water.at(point[0],point[1],time,top)
    if(level?.depth>0)wet=1
  }
  return climate({type:'weather',temperature:sky.temperature??0,wet,wind,snowfall,pace})
}

export function climate({temperature=0,wet,wind=[0,0],snowfall=0,pace=1}={}){
  range(temperature,'temperature',-200,200)
  range(snowfall,'snowfall',0,500)
  if(wet!==undefined)range(wet,'wetness',0,1)
  range(pace,'weather speed',0,100000)
  if(!Array.isArray(wind)||wind.length!==2)throw RangeError('Invalid ground wind')
  for(const v of wind)range(v,'wind',-1000,1000)
  return {type:'weather',temperature,wet,wind:[...wind],snowfall,pace}
}

export function soak(l,{temperature,wet},dt,melt){
  if(wet!==undefined)l.wet+=(wet-l.wet)*Math.min(1,dt*(wet>l.wet?.34:.055))
  if(melt)l.wet=clamp(l.wet+melt/40000)
  const cold=l.m.snow?Math.max(.12,l.wet):l.wet
  l.ice=clamp(l.ice-temperature*dt*l.m.freeze*(temperature<0?cold:1))
}

export function transport(l,speed,dt){
  const {m,ice,wet}=l
  const threshold=1+Math.sqrt(m.grain*6000)
  return Math.round(Math.max(0,speed-threshold)*dt*m.drift*125*(1-ice)*(1-wet)*(1-m.crust))
}

// Move one cell per tick. Keep incoming grains separate until the outgoing
// flux is known. On an even surface these cancel without waking any tiles.
// Travel along rows for cache locality, with one carry per column in a
// crosswind. The leeward edge retains all the material it receives.
function* blow(b,soil,frost,sx,sz){
  const {nx,nz,base,snow}=b
  const incoming=b.incoming??=new Float64Array(nx)
  incoming.fill(0)
  for(let v=0;v<nz;v++){
    const j=sz<0?nz-1-v:v
    let carry=0
    for(let u=0;u<nx;u++){
      const i=sx<0?nx-1-u:u,k=j*nx+i
      const covered=snow.amount[k]>0
      const capacity=covered?frost:soil
      const loose=covered?snow.amount[k]-snow.packed[k]:base.amount[k]-base.packed[k]
      const last=sx?u===nx-1:v===nz-1
      const out=last?0:Math.min(loose,Math.round(capacity*Math.min(1,loose/12000)))
      const here=covered?-out:out
      const received=sx?carry:incoming[i]
      if(sx)carry=here
      else incoming[i]=here
      if(here===received)continue
      snow.amount[k]+=Math.min(0,here)-Math.min(0,received)
      base.amount[k]+=Math.max(0,received)-Math.max(0,here)
      change(b,k)
    }
    yield
  }
}

export function* weather(b,sky,dt,tick){
  const {snow,base,nx,nz}=b,{temperature,wind,snowfall,pace}=sky
  const seconds=dt*pace
  const net=(b.fraction??0)+(snowfall-Math.max(0,temperature)*snow.m.melt)*seconds*units/1000
  const amount=Math.trunc(net)
  b.fraction=net-amount
  const melt=amount<0&&b.hasSnow?-amount:0
  const oldIce=base.ice+snow.ice,oldWet=base.wet+snow.wet
  soak(base,sky,seconds,melt)
  soak(snow,sky,seconds,melt)
  if(base.ice+snow.ice<oldIce||base.wet+snow.wet<oldWet){
    for(let k=0;k<b.awake.length;k++)b.awake[k]||=1
  }
  const [wx,wz]=wind,speed=Math.sqrt(wx*wx+wz*wz)
  const soil=base.m.snow?0:transport(base,speed,dt)
  const frost=transport(snow,speed,dt)
  if(amount>0){
    // Pure deposition adds the same thickness everywhere. Slope is
    // unchanged. Recheck it when the top material first changes.
    if(!b.hasSnow)b.awake.fill(2)
    b.hasSnow=true
    b.dirty.fill(1)
    for(let j=0;j<nz;j++){
      for(let k=j*nx;k<(j+1)*nx;k++){
        snow.amount[k]+=amount
        b.heights[k]+=amount
      }
      yield
    }
  }else if(melt){
    let remains=false
    for(let j=0;j<nz;j++){
      for(let k=j*nx;k<(j+1)*nx;k++){
        if(remove(snow,k,melt))change(b,k)
        if(snow.amount[k])remains=true
      }
      yield
    }
    b.hasSnow=remains
  }
  if(!soil&&!(b.hasSnow&&frost))return
  // Fractional direction, independent of the render clock.
  const ratio=Math.abs(wx)/(Math.abs(wx)+Math.abs(wz)||1)
  const alongX=Math.floor(tick*ratio)!==Math.floor((tick-1)*ratio)
  const sx=alongX?Math.sign(wx):0,sz=alongX?0:Math.sign(wz)
  yield* blow(b,soil,frost,sx,sz)
}
