import {noise} from './noise.js'

const smooth=t=>t<=0?0:t>=1?1:t*t*(3-2*t)
const tau=2*Math.PI

// The finest and coarsest pieces share long pockets parallel to
// shore. Within one of these pockets the two grades favour different
// seams. Absolute bank distance keeps the spacing in metres even on
// a very wide terrace. A small side channel can split a pocket.
export function shingleBand(x,z,bank,seed){
  const braid=noise(x/4.16,z/5.72,seed+581)
  const run=noise(bank*.72+1.16*braid,z*.194,seed+582)
  const ripple=noise(bank*2.38+.84*braid,z*.73,seed+583)
  const lobe=noise(x*1.24,z*1.58,seed+584)
  return smooth(.594+2.42*run+1.54*braid+.83*ripple+.89*lobe)
}

// Long axes tend to lie across the current. The broad faces of
// flatter stones dip upstream in patches. Retain a mix of rounded
// pieces and split slabs. On a lake beach keep the mixed shapes
// without forcing alignment to the nearby river.
export function settleStone(ground,seed,x,z,river,band,amount,aspect,turn,wear,lean,roll){
  const a=amount*(.67+.33*band)
  const plate=a*smooth(1.17-1.21*roll)
  const flat=1-.136*a-.462*plate
  const across=1-a*(.016+.176*lean**2)
  const face=wear*(1-.267*plate)-.117*a*lean
  const sink=a*(.027+.143*roll**1.31)
  const current=river*smooth(.72+noise(x*.67,z*.82,seed+585)*1.68)
  if(!current)return {turn,flat,across,face,sink,tx:0,tz:0}
  const yaw=Math.atan(ground.channelSlope(x,z))
  const delta=yaw/tau-turn
  const fit=current*(.21*a+.79*plate)
  // Nearest of the two equivalent cross-current directions. Keep
  // headings in turns and take the short arc across zero.
  turn+=fit*(delta-.5*Math.round(delta*2))
  turn-=Math.floor(turn)
  const dip=fit*(.086+.367*lean)*(.47+.53*aspect)
  return {turn,flat,across,face,sink,tx:dip*Math.sin(yaw),tz:dip*Math.cos(yaw)}
}
