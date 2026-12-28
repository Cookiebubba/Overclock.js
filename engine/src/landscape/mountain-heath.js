import {hash} from './noise.js'
import {bellUV,evergreenUV,glandUV,sepalUV} from './bell-veins.js'
import {mix,tint,v,tau,radial,shift,plantShape} from './plant-shape.js'

const up=v(0,1,0),around=radial(up)
const old=[.083,.027,.009],twig=[.204,.06,.014],brown=[.146,.054,.017]
const deep=[.006,.029,.009],green=[.013,.083,.023],lime=[.163,.326,.02]
const red=[.532,.075,.115],wine=[.163,.004,.052],rose=[.47,.027,.331],pink=[.963,.252,.786]
const pollen=[.59,.199,.026],style=[.435,.065,.098]

// Narrow evergreen blades. Roll both margins underneath, leaving
// a dark groove between them. The newest leaves point up the shoot.
function blade(mesh,lod,p,along,out,length,width,lift,colour,turn){
  const side=v().crossVectors(along,out)
  const reach=length*Math.sqrt(1-lift*lift)
  const tip=shift(p,out,reach,along,length*lift,side,turn*length)
  const base=tint(colour,.46)
  if(lod===2){
    mesh.point(p,tip,side,2.75*width,tint(colour,.84),colour)
    return
  }
  const line=t=>shift(p,out,reach*t,along,length*t*(lift-.131*(1-t)),side,turn*length*t*t)
  const n=along.clone().multiplyScalar(reach/length).addScaledVector(out,-lift)
  if(lod===1){
    mesh.sheet(3,1,(t,u)=>{
      const w=width*(t===0?.31:t===1?.54:1.23)
      return [shift(line(t),side,w*u,n,u*w*turn),t?colour:base,evergreenUV(t,u)]
    })
    return
  }
  // Concentrate the last ring near the rounded tip.
  mesh.sheet(4,8,(s,a)=>{
    const t=s===.75?.913:s===.5?.582:s
    const u=Math.cos(a),y=Math.sin(a)
    const w=width*(.148+.838*Math.sin(Math.PI*t**1.17)**.274)
    const rolled=.278*y-.47*u*u+1.87*u*turn*t
    const c=tint(mix(base,colour,Math.min(1,3*t)),.91+.24*y+.28*u*u)
    return [shift(line(t),side,u*w,n,w*rolled),c,evergreenUV(t,u)]
  },true)
}

// A stem lives for several seasons. Red-brown scales at the old
// joints give way to dense spirals of glossy leaves, then new growth.
function sprig(mesh,lod,path,draw,offset,fork,bloom){
  const start=fork?.11:.498
  const axis=path(1).sub(path(start)).normalize()
  const ring=radial(axis),yaw=draw(offset)*tau
  const fresh=mix(green,lime,(bloom?.18:.39)+.52*draw(offset+1)**2)
  const dark=tint(mix(deep,green,.45*draw(offset+2)),.68+.64*draw(offset+3))
  if(lod===3){
    // Keep the sloping base and crown of each branch. A narrow
    // three-sided shoot takes the place of the individual leaves.
    mesh.sheet(3,3,(t,a)=>{
      const u=t===1/3?(fork?.26:.52):t===2/3?.82:t
      const r=t===0?.0011:t===1?.0018:t===1/3?.00151:.0042+.00138*draw(offset+4)
      const c=t===0?old:t===1?mix(green,fresh,.51):mix(dark,green,t)
      return [shift(path(u),ring(a+yaw),r,axis,t===1?.006:0),tint(c,1.03+.23*Math.sin(a+yaw))]
    },true)
    // Spread the last six fans outwards. A wider stem matched the
    // area from above but made the tuft solid when seen from the side.
    for(let i=0;i<6;i++){
      const centre=path(.64+.06*i)
      const a=ring(yaw+i*2.4),b=ring(yaw+i*2.4+Math.PI/2)
      mesh.point(centre,shift(centre,a,.0145,axis,.0036),b,.0076,dark,green)
    }
    return
  }
  const radius=fork?.0013:.00243
  const joint=mesh.stalk(path,[fork?7:12,fork?4:8,fork?2:4][lod],[6,4,3][lod],
    t=>radius*(1-t)+.00049*t,(t,a)=>tint(mix(old,twig,t),.84+.17*Math.sin(3*a+8*t)))
  if(bloom){
    // Short bracts cup the common base of the red flower stalks.
    // Leave the new shoots above the last whorl of winter foliage.
    for(let i=0;i<9;i++){
      const j=offset+722+i*4,t=i/8
      const p=joint(.97+.029*t)
      const out=ring(yaw+2.4*i+draw(j)*.27)
      blade(mesh,lod,p,axis,out,.0072-.0032*t+.0016*draw(j+1),.00084+.00038*draw(j+2),
        .52+.23*t+.19*draw(j+3),mix(green,fresh,.3+.68*t),.2-t*.4)
    }
  }
  const count=(fork?45:72)+Math.floor(12*draw(offset+5))
  for(let i=0;i<count;i++){
    const k=offset+11+i*8,step=(i+draw(k)*.73)/count
    const t=step*(1.51-.51*step)
    const p=joint(start+(1-start)*t),out=ring(yaw+2.396*i+.36*draw(k+1))
    const faded=t<.21&&draw(k+2)<.63
    const leaf=mix(dark,green,.48*t+.33*draw(k+3))
    const c=faded?mix(brown,old,draw(k+4)):mix(leaf,fresh,t**7)
    const len=(.0089+.0058*draw(k+5))*(1-.49*t**13)*(faded?.61:1)
    const wide=.00068+.00032*draw(k+6)
    const lift=.095+.21*t+.38*t**9+.298*draw(k+7)
    blade(mesh,lod,p,axis,out,len,wide,lift,tint(c,.71+.51*draw(k+2)),.31*(draw(k+4)-.5))
  }
}

