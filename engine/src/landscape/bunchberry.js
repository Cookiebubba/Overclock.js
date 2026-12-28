import {bladeUV,bladeWidth} from './leaf-veins.js'
import {hash} from './noise.js'
import {mix,tint,v,tau,radial,shift,plantShape} from './plant-shape.js'

const up=v(0,1,0),around=radial(up)
const base=[.038,.035,.009],stem=[.101,.17,.026]
const leaf=[.044,.17,.014],lime=[.174,.34,.021]
const ivory=[.72,.74,.617],heart=[.39,.426,.116],stigma=[.054,.012,.016]

// The secondary veins run around the margin, then meet the midrib
// at the tip. Extend the points of the four bracts beyond the blade.
function blade(mesh,lod,centre,angle,reach,pigment,rise,twist,bract=false){
  const a=around(angle),b=v().crossVectors(a,up)
  const breadth=reach*(bract?.436:.316)*(lod===3?1.102:lod===2?1.051:1)
  const axis=s=>shift(centre,a,s*reach,b,s*s*twist*reach*.12,
    up,reach*s*(rise-(bract?.21:.53)*s*s))
  const low=tint(pigment,bract?.87:.52)
  if(lod===3){
    const point=shift(axis(.49),up,reach*.088)
    mesh.point(point,centre,b,breadth*1.23,pigment,low)
    mesh.point(point,axis(1),b,breadth*1.23,pigment,pigment)
    return
  }
  const rows=[18,8,5][lod],columns=[10,4,2][lod]
  mesh.sheet(rows,columns,(t,u)=>{
    const d=Math.abs(u)
    const w=breadth*(bract?.023+.977*Math.sin(Math.PI*t**1.18)**.72:bladeWidth(t))
    const s=t*(1-.26*(1-d)*Math.sin(.77*Math.PI*t)*(bract?.31:.16))
    const cross=u*(1+.035*Math.sin(t*14+twist+u*3))
    const bend=.23*d+.074*Math.sin(9*t+d*.9)*d+twist*u*(.9*t-.28)
    const height=bract?bend*.48:bend*(lod===2?1.37:1)-(d===0?.036:0)+.024*Math.sin(t*31+u*6+angle)
    const warmth=bract?1-.029*d:1.01+.153*d+.085*Math.cos(39*t+3*u+angle)
    const c=mix(low,pigment,Math.min(1,t*3.7))
    return [shift(axis(s),b,w*cross,up,w*height),tint(c,warmth),bract?null:bladeUV(t,u)]
  })
}

function head(mesh,lod,apex,draw){
  const yaw=tau*draw(13),size=.016+.006*draw(14)
  for(let i=0;i<4;i++){
    const angle=yaw+tau*(i+.082*draw(i+15))/4
    const reach=size*(.85+.19*draw(i+20))
    const bud=mix(heart,ivory,.79+.19*draw(i+25))
    const a=shift(apex,up,(i%2)*.0017-.002)
    blade(mesh,lod,a,angle,reach,bud,.19+.14*draw(i+30),draw(i+35)-.5,true)
  }
  if(lod>=2)return
  // The conspicuous white parts surround numerous tiny flowers.
  // Open ones leave a dark stigma above the yellow-green centre.
  const n=14+Math.floor(6*draw(40))
  for(let i=0;i<n;i++){
    const k=i*5+42,t=Math.sqrt((i+.16)/n)
    const a=around(i*2.4+yaw)
    const p=shift(apex,a,t*size*.273,up,-.001)
    const r=.0008+.0005*draw(k)
    const tip=shift(p,a,.0006*t,up,.0041-.0019*t*t)
    if(lod){
      mesh.point(p,tip,v().crossVectors(a,up),r,heart,stigma)
      continue
    }
    mesh.stalk(s=>p.clone().lerp(tip,s),3,6,s=>r*(.71+.42*Math.sin(Math.PI*s)-.27*s**3),
      s=>mix(heart,draw(k+1)>.22?stigma:ivory,s**3))
    const end=shift(tip,up,r*.59)
    mesh.stalk(s=>tip.clone().lerp(end,s),2,4,s=>r*(.41-.36*s*s),()=>stigma)
  }
}

export function bunchberry(form){
  const height=.142,n=2+form%3
  function shape(lod){
    const mesh=plantShape({mapped:true})
    for(let i=0;i<n;i++){
      const draw=k=>hash(i+677,form+851,k+1907)/4294967296
      const a=around(i*2.4+draw(0)),b=v().crossVectors(a,up)
      const top=i?height*(.62+.31*draw(1)):height
      const spread=i?.056+.041*draw(2):0
      const lean=.012+.036*draw(3),bow=.022*(draw(4)-.5)
      const flowering=draw(5)<.31&&form%4!==0
      const path=t=>shift(v(0,top*t-.016*(1-t),0),a,spread+lean*t*(1-.39*t),b,bow*t*(1-t)*4)
      mesh.stalk(path,[12,6,3,1][lod],[6,4,3,3][lod],t=>.0013-.00064*t,
        (t,angle)=>tint(mix(base,stem,t),.94+.06*Math.cos(angle*3)))
      const level=flowering?.831:1
      const count=flowering||draw(6)>.53?6:4
      const yaw=tau*draw(7),colour=mix(leaf,lime,.68*draw(8))
      const length=.048+.026*draw(9)
      for(let j=0;j<count;j++){
        const k=j*8+151
        const centre=path(level-.032*(j%3))
        const angle=yaw+tau*(j+.17*draw(k))/count
        const size=length*(.76+.28*draw(k+1))*(count===6&&j%3===1?.71:1)
        blade(mesh,lod,centre,angle,size,tint(colour,.76+.37*draw(k+2)),.29+.46*draw(k+3),draw(k+4)-.5)
      }
      if(lod<2)for(let j=0;j<2;j++)
        blade(mesh,lod+1,path(.39),yaw+.51+j*Math.PI,.022,tint(leaf,.74),.59,j-.5)
      if(flowering)head(mesh,lod,path(1),draw)
    }
    return mesh.geometry()
  }
  return {height,shape,detail:{thresholds:[271,121,45],shadowThresholds:[144,68,25],minShadowPixels:12}}
}
