import {hash} from './noise.js'
import {mix,tint,v,tau,radial,shift,plantShape} from './plant-shape.js'

const green=[.039,.103,.016],lime=[.141,.219,.033],maroon=[.049,.0027,.0007]
const pollen=[.76,.38,.013],ripe=[.296,.207,.052],gold=[.83,.575,.009]
const up=v(0,1,0),around=radial(up)
const height=.68

// A solitary head on a tall stalk. Alternate, lobed lower leaves thin
// out towards the flower. The last joint turns towards its tilted disc.
function stalk(mesh,path,draw,lod){
  const dark=[.036,.048,.008]
  mesh.stalk(path,[17,9,5,2][lod],[7,5,3,3][lod],
    t=>(.00248-.00133*t+.0017*t**24)*(lod>=2?1.24:1),
    (t,a)=>tint(mix(dark,lime,t**.74),.84+.16*Math.cos(a*3)))
  if(lod===3)return
  const n=6+Math.floor(draw(7)*5)
  for(let i=0;i<n;i++){
    const k=110+10*i,t=.042+.61*(i/n)**1.3
    const p=path(t),a=around(i*2.4+.49*draw(k)),b=v().crossVectors(a,up)
    const length=(.147+.051*draw(k+1))*(1-.93*t)
    const width=(.009+.009*draw(k+2))*(1-.8*t)
    const lift=.36+.58*draw(k+3),turn=draw(k+4)-.5
    const tip=tint(green,.72+.76*draw(k+5))
    const centre=s=>shift(p,a,length*s*(.56+.25*s),up,length*s*(lift-.52*s*s),b,turn*length*s*s*.56)
    if(lod===2){
      mesh.point(centre(.07),centre(1),b,width,dark,tip)
      continue
    }
    mesh.sheet(lod?4:19,lod?2:4,(s,u)=>{
      const lobe=1-.39*Math.sin((s*3.2+.06*u+turn)*Math.PI)**8
      const w=width*(.057+Math.sin(Math.PI*s**1.27)**.77)*(lod?1:lobe)
      const fold=w*(.23*Math.abs(u)+u*(s-.24)*turn)
      const vein=u===0?.78+.52*(1-s):.84+.15*s
      return [shift(centre(s),b,w*u,up,fold),tint(mix(dark,tip,Math.sqrt(s)),vein)]
    })
  }
}

function bracts(mesh,p,axis,ring,draw,lod,spent){
  const n=lod?9:17
  for(let i=0;i<n;i++){
    const a=ring(tau*i/n),b=v().crossVectors(a,axis)
    const tip=shift(p,a,.012+.01*draw(i+46),axis,-.004-(spent?.019:.011)*draw(i+77))
    const base=shift(p,a,.002,axis,-.005)
    const width=.0018+.0019*draw(i+59)
    if(lod)mesh.point(base,tip,b,width,green,lime)
    else mesh.sheet(4,2,(t,u)=>{
      const r=t*(2-t)
      const q=base.clone().lerp(tip,t)
      return [shift(q,b,width*u*(1.03-r),axis,.0037*r*(1-t)+.001*u*u*(1-t)),
        tint(mix(green,lime,t),u===0?1.15:.82)]
    })
  }
}

// Each broad ray has three lobes, a darker base and folds tapering
// into the scallops. Sample the same bent outline at the middle level.
function rays(mesh,p,axis,ring,draw,lod,stage){
  const n=11+Math.floor(draw(8)*6),opening=.19-.59*draw(9)
  const radius=.029+.011*draw(10),baseLevel=.14+.14*draw(11)
  const late=stage==='late'
  const tip=mix([.81,.434,.003],[.89,.72,.012],draw(12))
  for(let i=0;i<n;i++){
    const k=270+10*i
    if(late&&draw(k+8)<.39)continue
    const a=ring(tau*(i+.24*draw(k))/n),b=v().crossVectors(a,axis)
    const size=radius*(.81+.27*draw(k+1))
    const length=size*(late?.58:1),width=.009*(.81+.42*draw(k+2))*13/n
    const tilt=opening+(draw(k+3)-.5)*.59+(i%2===0?.05:-.1)
    const curl=(draw(k+4)-.5)*.47,twist=(draw(k+5)-.5)*1.16
    const age=draw(k+6),colour=tint(tip,.85+.18*age)
    const droop=late?.68+.4*age:stage==='bud'?-.39:.21+.29*draw(k+7)
    const base=shift(p,a,.007,axis,-.0009+(i%2)*.0013)
    function surface(t,u){
      const valley=.5+.5*Math.cos(3*Math.PI*u)
      const s=t*(1-t**5*(.097*(1-valley)+.072*u**6))
      const w=width*(.235+.87*Math.sin(Math.PI*.6*s)**1.61)
      const across=w*u*(.89+.066*Math.sin(9*s+age))+curl*length*s*s*.22
      const rolled=.22*u*u+.123*valley+.26*Math.sin(s*tau+twist)*u
      const y=length*s*(tilt+s*(.32+curl)-s*s*droop)+w*(rolled+twist*u*s)
      const q=shift(base,a,length*s*(.92-.35*droop*droop*s*s),b,across,axis,y)
      const rib=1-.16*valley+.084*Math.abs(u)+.04*Math.sin(u*28+2*s)
      const ray=mix([.54,.122,.001],colour,Math.min(1,2.34*s))
      return [q,tint(mix(maroon,ray,Math.min(1,Math.max(0,11*(s-baseLevel)+valley*.32))),rib)]
    }
    if(lod===2){
      const [q]=surface(.96,0)
      mesh.point(q,surface(.03,0)[0],b,width*1.31,colour,[.57,.15,.003])
    }else mesh.sheet(lod?4:9,lod?2:12,surface)
  }
}

