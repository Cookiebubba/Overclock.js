import {block} from './bed.js'
import {soak,transport} from './climate.js'

// A whole unvisited world needs only two numbers for snowfall. After
// arbitrarily many freeze/thaw cycles the loose amount on an untouched
// column is max(fresh, initial + net), even on a variable-depth ice cap.
export function* worldWeather(pages,store,tx,weather,dt,tick,wake){
  const {model,baseline,snowy}=pages
  const {temperature,wind,snowfall,pace}=weather
  const {sky}=tx
  const seconds=dt*pace
  const net=(sky.fraction??0)+(snowfall-Math.max(0,temperature)*model.snow.m.melt)*seconds*1000
  const amount=Math.trunc(net),previous=sky.net,blanket=sky.fresh
  sky.fraction=net-amount
  sky.fresh=Math.max(0,blanket+amount)
  sky.net=snowy?previous+amount:sky.fresh
  const changed=sky.net!==previous||sky.fresh!==blanket
  // The background may be bare before the last raised snow rim thaws.
  const melt=Math.max(0,-amount)
  const base={...model.base},snow={...model.snow}
  soak(base,weather,seconds,changed?melt:0)
  soak(snow,weather,seconds,changed?melt:0)
  const air={base,snow,changed}
  const [wx,wz]=wind,speed=Math.sqrt(wx*wx+wz*wz)
  const soil=snowy?0:transport(base,speed,dt),frost=transport(snow,speed,dt)
  // A little water or frost does not justify waking an entire snowfield.
  // Only a changed material threshold can start a slide in a resting edit.
  const thaw=Math.floor(20*snow.ice)<Math.floor(20*model.snow.ice)||
    Math.floor(12*base.wet)<Math.floor(12*model.base.wet)
  const candidates=thaw||soil?store:pages.snowPages
  if(!candidates.size||!melt&&!soil&&!frost&&!thaw)return air
  const share=Math.abs(wx)/(Math.abs(wx)+Math.abs(wz)||1)
  const horizontal=Math.floor(tick*share)!==Math.floor((tick-1)*share)
  const sx=horizontal?Math.sign(wx):0,sz=horizontal?0:Math.sign(wz)
  // Erode the surplus over the ambient mantle. Incoming and outgoing
  // transport on the undisturbed surface is in equilibrium. Visit lee
  // pages first to avoid moving a grain twice at a page boundary.
  const order=[...candidates.keys()].map(id=>({id,at:id.split(',').map(Number)}))
  if(soil||frost)order.sort((a,b)=>(b.at[0]-a.at[0])*sx+(b.at[1]-a.at[1])*sz)
  let buffer
  for(const {id,at:[i,j]} of order){
    const records=store.get(id)
    if(thaw)wake(i,j)
    if(melt){
      const out=records.slice()
      let n=0,dirty=false
      for(let p=0;p<records.length;p+=5){
        const k=records[p],x=i*block+k%block,z=j*block+Math.floor(k/block)
        const start=snowy?baseline(x,z):0
        const before=Math.max(blanket,start+previous)+records[p+3]
        const after=Math.max(0,before-melt)
        const delta=after-Math.max(sky.fresh,start+sky.net)
        const packed=before?Math.round(records[p+4]*after/before):0
        if(delta!==records[p+3]||packed!==records[p+4])dirty=true
        if(records[p+1]||records[p+2]||delta||packed){
          out[n]=k;out[n+1]=records[p+1];out[n+2]=records[p+2]
          out[n+3]=delta;out[n+4]=packed;n+=5
        }
      }
      if(dirty){
        tx.edits.set(id,out.slice(0,n))
        wake(i,j);wake(i-1,j);wake(i,j-1);wake(i-1,j-1)
      }
    }
    if(soil||frost){
      const rows=tx.current(id)
      for(let p=0,loaded=false;p<rows.length;p+=5){
        const k=rows[p],u=k%block,v=Math.floor(k/block)
        if(rows[p+1]<=0&&rows[p+3]<=0)continue
        buffer??=tx.scratch(block+2,block+2)
        if(!loaded){
          yield* tx.load(buffer,i*block-1,j*block-1)
          loaded=true
        }
        const cell=u+1+(v+1)*buffer.nx
        const white=buffer.initial[cell*4+2]>0
        const l=white?buffer.snow:buffer.base
        const take=Math.min(white?frost:soil,rows[p+(white?3:1)],l.amount[cell]-l.packed[cell])
        if(take>0){
          l.amount[cell]-=take
          l.amount[cell+sx+sz*buffer.nx]+=take
        }
      }
      if(buffer&&buffer.ix===i*block-1&&buffer.iz===j*block-1)yield* tx.flush(buffer,wake)
    }
    yield
  }
  return air
}