// Five lobes are joined for most of the length. The rim opens out
// and turns back, with ten stamens inside the cup.
function bell(mesh,lod,p,axis,draw,k,bud,size,shade){
  const ring=radial(axis),phase=Math.floor(16*draw(k)),yaw=tau*draw(k+1)
  const edge=mix(shade,pink,.5+.45*draw(k+2))
  const centre=t=>shift(p,axis,t*size)
  if(lod===2){
    mesh.sheet(1,4,(t,a)=>[
      shift(centre(t),ring(a+yaw),size*(bud?.287:t?.416:.254)),
      t?edge:shade,undefined,[t?.93:.35,phase]],true)
    return
  }
  const radius=(t,lobe)=>bud?(.067+.291*Math.sin(t*Math.PI)**.56)*(.93+.12*lobe):
    (.144+.213*t+.203*Math.sin(Math.PI*t)+.129*lobe*t**8)*(.962+.076*lobe)
  const roll=(phase%5)*tau/5
  const count=lod?10:35
  const start=mesh.sheet(lod?5:14,count,(t,a)=>{
    const lobe=((1+Math.cos(5*a))*.5)**.66
    const lip=t**6
    const h=t-.195*(1-lobe)*t**4-.091*lobe*t**18+.073*Math.sin(2*a+yaw)*lip
    const side=ring(a+yaw+.125*t)
    const pigment=mix(shade,edge,.18*t+.67*Math.sin(2.46*t)+.17*lobe-.27*lip)
    const c=mix(wine,pigment,.38+.62*Math.min(1,4.6*t))
    const streak=.91+.21*lobe+.099*Math.cos(15*a+1.17*t)
    const r=radius(t,lobe)*(1+.058*Math.sin(3*a+yaw)*t)
    return [shift(centre(bud?t:h),side,r*size),tint(c,streak),bellUV(t,a+roll),[.17+.81*t,phase]]
  },true)
  mesh.fan(centre(.014),wine,start,count,[.5,.25])
  if(lod)return
  // The red calyx hugs the back of the bell. Follow the same radius
  // on buds and open flowers so no sepal floats beside a small bud.
  for(let i=0;i<5;i++){
    const angle=yaw+tau*(i+.5)/5
    mesh.sheet(5,4,(t,u)=>{
      const a=angle+u*(.04+.57*Math.sin((.29+.7*t)*Math.PI)**.56)
      const h=.361*t-.061-.103*u*u*t
      const r=h>0?radius(h,.62)*size:.00043+((bud?.067:.144)*size-.00043)*t*5.8
      const point=shift(centre(h),ring(a),r+.00024-.00018*u*u)
      return [point,tint(mix(red,style,.48*t+.21*Math.abs(u)),.88+.47*t+.14*u),sepalUV(t,u)]
    })
  }
  if(bud)return
  for(let i=0;i<10;i++){
    const a=ring(yaw+tau*i/10)
    const t=.57+draw(k+3+i)*.19
    mesh.stalk(u=>shift(centre(t*u),a,size*(.076+.152*u)),4,3,
      u=>u<.75?.000117:.000238,u=>u<.75?style:u===1?pollen:wine)
  }
  mesh.stalk(t=>centre(t*1.24),4,5,t=>t===1?.000242:.00014,t=>t===1?wine:style)
}

