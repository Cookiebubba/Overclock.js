import {CatmullRomCurve3,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {hash} from './noise.js'

const point=(a,r,y=0)=>new Vector3(Math.sin(a)*r,y,Math.cos(a)*r)
const pi=Math.PI

// The roots change direction as they leave the flared foot of a
// tree. Broad roots turn back into the shallow layer where they grew.
// The smaller ones twist round them. The freshly exposed side is -Y.
// Positions and thicknesses are in diameters, before the trunk falls.
export function rootPlate({path,girth,length,seed,beach,exposure=0}){
  const roots=[],knots=[]
  const draw=(key,k)=>hash(key+1773,k,seed+511)/4294967296
  const n=(beach?4:7)+Math.floor(draw(0,2)*3)
  const exposed=draw(0,3)*2*pi
  const gaps=Array.from({length:n},(_,i)=>.44+draw(0,i+4)**1.8*1.18)
  const turn=2*pi/gaps.reduce((s,d)=>s+d,0)

  function grow(key,order,points,radius,reach){
    const pick=k=>draw(key,k),curve=new CatmullRomCurve3(points)
    const wear=pick(1),shade=(beach?.68:.287)+.176*pick(2)
    const endWidth=(order?.071:.115)+(beach?.47:.162)*pick(3)**2
    roots.push({curve,key,order,radius,reach,wear,shade,endWidth})
    if(order===3||order===2&&(beach||radius<.007)||reach<.19)return
    const count=order===2?1+Math.floor(pick(4)*3):
      order===1?Math.floor(pick(4)*(beach?1.32+1.82*exposure:4.2)+(beach?0:1)):
        Math.floor((beach?.7+1.15*exposure:3.2)+pick(4)*(beach?1.8+2.2*exposure:4.5))
    for(let j=0;j<count;j++){
      const id=key*8+j+1,roll=k=>draw(id,k+9)
      const t=.19+.71*(j+roll(0))/count
      const base=curve.getPoint(t),axis=curve.getTangent(t)
      const angle=Math.atan2(axis.x,axis.z)
      const side=roll(1)<.5?-1:1
      const fork=angle+side*(.62+1.35*roll(2))
      const extent=order===2?.19+.87*roll(3):order?.24+1.13*roll(3):(.41+Math.min(1.72,reach*.7)*roll(3))
      const width=Math.max(.006,radius*(.18+.34*roll(4))*(1-.57*t))
      const drop=roll(5)*1.32-.85,twist=roll(6)*2.9-1.45
      const m=order?5:6,branch=[base]
      for(let i=1;i<=m;i++){
        const f=i/m
        const yaw=fork+twist*f+(roll(6+i)-.5)*(order?1.89:1.14)
        const pitch=drop+.57*Math.sin(f*6+3*roll(16))+(roll(16+i)-.5)*.71
        const next=branch[i-1].clone().addScaledVector(point(yaw,1,pitch),extent/m)
        branch.push(next)
      }
      grow(id,order+1,branch,width,extent)
    }
  }

  let a=exposed
  for(let j=0;j<n;j++){
    const key=153+j,pick=k=>draw(key,k+35)
    a+=turn*gaps[j]
    const supply=.5+.5*Math.cos(a-exposed)
    const thick=(.11+.092*pick(2)+.096*supply)*(1+exposure*(.08+.21*supply))
    const rise=.18+.79*pick(3),t=rise/length
    const base=path(t),r=girth(t),pad=point(a,r-1.31*thick)
    const reach=(beach?.5+.21*exposure:1.01)+pick(4)**.86*(beach?1.14+.91*exposure:2.84)*(.64+.55*supply)
    const down=rise+.28+.85*pick(5)
    const swing=pick(6)*2.05-1.025
    const twist=pick(7)*2*pi
    const points=[base.clone().add(pad)]
    for(let i=1;i<=8;i++){
      const f=i/8
      const yaw=a+swing*f+.55*Math.sin(7*f+twist)+(pick(8+i)-.5)*.92
      const dx=(i===1?thick*1.28:0)+reach*(.085+pick(18+i)*.08)
      const h=down*((1-f)**2-(1-(i-1)/8)**2)+dx*(.38*Math.sin(10*f+twist)+(pick(27+i)-.5)*.73)
      points.push(points[i-1].clone().add(point(yaw,dx,h)))
    }
    knots.push({t,a,r,radius:thick,root:true})
    grow(key,0,points,thick,reach)
  }
  // Small roots pulled straight from the bottom cross over the
  // heavier lateral roots. Most of these tear off on a beach.
  if(!beach)for(let j=0;j<33;j++){
    const key=16001+j,pick=k=>draw(key,k+39)
    const angle=exposed+(j+pick(1))*2*pi/33
    const points=[path(0).add(point(angle,.44*pick(2),.145))]
    const extent=.89+1.91*pick(3),bend=2.4*pick(4)-1.2
    const depth=.7+.69*pick(5),phase=2*pi*pick(6)
    for(let i=1;i<=9;i++){
      const t=i/9
      const yaw=angle+bend*t+.76*Math.cos(9*t+phase)+1.61*(pick(11+i)-.5)
      const h=depth*((1-t)**4-(1-(i-1)/9)**4)+.4*(pick(22+i)-.5)
      points.push(points[i-1].clone().add(point(yaw,extent/9,h)))
    }
    grow(key,2,points,.016+.059*pick(7)**2,extent)
  }
  return {roots,knots}
}
