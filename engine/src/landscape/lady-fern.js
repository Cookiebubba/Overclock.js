import {hash} from './noise.js'
import {mix,tint,v,tau,radial,shift,plantShape} from './plant-shape.js'

const up=v(0,1,0),around=radial(up)
const base=[.054,.032,.009],joint=[.182,.227,.036],dark=[.034,.101,.018],newLeaf=[.139,.255,.019]
const mid=[.092,.178,.011],lime=[.22,.36,.047]
const pi=Math.PI

// Pinnae grow to either side of the rachis. Each in turn carries
// smaller leaflets, with the first pair larger than their neighbours.
// Keep their fold and a toothed edge at the closest distance.
function pinna(mesh,lod,root,side,tip,normal,length,colour,phase){
  const n=4+Math.ceil(length*79)
  const width=.00097+length*.104
  const bend=length*(.073+.048*Math.sin(phase))
  const path=t=>shift(root,side,t*length,tip,length*.24*t*t,normal,bend*t*(1.39-1.94*t))
  const edge=t=>width*(1-.86*t**1.46)
  const older=tint(colour,.83)
  if(lod>=2){
    mesh.sheet(lod===2?5:2,1,(t,u)=>{
      const w=edge(t)*(t===1?.17:t===0?.61:lod===2?.9:1.06)
      return [shift(path(t),tip,u*w,normal,u*width*(t-.42)*.4),t?colour:older]
    })
    return
  }
  mesh.sheet(lod?4:9,1,(t,u)=>{
    const w=edge(t)*(.18+.32*t*t)
    return [shift(path(t),tip,u*w),mix(joint,colour,t)]
  })
  for(let i=0;i<n;i++)for(const sign of [-1,1]){
    const t=(i+(sign===1?.73:.37))/n
    const at=path(t)
    const reach=edge(t)*(1.16+.17*Math.cos(i*6.82+phase+sign))
    const lift=Math.sin(phase+i+sign)*.23
    const axis=shift(tip.clone().multiplyScalar(sign),side,.42+.65*t,normal,lift).normalize()
    const cross=v().crossVectors(axis,normal).normalize()
    const half=length/n*(.39+.23*t)
    const light=tint(colour,.92+.17*Math.sin(phase+i*2.4+sign))
    if(lod){
      mesh.point(at,shift(at,axis,reach*1.16),cross,half*1.57,older,light)
      continue
    }
    mesh.sheet(6,2,(s,u)=>{
      const notch=1-.24*Math.cos(s*pi*6+phase)*Math.abs(u)
      const w=half*notch*(.61+.39*Math.sin(pi*s))*(1-.96*s**5)
      const q=shift(at,axis,s*reach,side,s*s*reach*.21,normal,reach*(.094*Math.abs(u)-.13*s*s))
      return [shift(q,cross,u*w),tint(mix(older,light,s),u===0?1.19:.9+.07*s)]
    })
  }
}

function frond(mesh,lod,i,age,draw){
  const a=around(i*2.4+.66*draw(0)),b=v().crossVectors(a,up)
  const lean=.026+.39*age+.13*draw(1)
  const arc=.49+1.69*age+.23*draw(2)
  const length=.506+.146*draw(3)+.16*age
  const r=length/arc
  const twist=.82*draw(4)-.41,phase=tau*draw(5)
  const side=.048*(draw(6)-.5)
  const path=t=>{
    const angle=lean+arc*t
    const x=r*(Math.cos(lean)-Math.cos(angle))+.019*age
    const y=r*(Math.sin(angle)-Math.sin(lean))-.022
    return shift(v(0,y,0),a,x,b,side*t*t+.009*t*Math.sin(8*t+phase))
  }
  const young=mix(newLeaf,lime,draw(7)*.53)
  const green=mix(young,mix(mid,dark,draw(8)),age)
  const main=tint(mix(green,joint,.54),1.12)
  const segments=[24,13,8,5][lod]
  mesh.stalk(path,segments,[6,4,3,3][lod],t=>.0021-.00172*t,
    (t,angle)=>tint(mix(base,main,Math.min(1,t*3.3)),.89+.11*Math.cos(3*angle)))
  const pairs=16+Math.floor(6*draw(9)),start=.189+.11*draw(10)
  const half=length*(.115+.057*draw(11))
  for(let j=0;j<pairs;j++)for(const sign of [-1,1]){
    const k=32+10*j+(sign+1)*2
    const s=(j+(sign<0?.32:.68)+.17*(draw(k)-.5))/pairs
    const t=start+s*(1-start)
    // Attach to the actual straight segment at this level. An analytic
    // point on the curve can hang in mid-air near a coarse bend.
    const row=Math.floor(t*segments)
    const origin=path(row/segments).lerp(path((row+1)/segments),t*segments-row)
    const axis=path(t+.002).sub(path(t-.002)).normalize()
    // The upper face of an arch stays on the inside as it curls down.
    const face=v().crossVectors(b,axis).normalize()
    const tilt=twist*(t-.3)+.19*Math.cos(phase+6*t)
    const lateral=shift(b.clone().multiplyScalar(sign),face,.116+tilt*sign+.24*(draw(k+1)-.5))
    const point=shift(lateral,axis,.19+.9*s**3+.26*draw(k+2)).normalize()
    const extent=half*(.37*(1-s)+.77*Math.sin(pi*s**.86)**.76)*(.88+.22*draw(k+3))
    const tip=v().crossVectors(point,face).multiplyScalar(-sign).normalize()
    const light=tint(green,.77+.32*draw(k+4)+.17*s)
    pinna(mesh,lod,origin,point,tip,face,extent,light,phase+3.1*j+.7*sign)
  }
}

export function ladyFern(form){
  const height=.49,n=7+form%4
  function shape(lod){
    const mesh=plantShape()
    for(let i=0;i<n;i++)frond(mesh,lod,i,i/n,k=>hash(i+4301,form+2131,k+148)/4294967296)
    return mesh.geometry()
  }
  return {height,shape,detail:{thresholds:[413,184,65],shadowThresholds:[412,182,49],minShadowPixels:16}}
}
