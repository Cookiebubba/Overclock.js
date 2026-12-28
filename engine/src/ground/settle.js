import {sinCosDegrees} from '../physics/turns.js'
import {block,change,remove,units} from './bed.js'

// A shearing surface can support a small cliff as well as its natural
// angle. A packed or re-frozen lip holds until it breaks. Creep continues
// below that threshold, at a rate separate from the much faster slip.
function resistance(l,cell,dt,interval){
  const {m,ice,wet}=l
  const [s,c]=sinCosDegrees(m.repose)
  return {
    slope:Math.round(cell*units*s/c),
    cohesion:Math.round(units*(.027*m.stickiness+.012*wet+.032*m.crust+.094*ice)),
    creep:Math.min(.18,m.fill*dt*interval*.35)*(1-ice)*(1-.6*m.crust),
    // Loose grains catch on one another. Ignore imperceptible creep
    // below a fraction of a grain per second, independently of the
    // simulation rate. Repose-driven slip is never clipped.
    rest:Math.min(85,units*m.grain*.13)*dt*interval,
    slide:Math.min(1.25,dt*12)*(1-.35*m.stickiness)
  }
}

function edge(b,k,q,scale,rock,frost){
  const delta=b.heights[k]-b.heights[q]
  if(delta===0)return
  const i=delta>0?k:q,j=delta>0?q:k
  const snow=b.snow.amount[i]>0,l=snow?b.snow:b.base
  const n=l.amount[i]
  if(!n)return
  const rule=snow?frost:rock,d=Math.abs(delta)
  // Creep evens out loose thickness, leaving an undisturbed mantle on
  // a mild grade asleep. Gravity can still slide it above the angle.
  const unstable=d-rule.slope*scale-rule.cohesion
  if(unstable<=0&&!rule.creep)return
  const packed=l.packed[i]/n
  const excess=unstable-rule.cohesion*packed
  const slip=Math.max(0,excess)*rule.slide
  const creep=rule.creep?Math.min(d,d-(b.floor[i]-b.floor[j]))*rule.creep*(1-.8*packed):0
  if(!slip&&creep<rule.rest)return
  const move=Math.round(Math.max(slip,creep)/(scale*(2-l.m.packing*packed)))
  if(move<=0)return
  const count=remove(l,i,move)
  l.amount[j]+=count
  const priority=slip>(b.period?0:400)?2:1
  change(b,i,priority)
  change(b,j,priority)
}

// Sweep in alternating directions to limit directional bias. Boundary
// changes wake the neighbouring owner for the next pass.
// Changing visitation order based on visibility would break shared play.
export function settlePeriod(b,dt){
  return b.period??Math.max(1,Math.min(9,Math.floor(.52/(dt*Math.max(b.primary.m.fill,b.snow.m.fill)))))
}

export function* settle(b,tick,dt,phase=0){
  const {nx,nz,cell,cols,awake}=b
  const active=b.work??=new Uint8Array(awake.length)
  // Sub-millimetre drift runs on a slower cadence. Stagger it by tile,
  // integrating the creep rate over the whole interval. An impact or a
  // larger slip immediately promotes both sides to the fast path.
  const period=settlePeriod(b,dt)
  for(let t=0;t<awake.length;t++){
    const due=(phase+t+tick)%period===0
    active[t]=due&&awake[t]?1:awake[t]===2?2:0
    if(awake[t])awake[t]=due?0:1
  }
  const fast=[resistance(b.base,cell,dt,0),resistance(b.snow,cell,dt,0)]
  const slow=[resistance(b.base,cell,dt,period),resistance(b.snow,cell,dt,period)]
  const forward=tick%2===0,diagonal=tick%4<2
  for(let p=0;p<active.length;p++){
    const t=forward?p:active.length-p-1
    if(!active[t])continue
    const [rock,frost]=active[t]===2?fast:slow
    const min=active[t]===2?Math.min(rock.slope+rock.cohesion,frost.slope+frost.cohesion):0
    const h=b.heights
    const x=t%cols*block,z=Math.floor(t/cols)*block
    const right=Math.min(nx,x+block),bottom=Math.min(nz,z+block)
    for(let v=z;v<bottom;v++){
      const j=forward?v:z+bottom-1-v
      for(let u=x;u<right;u++){
        const i=forward?u:x+right-1-u,k=j*nx+i
        if(i+1<nx&&Math.abs(h[k]-h[k+1])>min)edge(b,k,k+1,1,rock,frost)
        if(j+1<nz){
          if(Math.abs(h[k]-h[k+nx])>min)edge(b,k,k+nx,1,rock,frost)
          if(i+1<nx){
            const a=diagonal?k:k+1,c=diagonal?k+nx+1:k+nx
            if(Math.abs(h[a]-h[c])>min)edge(b,a,c,Math.SQRT2,rock,frost)
          }
        }
      }
    }
    yield
  }
}