// A crowned bed of disc florets. Those ripening around its outside
// show their pollen first. The old heads lose their rays, swell and
// bleach into a ball of straw-coloured points.
function disc(mesh,p,axis,ring,draw,lod,spent){
  const sides=[22,12,7,5][lod],rows=[7,4,2,1][lod]
  const r=(spent?.014:.0109)*(.92+.22*draw(16))
  const bottom=spent?[.117,.079,.021]:[.026,.001,.0006]
  const dome=spent?ripe:[.081,.0021,.001],h=r*(spent?1.15:1.06)
  const base=mesh.sheet(rows,sides,(t,a)=>{
    const angle=-.39+t*1.82
    const q=shift(p,ring(a),r*Math.cos(angle),axis,h*(.18+Math.sin(angle)))
    return [q,mix(bottom,dome,Math.min(1,t*1.43))]
  },true)
  mesh.fan(shift(p,axis,h*1.18),dome,base+rows*sides,sides)
  if(lod>1)return
  const count=lod?34:spent?363:257
  for(let i=0;i<count;i++){
    const t=(i+.5)/count,y=1-1.12*t,d=Math.sqrt(1-y*y)
    const a=ring(i*2.39996323),b=v().crossVectors(a,axis)
    const start=shift(p,a,r*d*.971,axis,h*(.18+.971*y))
    const length=(spent?.0044:.0028)*(.57+.88*draw(i+600))
    const end=shift(start,a,d*length,axis,y*length)
    const pale=draw(i+1000)
    const tip=spent?tint([.54,.412,.12],.62+.56*pale):
      pale<.15+t*.46&&t>.61?pollen:tint([.248,.009,.002],.28+1.32*pale)
    mesh.point(start,end,b,lod?.0016:.00108,bottom,tip)
    if(!lod){
      const tangent=v().crossVectors(end.clone().sub(start),b).normalize()
      mesh.point(start,end,tangent,.001,bottom,tip)
      if(!spent&&pale>.59)mesh.point(end,shift(end,axis,.00056,a,.00046),b,.00044,tip,pollen)
      if(spent||t>.37)mesh.point(end,shift(end,tangent,.0007,axis,.00042),b,.00053,tip,spent?ripe:tip)
    }
  }
}

export function blanketFlower(form,forms){
  const draw=k=>hash(form,1627,k)/4294967296
  const stage=(form+.5)/forms
  const state=stage>.87?'spent':stage>.76?'late':stage>.68?'bud':'open'
  const tilt=.18+1.08*draw(0)+(state==='late'?.41:0)
  const axis=shift(v(0,Math.cos(tilt),0),around(draw(1)*tau),Math.sin(tilt))
  const ring=radial(axis)
  const lean=around(draw(2)*tau),arc=around(draw(3)*tau)
  const path=t=>{
    const y=height*t-.015*(1-t)-.027*(1-axis.y)*t**11
    return shift(v(0,y,0),lean,t*(.026+.118*draw(4)),arc,t*(1-t)*.165,axis,.034*t**13)
  }
  const p=path(1)
  function shape(lod){
    const mesh=plantShape()
    stalk(mesh,path,draw,lod)
    if(lod<2)bracts(mesh,p,axis,ring,draw,lod,state==='spent')
    if(state!=='spent'){
      if(lod<3)rays(mesh,p,axis,ring,draw,lod,state)
      else{
        const r=(.029+.011*draw(10))*(state==='late'?.63:.93)
        const first=mesh.sheet(1,7,(t,a)=>[
          shift(p,ring(a),t?.008:r,axis,t?0:.003-.012*draw(9)),
          t?[.442,.084,.006]:gold],true)
        mesh.fan(p,maroon,first+7,7)
      }
    }
    disc(mesh,p,axis,ring,draw,lod,state==='spent')
    return mesh.geometry()
  }
  return {height,shape,state}
}
