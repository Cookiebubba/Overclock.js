import {hash,noise} from './noise.js'
import {bellUV,evergreenUV,sepalUV} from './bell-veins.js'
import {mix,tint,v,tau,radial,shift,plantShape} from './plant-shape.js'

const up=v(0,1,0),around=radial(up)
const peat=[.038,.018,.006],thatch=[.263,.167,.053],gold=[.442,.318,.105]
const dark=[.012,.037,.003],leaf=[.061,.158,.008],shoot=[.211,.361,.025]
const wine=[.128,.005,.044],rose=[.281,.013,.164],lilac=[.527,.104,.491]
const pale=[.879,.55,.843],pollen=[.954,.779,.561]
const clamp=x=>Math.min(1,Math.max(0,x))

// Each tuft carries pairs of channelled leaves at right angles to the
// previous pair. Older leaves remain under the younger green blades.
function tuft(mesh,lod,p,axis,yaw,draw,colour){
  const ring=radial(axis)
  if(lod===2){
    const a=ring(yaw),side=ring(yaw+Math.PI/2)
    mesh.point(shift(p,axis,-.003),shift(p,axis,.011,a,.005),side,.0054,dark,colour)
    return
  }
  const count=4+(draw(4)<.59?1:0)
  if(!lod)mesh.stalk(t=>shift(p,axis,-.009+.011*t),1,3,t=>.00075-.00038*t,t=>t?leaf:peat)
  for(let i=0;i<count;i++){
    const age=i/(count-1)
    for(let j=0;j<2;j++){
      const k=160+i*10+j*5,a=ring(yaw+Math.PI*(j+.5*i)+.69*draw(k))
      const b=v().crossVectors(a,axis),root=shift(p,axis,-.003+.005*age)
      const length=.0054+.0072*draw(k+1)
      const reach=length*(.745-.57*age+.246*draw(k+2))
      const rise=Math.sqrt(length*length-reach*reach)
      const width=.00054+.00027*draw(k+3)
      const blade=age===0&&draw(k)<.29?mix(colour,thatch,.66):colour
      const pigment=tint(blade,(.67+.67*age)*(.67+.77*draw(k+4)))
      const base=mix(peat,pigment,.19)
      if(lod){
        mesh.point(root,shift(root,axis,rise,a,reach),b,width*1.48,base,tint(pigment,.83))
        continue
      }
      const bend=draw(k+3)*2-1
      mesh.sheet(4,2,(t,u)=>{
        const d=Math.abs(u),w=width*(t===1?.119:t?.91+.13*Math.sin(Math.PI*t):.39)
        const curl=length*(.21-.36*bend)*t*(1-t)
        const q=shift(root,axis,t*rise+(d*.31+.36*u*bend)*w,a,reach*t-curl,b,u*w+length*.128*bend*t*t)
        const c=mix(base,pigment,clamp(1.37*t))
        return [q,tint(c,.97+.17*d+.12*u),evergreenUV(t,u)]
      })
    }
  }
}

function petal(mesh,lod,p,a,b,axis,r,shade,phase,fold){
  if(lod>=2){
    const end=shift(p,a,r,axis,r*fold)
    mesh.sheet(1,1,(t,u)=>[shift(t?end:p,b,r*u*(t?.31:.09)),t?shade:rose,undefined,[.83,phase]])
    return
  }
  mesh.sheet(lod?2:7,lod?2:6,(t,u)=>{
    const d=Math.abs(u)
    const w=r*(.046+.326*Math.sin(Math.PI*t**1.52)**.53)
    const notch=.102*Math.max(0,1-3*d)
    const x=.07+.923*t-(.137*d*d+notch)*t**4
    const h=fold*t+.118*d*t+.062*Math.sin(Math.PI*t)-.051*(1-d)**5+.178*u*t*fold
    const q=shift(p,a,r*x,b,u*w,axis,r*h)
    const vein=.95-.14*Math.cos(9.6*u+1.31*t)
    const tinting=mix(rose,shade,clamp(1.48*t+.24*d-.24))
    const uv=bellUV(.104+.857*t,(phase%5)*tau/5+.37*u)
    return [q,tint(tinting,vein),uv,[.23+.75*t,phase]]
  })
}

