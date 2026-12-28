import {hash} from './noise.js'
import {v,shift,tau,mix,tint,radial,plantShape} from './plant-shape.js'

const older=[.031,.054,.018],newer=[.104,.174,.034],blue=[.033,.066,.034]
const bark=[.067,.021,.007],bud=[.23,.087,.016]
const clamp=x=>Math.max(0,Math.min(1,x))

// Work in a one-unit frame. +Y runs from the wood towards the tip,
// X is the spread of the fan, Z gives the crown its depth. Small and
// large fans can have very different numbers of growing points.
export function coniferSpray(style,length,{needle=.021,width=.00139,pitch=.00074,leaderClearance=0}={},form=0){
  const bare=style==='bare',drape=style==='drape',fresh=style==='tip',dense=style==='inner'
  if(!['fan','leader','drape','bare','tip','inner'].includes(style))throw RangeError('Unknown spray '+style)
  if(![length,needle,width,pitch].every(x=>Number.isFinite(x)&&x>0)||
      length/needle<3||length/pitch>1750||width/needle>.4)
    throw RangeError('Invalid needle dimensions')
  if(!Number.isFinite(leaderClearance)||leaderClearance<0||leaderClearance>1)
    throw RangeError('Invalid leader clearance')
  const small=length<.22,large=length>.49
  const reach=needle/length,thick=width/length,step=pitch/length
  const seed=form*4099+style.charCodeAt(0)*37+style.length*901+Math.round(length*1000)
  const draw=(i,j)=>hash(i,j,seed)/4294967296
  // Every level samples the same stems, growing points and spiral.
  // Only the sections of a needle and the stride along the twig vary.
  function shape(level,{spine}={}){
    const mesh=plantShape()
    const stride=[1,1,3,7][level]
    let serial=0
    function twig(base,delta,bow,order,age){
      const id=++serial,r=k=>draw(id,k)
      const steps=Math.max(2,Math.ceil(delta.length()*[17,13,9,6,6][level]))
      const path=t=>shift(base,delta,t,bow,4*t*(1-t))
      const segment=t=>{
        const m=Math.min(steps-1,Math.floor(t*steps))
        return path(m/steps).lerp(path((m+1)/steps),t*steps-m)
      }
      const axis=t=>shift(delta,bow,4-8*t).normalize()
      const size=thick*(order===0?(large?2.54:1.59):order===1?1.28:.82)
      const radius=t=>size*(1-t)+thick*.66*t
      const end=mix(bud,newer,fresh?.57:.21)
      if(level<4)mesh.stalk(path,steps,[6,4,3,3][level],radius,(t,a)=>
        tint(mix(bark,end,t*t*t),(.51+.27*r(7))*(1+.22*Math.cos(a)+.23*Math.sin(42*t+a))))
      const flush=bare?0:clamp((fresh?.67:.13)+.69*r(1)-age*.47)
      const shade=tint(mix(older,blue,.09+.64*r(0)),(dense?.72:.85)+r(3)*.32)
      // The unfoliated brown section is longer on old, inner twigs.
      const start=bare?.72+.24*r(9):clamp(age*.25+.09*r(10)+(order?0:.015))
      // Trace only the part carrying needles. Leave the thinner,
      // exposed wood at the base to the ordinary texture filter.
      if(!order&&spine){
        spine.push(segment(start))
        for(let i=Math.floor(start*steps)+1;i<=steps;i++)spine.push(path(i/steps))
      }
      if(level===4){
        // At a few pixels across, form the envelope of each tuft.
        // Follow the real stem. Twist around it and taper the ends
        // independently so the whole fan cannot turn edge-on at once.
        const side=radial(axis(.5))(tau*r(6))
        mesh.point(base,segment(Math.min(1,start+.18)),side,size*1.64,tint(bark,.57),bark)
        const segments=Math.max(2,Math.round(steps*1.5*(1-start)))
        for(const turn of [0,Math.PI/2])mesh.sheet(segments,1,(s,u)=>{
          const t=start+(1-start)*s
          const dir=axis(t),face=radial(dir)(tau*r(6)+turn+(s-.5)*(1.38+r(5)))
          // A solid strip loses less area head-on than the open
          // spiral, especially in curtains of parallel shoots.
          const weight=1-(drape?.26:.18)*Math.abs(dir.x*face.y-dir.y*face.x)
            +(drape?0:.076)*Math.abs(dir.y*face.z-dir.z*face.y)
          const spread=reach*(large?.492:small?.4:.45)*weight*
            (.82+.34*r(12))*Math.min(.41+s*4,1,1.16-.87*s**4)
          const bright=flush*clamp((t-.66)*3.5)
          return [shift(segment(t),face,u*spread,axis(t),reach*s*.52),
            tint(mix(shade,newer,bright),.47+.48*s+.23*u)]
        })
        return segment
      }
      const n=Math.ceil(delta.length()*(1-start)/step)
      // Clamp buds to the actual end of the axis. The swollen base
      // and browned cap remain visible among the opening needles.
      if(level<2&&!bare){
        const a=path(1),dir=axis(1),l=reach*(.21+.29*flush)
        mesh.stalk(t=>shift(a,dir,l*t),level?2:4,level?4:7,
          t=>thick*(.13+(1.13+flush*.46)*Math.sin(.67+t*2.45)),
          (t,u)=>tint(mix(mix(bud,newer,flush),bud,t*t),.73+.22*Math.cos(3*u+t)))
      }
      const roll=tau*r(8),twist=r(14)<.5?2.39996:-2.39996
      for(let k=0;k<n;k+=stride){
        const j=21+k*6
        const t=start+(1-start)*(k+.14+.72*r(j))/n
        const direction=axis(t)
        // Place the root on the rendered segment, including on coarse
        // curves. The leaf bends towards the twig tip as it opens.
        const p=segment(t)
        const a=roll+k*twist+.38*r(j+1)
        const arm=radial(direction)(a)
        const side=v().crossVectors(arm,direction).normalize()
        const juvenile=flush*clamp((t-.63)*3.7)
        const angle=.65+.48*r(j+2)-.21*juvenile-.34*t**6
        const l=reach*(.81+.37*r(j+3))*(1-.2*juvenile)
        const w=thick*(.88+.23*r(j+4))
        const pigment=tint(mix(shade,newer,juvenile),(.53+.57*t)*(.75+.66*r(j+5)))
        const tip=tint(pigment,1.38),bottom=tint(pigment,.47)
        const root=shift(p,arm,radius(t)*.28)
        const out=l*Math.sin(angle),forward=l*Math.cos(angle)
        if(level>=2){
          mesh.point(root,shift(root,arm,out,direction,forward),side,w*(level===2?2.91:5.31),bottom,tip)
        }else{
          const curve=l*.08
          mesh.sheet(level?1:2,level?1:2,(s,u)=>{
            const fold=level?0:Math.abs(u)*(1-s*s)*w*.43
            const half=w*(level?.8-.56*s:.45+.27*s-.66*s**5)
            return [shift(root,arm,out*s+curve*4*s*(1-s)-fold,direction,forward*s,side,half*u),
              mix(bottom,tip,Math.sqrt(s))]
          })
        }
      }
      return segment
    }
    const leader=twig(v(0,-.011,0),v(0,.999,0),v((draw(0,1)-.5)*.125,0,(draw(0,2)-.5)*.17),0,.87)
    const pairs=small?2:large?(dense?9:bare?4:7):dense?6:4
    // On a pendant spray, a set of descending twigs forks off a
    // short horizontal arm. On the other forms laterals alternate
    // along the leader and the youngest ones are nearest its end.
    for(const side of [-1,1]){
      const order=side<0?1:2
      const arm=drape?twig(leader(.03),v(.424*side,.059,.035),v(.01,-.038,.045),1,1):leader
      for(let i=0;i<pairs;i++){
        const r=k=>draw(5461+order*pairs+i,k)
        const u=(i+.16+.65*r(0))/pairs
        const t=drape?u:.051+u*.847
        const p=arm(t)
        const span=(.21+.193*r(1))*(1-u*u*.64)
        const spread=drape?side*(r(2)-.52)*.15:side*span
        const y=drape?(.52+.39*r(3))*(1-.34*u):(.21+.198*r(3))*(1-.37*u)
        const depth=(r(4)-.5)*(drape?.33:.37)
        const delta=v(spread,y,depth),arc=v(side*(.024+.021*r(5)),-.034,(r(6)-.39)*.103)
        // The upper laterals of a leader are short, upright shoots.
        // Keep them below the bud, with needles close to the stem.
        if(style==='leader'&&t>1-leaderClearance){
          const scale=.52*(1-t)
          delta.set(spread*scale,Math.min(y*.79,.96-t),depth*scale)
          arc.multiplyScalar(scale)
        }
        const limb=twig(p,delta,arc,1,bare?1:.26+.52*(1-u))
        const count=small||bare||style==='leader'?0:large?(dense?5:3):dense?2:1
        for(let b=0;b<count;b++){
          const j=b*4+8
          const s=.21+.58*(b+r(j)*.83)/count
          const sign=(b%2?-1:1)*side
          const d=(.126+.12*r(j+1))*(1-s*.32)
          const a=delta.clone().normalize()
          const ray=radial(a)(sign*.93+(r(j+2)-.5)*1.67).multiplyScalar(d*sign*.72)
          twig(limb(s),ray.addScaledVector(a,d*.84),
            v((r(j+3)-.5)*.037,0,.027*sign),2,.041+.42*(1-u))
        }
      }
    }
    return mesh.geometry()
  }
  const density=length/.67
  const detail={thresholds:[765*density,431*density,194*density,117*density],
    shadowThresholds:[860*density,465*density,266*density,137*density]}
  return {shape,detail}
}
