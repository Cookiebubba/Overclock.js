import {hash,noise} from './noise.js'

const unit=t=>Math.max(0,Math.min(1,t))
const fall=x=>unit(1-x*x)**2
const ramp=t=>{t=unit(t);return t*t*(3-2*t)}
const turn=Math.PI*2

export function washedSettings(value){
  const {channels=1,breaks=1,limbs=1}=value??{}
  if(!value||typeof value!=='object'||Array.isArray(value)||
    ![channels,breaks,limbs].every(v=>Number.isFinite(v)&&v>=0&&v<=1))
    throw RangeError('Invalid washed wood')
  return {channels,breaks,limbs}
}

// A torn surface sampled in the cross section of the wood. Use long
// bands with short steps along them. Both the outer rim and the end
// disk sample this function, including their lower detail versions.
function fracture(seed){
  const pick=i=>hash(i,seed,593)/4294967296
  const angle=turn*pick(0),c=Math.cos(angle),s=Math.sin(angle)
  const skew=.143+.249*pick(1)
  const width=.29+.38*pick(2)
  const px=.82*pick(3)-.41,pz=.62*pick(4)-.31
  const step=.18+.25*pick(5)
  const face=pick(6)*.49-.33
  const fibres=4.5+pick(7)*5.2
  return (x,z)=>{
    const u=x*c-z*s,v=x*s+z*c
    const split=u+.23*noise(u*1.58,v*1.33,seed)
    const ledge=ramp((split-face)*6.7+.5)
    const gouge=fall((split-px)/width)*fall((v-pz)*1.13)
    const veins=noise(split*fibres,v*2.24,seed+10)
    const fine=noise(split*18,v*6.6,seed+11)
    const height=skew*v+step*(ledge-.5)-.4*gouge+.239*veins+.089*fine
    return {height:Math.max(-.72,Math.min(.69,height)),shade:1.15-.48*gouge+.45*veins+.37*fine,
      across:v+.036*veins,along:u}
  }
}

// Furrows mostly run along the trunk. The angular centre and the
// extent along the log belong to the wood, independent of the number
// of rings or the texture. Wider scars reveal pale fibres at the lips.
export function washedProfile(seed,roots,options){
  const {channels,breaks,limbs}=options
  const pick=i=>hash(i,seed,586)/4294967296
  const low=fracture(seed+129),high=fracture(seed+174)
  const phase=turn*pick(0),power=.46+.54*pick(1)
  const cp=Math.cos(phase),sp=Math.sin(phase)
  const flutes=[]
  const count=5+Math.floor(6*pick(2))
  for(let i=0;i<count;i++){
    const v=j=>pick(36+10*i+j)
    const arc=i<2?.32+.315*v(0):.063+.16*v(0)
    const a=turn*(i+.83*v(1))/count
    flutes.push({a,arc,t:i<2?i:v(2),span:.23+.58*v(3),depth:i<2?.28+.22*v(4):.103+.15*v(4)})
  }

  const offset=t=>.15*Math.sin(t*4.8+phase)+.14*Math.sin(t*9.8+phase*2)
  const centre=t=>.73*Math.sin(t*4.22+phase)+.35*Math.cos(t*15.6+phase)
  const swell=t=>1+channels*(.12*power*centre(t)+(roots?.22:.105)*Math.exp(-t*11))
  function section(t){
    const scars=[]
    for(const f of flutes){
      const amount=fall((t-f.t)/f.span)
      if(!amount)continue
      const a=f.a+.15*Math.sin(t*13+f.a)+.13*centre(t)
      const w=f.arc*(.54+.46*amount)
      scars.push({s:Math.sin(a),c:Math.cos(a),amount,inv:1/(w*w),depth:f.depth})
    }
    const base=1+.03*centre(t)
    return (s,c,rough)=>{
      const x=s*cp-c*sp
      let depth=0,lip=0,drag=0
      for(const f of scars){
        const d=((s-f.s)**2+(c-f.c)**2)*f.inv
        if(d>=2.56)continue
        const k=f.amount*unit(1-d)**2
        depth=Math.max(depth,f.depth*k)
        const ridge=f.amount*fall((d-.92)/1.32)
        lip=Math.max(lip,ridge)
        drag+=ridge*(s*f.c-c*f.s)
      }
      const scale=base+.094*power*(x*x*2-1)+.09*lip-depth*(.92+.62*rough)
      return {scale:1+channels*(scale-1),shade:1+channels*(.18*lip-1.18*depth),
        drift:channels*.085*drag,scar:channels*(depth+.36*lip)}
    }
  }
  function cut(t,s,c){
    const hit=(t?high:low)(s,c)
    const amount=breaks*(roots&&!t?.35:1)
    return {across:hit.across,along:hit.along,height:hit.height*amount,shade:1+amount*(hit.shade-1),amount}
  }
  return {section,swell,cut,offset,channels,breaks,limbs}
}