// One long, ten-ribbed calyx per head. Some tips are still enclosed.
function head(mesh,lod,root,axis,draw,shade,bud){
  const ring=radial(axis),phase=Math.floor(draw(61)*16),yaw=draw(62)*tau
  const height=.012+.014*draw(63)
  const size=.0039+.00195*draw(64)
  const p=shift(root,axis,height),stem=shift(p,axis,-.008)
  if(lod===3){
    if(bud)return
    mesh.point(root,p,ring(yaw),.00146,dark,wine)
    mesh.sheet(1,1,(t,u)=>[shift(p,ring(yaw),u*size*.86,ring(yaw+Math.PI/2),(t-.5)*size*1.42),
      t?shade:mix(shade,rose,.32),undefined,[.79,phase]])
    return
  }
  if(lod===2)mesh.point(root,p,ring(yaw),.0022,peat,bud?wine:rose)
  else{
    mesh.stalk(t=>root.clone().lerp(stem,t),1,lod?3:5,()=>.00047,t=>t?wine:leaf)
    mesh.sheet(lod?3:6,lod?5:20,(t,a)=>{
      const rim=Math.cos(5*a)*.5+.5
      const side=ring(yaw+a)
      const h=.008*t-.00114*rim*t**4
      const width=.00053+.00102*Math.sin(Math.PI*.684*t)**.82
      const rib=.5+.5*Math.cos(10*a)
      const c=tint(mix(gold,wine,clamp(t*2.9+.47)),.86+.49*rim+.34*rib)
      return [shift(stem,axis,h,side,width*(.94+.085*rib)),c,sepalUV(t,Math.cos(a))]
    },true)
  }
  if(bud){
    if(lod<2)mesh.stalk(t=>shift(p,axis,-.002+.0034*t),lod?2:4,lod?4:10,
      t=>.00022+.0011*Math.sin(t*Math.PI)**.61,(t,a)=>tint(t<.5?wine:shade,.92+.16*Math.sin(a*5)))
    return
  }
  const fold=-.062+draw(65)*.628
  for(let i=0;i<5;i++){
    const a=yaw+tau*(i+.125*draw(66+i))/5
    petal(mesh,lod,p,ring(a),ring(a+Math.PI/2),axis,size*(.868+.272*draw(72+i)),
      tint(shade,.82+.33*draw(79+i)),phase,fold+.33*draw(89+i)-.165)
  }
  if(lod>=2)return
  mesh.stalk(t=>shift(p,axis,-.0017+t*.0021),2,5,t=>t===1?.00053:.00128,t=>t?rose:wine)
  if(lod)return
  for(let i=0;i<13;i++){
    const a=ring(yaw+tau*i/10),style=i>=10
    const length=.00091+.00159*draw(100+i)
    const width=style?.00032:.00078+.00064*draw(115+i)
    mesh.stalk(t=>shift(p,a,width*(.46+.54*t),axis,length*t),3,3,t=>t===1&&!style?.000224:.000073,
      t=>style?pale:t===1?pollen:mix(rose,pale,t))
  }
}

// Silene acaulis. A raised cushion of short shoots covering a woody
// core. Sample the same outline and growing tips at every distance.
export function mossCampion(form,forms=10){
  const height=.061,seed=41763+form,draw=k=>hash(form,137,k+seed)/4294967296
  const stage=(form+.5)/forms
  const state=stage<.44?'leaves':stage<.63?'spent':stage<.74?'buds':'flower'
  const radius=.051+draw(0)*.019,tufts=Math.floor(103000*radius*radius)
  const yaw=tau*draw(1),h=.028+.012*draw(2)
  const slender=.63+.45*draw(3),lobes=3+Math.floor(4*draw(4))
  const old=state==='spent'?.348:.111*draw(5)
  const threshold=state==='flower'?.036+.341*draw(6)**2:state==='buds'?.142:0
  const green=mix(leaf,shoot,.46*draw(7)**2),pink=mix(lilac,pale,draw(8)**2*.77)
  function site(r,a){
    const x=r*Math.cos(a),z=-r*Math.sin(a)
    const broad=noise(x*1.25,z*1.25,seed)
    const fine=noise(x*6.5,z*6.5,seed+1)
    const edge=1+.13*Math.sin(lobes*a+yaw)+.087*Math.sin(7*a-1.2*yaw)
    const y=h*Math.sqrt(Math.max(0,1-r*r))*(.877+.38*broad+.12*fine)
    const p=v(x*edge*radius,y,z*edge*radius*slender)
    const dry=clamp((old-.225+.68*noise(x*1.77,z*1.77,seed+2)+.4*fine)*4.8)
    const colour=mix(tint(green,.87+.51*broad+.62*fine),mix(thatch,gold,fine+.25),dry)
    return {p,dry,colour}
  }
  function shape(lod){
    const mesh=plantShape({thin:true,mapped:true})
    // The old bed disappears below the soil around the margin. Raise
    // it towards the last leaves as the individual pairs disappear.
    const rows=[13,8,5,3][lod],columns=[43,27,16,10][lod]
    const lift=[-.005,-.001,.0045,.012][lod]
    const start=mesh.sheet(rows,columns,(t,a)=>{
      const r=.036+.964*Math.cos(t*Math.PI/2)
      const {p,colour}=site(r,a)
      const root=t===0
      if(lod>=2){
        const spread=lod===2?1.024:1.101
        p.x*=spread;p.z*=spread
      }
      p.y+=root?-.012:lift
      const pigment=tint(mix(dark,colour,[.088,.31,.48,.6][lod]),.58+.42*t)
      return [p,root?peat:pigment]
    },true)
    mesh.fan(v(0,h*.877+lift,0),dark,start+rows*columns,columns)
    for(let i=0;i<tufts;i++){
      const pick=k=>hash(i+841,k+356,seed)/4294967296
      const r=.998*Math.sqrt((i+.17+.57*pick(0))/tufts)
      const a=yaw+2.39996*i+(pick(1)-.5)*.053
      const {p,dry,colour}=site(r,a)
      const outward=around(a)
      const axis=shift(up,outward,1.74*r**3+.36*pick(2),around(a+Math.PI/2),.68*pick(3)-.34).normalize()
      const base=shift(p,axis,.001-.002*pick(54))
      if(lod<3)tuft(mesh,lod,base,axis,a+tau*pick(48),pick,colour)
      if(!threshold||dry>.48||r>.954)continue
      const fertile=clamp(.58+noise(p.x*22,p.z*22,seed+4))
      if(pick(49)>=threshold*(.25+fertile))continue
      const normal=shift(up,axis,.47,around(tau*pick(51)),.89*pick(52)).normalize()
      const bud=state==='buds'||pick(53)<.31
      head(mesh,lod,shift(base,up,-.003),normal,pick,mix(pink,pick(55)>.69?pale:rose,.18*pick(56)),bud)
    }
    return mesh.geometry()
  }
  return {height,shape,state,detail:{thresholds:[306,97,33],shadowThresholds:[176,69,27],
    minPixels:3,minShadowPixels:6}}
}