// The youngest buds are raised over a fan of open nodding bells.
// Curve the last part of each pedicel into the axis of its flower.
function cluster(mesh,lod,origin,draw,state){
  const count=4+Math.floor(draw(21)*5),yaw=tau*draw(22)
  const shade=mix(rose,pink,.38*draw(23))
  const bud=state==='buds'
  if(lod===3){
    const top=shift(origin,up,bud?.021:.02)
    mesh.stalk(t=>origin.clone().lerp(top,t),1,3,t=>t?.0018:.00085,()=>red)
    for(let i=0;i<3;i++){
      const a=around(yaw+tau*i/3),b=v().crossVectors(a,up)
      const end=shift(top,a,bud?.005:.011,up,bud?.002:-.006)
      mesh.sheet(1,1,(t,u)=>[shift(top.clone().lerp(end,t),b,u*(t?.00565:.00233)),
        t?mix(shade,pink,.38):wine,undefined,[.61,i]])
    }
    return
  }
  for(let i=0;i<count;i++){
    const k=81+i*50,angle=yaw+tau*(i+.49*draw(k))/count
    const a=around(angle),b=v().crossVectors(a,up)
    const closed=bud||draw(k+1)<.16
    const size=(closed?.0046:.0063)+.0024*draw(k+2)
    const axis=shift(a,up,closed?1.38*draw(k+3):-.62-3.12*draw(k+3),b,.54*draw(k+4)-.27).normalize()
    const end=shift(origin,a,(closed?.005:.011)+.007*draw(k+5),up,(closed?.012:.004)+.014*draw(k+6))
    const p1=shift(origin,up,.011,a,.0007),p2=shift(end,axis,closed?-.005:-.011)
    const line=t=>{
      const u=1-t
      return shift(origin.clone().multiplyScalar(u**3),p1,3*t*u*u,p2,3*t*t*u,end,t**3)
    }
    mesh.stalk(line,[13,5,2][lod],lod?3:6,t=>.000319+.00013*t**5,
      (t,angle)=>tint(mix(wine,red,.53+.47*t),1.09+.27*Math.sin(2*angle+38*t)),
      (t,a)=>glandUV(t,Math.cos(a+yaw)))
    if(!lod){
      for(let j=0;j<44;j++){
        const t=(j+.5)/44,along=line(t+.005).sub(line(t-.005)).normalize()
        const ray=radial(along)(j*2.4)
        const p=shift(line(t),ray,.000251+.00011*t**5)
        const tip=shift(p,ray,.00021+draw(k+22+j%22)*.00026,along,.00012)
        mesh.point(p,tip,v().crossVectors(ray,along),.000115,red,[.988,.762,.308])
      }
    }
    bell(mesh,lod,end,axis,draw,k+8,closed,size,shade)
  }
}

// One rooted tuft of Phyllodoce empetriformis. Several generations
// of ascending shoots share a low woody base. Keep the fork junctions
// on a ring common to all stem meshes and the same tip at every level.
export function mountainHeath(form,forms=12){
  const height=.196,draw=k=>hash(form+375,5411,k+2943)/4294967296
  const n=8+Math.floor(4*draw(0)),stage=(form+.5)/forms
  const state=stage<.42?'foliage':stage<.6?'buds':'flower'
  const yaw=tau*draw(1),spread=.83+.41*draw(2)
  const lean=around(tau*draw(3)).multiplyScalar(.019+.038*draw(4))
  const bloomRate=.11+.66*draw(5)**2
  function shape(lod){
    const mesh=plantShape({mapped:true,thin:true})
    for(let i=0;i<n;i++){
      const rand=k=>hash(form+3342,i+173,k+875)/4294967296
      const angle=yaw+2.4*i+.94*rand(0),a=around(angle),b=v().crossVectors(up,a)
      const reach=Math.sqrt(i/n)
      const span=(.012+.099*reach)*spread*(.64+.56*rand(1))
      const bloom=state!=='foliage'&&(!i||rand(2)<bloomRate)
      const y=.184-.086*reach*(.63+.61*rand(3))-(bloom?.007:0)
      const twist=.064*(rand(4)-.5)
      const path=t=>shift(lean.clone().multiplyScalar(t*(1.26-.26*t)),a,span*t*(1.78-.78*t),
        up,-.023+(y+.023)*t**1.26,b,twist*Math.sin(5*t)*t)
      sprig(mesh,lod,path,rand,600,false,bloom)
      if(bloom)cluster(mesh,lod,path(1),rand,state)
      const start=path(.5)
      const side=around(angle+(i%2?1:-1)*(.94+.71*rand(5)))
      const spreadSide=.024+.044*rand(6),rise=.048+.035*rand(7)
      const fork=t=>shift(start,side,spreadSide*t*(1.65-.65*t),up,rise*t,lean,.4*t)
      sprig(mesh,lod,fork,rand,1300,true,false)
    }
    return mesh.geometry()
  }
  return {height,shape,state,detail:{thresholds:[395,137,40],shadowThresholds:[254,99,36],
    minPixels:3,minShadowPixels:7}}
}
