import {hash} from './noise.js'
import {mix,tint,v,tau,radial,shift,plantShape} from './plant-shape.js'

const up=v(0,1,0),around=radial(up)
const root=[.035,.016,.006],sheath=[.132,.072,.024],green=[.065,.125,.016]
const stalk=[.139,.176,.032],husk=[.011,.003,.002],edge=[.132,.053,.014]
const pollen=[.52,.306,.067],thread=[.51,.425,.229]

// Folded leaves out of the brown basal sheaths. Attach at a point on
// the stem as drawn at this level, even on the long leaning stems.
function blade(mesh,lod,path,dir,s,length,age){
  const p=path(s),side=v().crossVectors(dir,up)
  mesh.sheet([12,6,2][lod],lod?1:2,(t,u)=>{
    const width=.0021*(.7+.3*Math.sin(t*Math.PI))*(1-.986*t*t)
    const x=length*t*(.21+.45*t+.23*age)
    const y=length*t*(1-.22*t*t-.56*age*t*t)
    const q=shift(p,dir,x+width*u*u*.61,up,y,side,u*width)
    const base=mix(sheath,green,Math.min(1,t*5))
    const tip=mix(base,pollen,age*Math.max(0,t*3-2))
    return [q,tint(tip,(u===0?1.23:.9)*(.53+.54*t))]
  })
}

// Grow scales in a spiral round a compact spike. The lighter stems
// carry hanging anthers. On the dark spikes short threads curl up
// from between the scales instead.
function spike(mesh,lod,p,axis,draw,light){
  const length=.014+.013*draw(8),radius=.00182+.00085*draw(9)
  const ring=radial(axis),size=t=>.08+.92*Math.pow(Math.sin(Math.PI*t),.31)
  const tone=light?mix(husk,pollen,.22):tint(husk,.7+draw(10)*.9)
  const colour=lod>0?mix(tone,light?pollen:edge,light?.38:.13):tone
  const at=t=>shift(p,axis,t*length)
  mesh.stalk(at,[11,7,4,3][lod],[8,6,4,3][lod],
    t=>radius*size(t)*(lod?.97:.74),
    (t,a)=>tint(colour,.93+.19*t+.15*Math.sin(t*23+a*3)))
  if(lod>=2)return
  const count=47+Math.floor(draw(11)*20)
  for(let j=0;j<count;j++){
    const k=23+j*6,t=.027+.83*(j+draw(k)*.52)/count
    const angle=j*2.39996+.49*draw(k+1)
    const a=ring(angle),b=ring(angle+Math.PI*.5)
    const w=radius*size(t),span=Math.min(.984-t,(.123+.089*draw(k+2))*(1-.47*t))
    const base=shift(at(t),a,.36*w),tip=shift(at(t+span),a,w*(.91+.31*draw(k+3)))
    const outer=mix(tone,edge,.18+.75*draw(k+4))
    if(lod){
      mesh.point(base,tip,b,w*.53,tone,light?pollen:outer)
      continue
    }
    mesh.sheet(5,4,(h,u)=>{
      const q=base.clone().lerp(tip,h)
      const width=w*(.035+.488*Math.sin(h*Math.PI))
      const pigment=mix(tone,outer,.16*h+.57*Math.abs(u)**4+.27*h**5)
      return [shift(q,b,u*width,a,width*(.59-Math.abs(u)*.43)),pigment]
    })
    // Curl out of the pointed scale. Shorten the last few threads
    // to keep them inside the cap shared by the distant shapes.
    const start=base.clone().lerp(tip,.72)
    const lean=draw(k+5)-.5
    const lift=Math.min(.00263,(.949-t-.72*span)*length)
    const spread=1-.59*Math.max(0,(t-.65)/.21)
    const fibre=tint(light?pollen:thread,.66+.52*draw(k+1))
    const pair=draw(k+3)>.37
    for(let side=0;side<=(pair?1:0);side++)mesh.sheet(6,1,(h,u)=>{
      const arch=Math.sin(Math.PI*h)
      const rise=light?.00121*arch-(.00252+.00155*draw(k+2))*h*h:lift*(h+.132*Math.sin(tau*h))
      const reach=spread*w*((.65+.43*draw(k))*h+.29*arch)
      const width=light?.00006+.00019*arch:.000085-.000042*h*h
      const fork=spread*(side?1:-1)*(.00076*h+.00043*arch)
      const q=shift(start,a,reach,axis,rise,b,u*width+.0016*lean*h+fork)
      return [q,mix(outer,fibre,Math.min(1,h*3.8))]
    })
  }
}

// A small family of culms shares the foot of a tuft. The same
// curved centre line and head dimensions survive all four levels.
export function sedgeSpike(form,forms){
  const height=.305
  const light=(form+.5)/forms<.24,count=1+form%3
  function shape(lod){
    const mesh=plantShape()
    for(let i=0;i<count;i++){
      const draw=k=>hash(form,i+717,k)/4294967296
      const dir=around(i*2.4+draw(0)*1.9),side=around(tau*draw(1))
      const lean=.018+.064*draw(2),bow=.012+.041*draw(3)
      const h=height*(i?.61+.32*draw(4):1)-.021
      const path=t=>shift(v(0,t*h-.017*(1-t),0),dir,.003+lean*t*(.32+.68*t),side,bow*t*(1-t))
      const stem=mesh.stalk(path,[19,10,5,2][lod],[6,4,3,3][lod],
        t=>(.00118-.00058*t)*(lod>=2?1.19:1),
        (t,a)=>tint(mix(mix(root,green,Math.min(1,t*3.6)),stalk,t),.92+.18*Math.cos(a*3)))
      if(lod<3)for(let j=0;j<3;j++){
        const k=13+j*3
        const out=around(draw(5)*tau+2.15*j)
        blade(mesh,lod,stem,out,.052+.042*j,.072+.071*draw(k),draw(k+1))
      }
      spike(mesh,lod,stem(1),path(1).sub(path(.999)).normalize(),draw,light)
    }
    return mesh.geometry()
  }
  return {height,shape,light,count,detail:{thresholds:[526,214,62],shadowThresholds:[255,97,36],minShadowPixels:19}}
}
