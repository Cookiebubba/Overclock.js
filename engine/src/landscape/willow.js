import {spraySheets} from './spray-sheets.js'
import {hash} from './noise.js'
import {mix,tint,v,tau,radial,shift,plantShape} from './plant-shape.js'
import {bladeUV} from './leaf-veins.js'

const up=v(0,1,0),around=radial(up),height=.71
const old=[.054,.033,.021],red=[.122,.041,.027],newWood=[.212,.22,.063]
const lower=[.023,.052,.015],green=[.071,.16,.034],tip=[.202,.289,.086]
const wool=[.463,.507,.406],bud=[.058,.023,.035],seed=[.348,.265,.2]

// A narrow leaf on a short stalk. The youngest point upward, with a
// paler down close to the margins. Keep the origin and midrib direction
// of each blade on the two lower levels where curls disappear.
function blade(mesh,lod,p,yaw,young,pigment,draw,k,{down,sprayRoll}){
  // Leave headroom for the bright ridges in a silky vein map.
  if(down){
    const wax=down*(.029+.057*young)*(.61+.78*draw(k+8))
    pigment=mix(tint(pigment,1+.34*down),wool,wax*2)
  }
  const ray=around(yaw),side=v().crossVectors(ray,up)
  const lift=-.32+.89*draw(k)+young*(.93-.53*draw(k))
  const axis=shift(v(),ray,Math.sqrt(1-lift*lift),up,lift)
  const face=v().crossVectors(side,axis)
  const length=(.056+.039*draw(k+1))*(1-.34*young)
  const width=length*(.157+.087*draw(k+2))*(1-.15*young)
  const bend=.14+.34*draw(k+3),twist=1.65*(draw(k+4)-.5)
  const waviness=.29*(draw(k+5)-.5),phase=tau*draw(k+6)
  const root=tint(pigment,.58),silver=mix(wool,pigment,.42)
  const mask=[.63+.32*young,Math.floor(16*draw(k+7))]
  if(lod===3){
    // Replace a pair of subpixel leaves with one short spray.
    // Only carry the average roll to a flat sheet. The full twist
    // at the tip would expose too much area in a side view.
    const scale=width*1.47,centre=shift(p,face,length*bend*.19)
    mesh.sheet(1,1,(t,u)=>{
      const point=shift(t?centre:p,side,scale*u*(t?.74:1),axis,t*length*1.06,face,scale*twist*u*sprayRoll)
      return [point,t?tint(pigment,.855):tint(root,1.17),null,mask]
    })
    return
  }
  mesh.sheet([14,5,2][lod],[4,2,1][lod],(t,u)=>{
    const q=lod===0?Math.max(0,(t-.075)/.925):t
    const d=Math.abs(u),reach=width*(.038+.962*Math.sin(Math.PI*q**1.13)**.774)*[1,1.05,1.43][lod]
    const roll=.27*d-.206*d**4+twist*u*(1.16*q-.24)+.079*d*Math.sin(12*t+u+phase)
    const point=shift(p,axis,t*length,side,reach*u+length*waviness*t*t,face,t*(1-t)*length*bend+roll*reach)
    const colour=mix(root,pigment,Math.min(1,q*3.8))
    const edge=(lod?.071:.211)*d**4*(.82+.46*young)*(1+.67*down)
    return [point,mix(colour,silver,edge),bladeUV(q,u),mask]
  })
}

// Stagger the scales in a spiral. Each one folds around a dark
// centre. The fine straight hairs project past the pointed end and
// break the silhouette. Their number is independent of stem layout.
function florets(mesh,lod,draw,centre,axis,ring,radius,strands){
  const count=lod?79:193
  for(let i=0;i<count;i++){
    const k=300+36*i,t=(i+draw(k))/count
    const a=i*2.4+.49*draw(k+1),d=ring(a),side=ring(a+tau/4)
    const size=.73+.53*draw(k+2),breadth=(lod?.00217:.00317)*size
    const start=shift(centre(t),d,radius(t)*.43)
    const length=(.0036+.0038*draw(k+3))*size
    const away=radius(t)*(.39+.56*draw(k+4)),lift=.0016+.0021*t
    const point=shift(start,d,away,axis,length)
    const dark=mix(bud,[.14,.115,.106],draw(k+5))
    const ripe=mix([.194,.193,.116],wool,.09+.8*draw(k+6))
    const colour=draw(k+7)<.21?mix(dark,red,.62):ripe
    if(lod){
      mesh.point(start,shift(point,axis,lift),side,breadth*1.39,dark,colour)
      continue
    }
    const roll=1.12*(draw(k+8)-.5)
    mesh.sheet(2,2,(s,u)=>{
      // The folded base has to cover the spindle when looking
      // straight along the tip. Let successive scales overlap.
      const w=breadth*(s===1?.087:s?1:.61)
      const fold=s===.5?.39*w*(1-u*u):0
      const p=shift(start,d,away*s*(1.84-.84*s)+w*u*roll+fold,axis,length*s,side,w*u)
      return [p,s===1?colour:s?mix(dark,colour,.16+.31*u*u):dark]
    })
    // A small tuft of white hairs and an occasional exposed style.
    const hair=tint(wool,.69+.86*draw(k+9))
    for(let j=0;j<strands;j++){
      const m=k+11+4*j
      const cross=(draw(m)-.5)*1.78
      const bottom=shift(start,d,away*.67,axis,length*.39,side,cross*breadth)
      const tip=shift(point,d,.0041*draw(m+1),axis,lift*(.21+draw(m+2)),side,.0051*(draw(m+3)-.5))
      mesh.point(bottom,tip,side,.00029+.00031*draw(m),mix(hair,colour,.62),hair)
    }
    if(draw(k+10)<.34)mesh.point(point,shift(point,axis,lift*1.46,d,.00068),side,.00043,colour,seed)
  }
}

// A catkin can use just the overlapping bracts, or carry hairs.
function catkin(mesh,lod,p,yaw,draw,strands){
  if(lod>(strands?2:1))return
  const a=around(yaw),axis=shift(up,a,.21+.37*draw(14)).normalize(),ring=radial(axis)
  const length=.031+.026*draw(15),width=.0063+.0029*draw(16)
  const radius=t=>width*(.11+.89*Math.sin(t*Math.PI)**.47)
  const path=t=>shift(p,axis,length*t,a,t*t*.006)
  const body=mix(bud,seed,.16+.26*draw(17))
  const bodyRadius=strands?t=>radius(t)*[.53,.92,1.22][lod]:radius
  const centre=mesh.stalk(path,lod===2?3:lod?5:11,lod===2?3:lod?5:8,bodyRadius,(t,angle)=>{
    const glint=lod===2?.49:lod?.3:.13*(.5+.5*Math.cos(t*53+5*angle))
    if(strands&&!lod)return mix(bud,seed,.51*(.5+.5*Math.cos(47*t+5*angle)))
    return mix(body,wool,glint)
  })
  if(strands){
    if(lod<2)florets(mesh,lod,draw,centre,axis,ring,radius,strands)
    return
  }
  if(lod)return
  for(let i=0;i<103;i++){
    const k=220+4*i,t=(i+draw(k))/103,angle=2.4*i+.375*draw(k+1)
    const d=ring(angle),side=ring(angle+tau/4)
    const start=shift(centre(t),d,radius(t)*.81)
    const end=shift(start,d,width*(.32+.53*draw(k+2)),axis,.0032+.004*draw(k+3))
    const pale=draw(k+2)>.47
    mesh.point(start,end,side,.0021,body,pale?seed:bud)
    if(pale)mesh.point(shift(start,side,.00051),shift(end,axis,.0017),side,.00073,seed,wool)
  }
}

function leaves(mesh,lod,path,angle,draw,base,sun,traits){
  const {flush,strands,sprays}=traits
  const start=sprays&&mesh.indexCount
  const count=7+Math.floor(4*draw(9))
  const first=lod===3?(count+1)%2:0
  for(let i=first;i<count;i+=lod===3?2:1){
    const k=30+i*12,q=(i+draw(k)*.38)/(count-.59)
    const t=base+(1-base)*q,young=q**3
    const yaw=angle+i*2.56+.79*(draw(k+1)-.5)
    const leaf=mix(lower,green,.37+.37*sun+.26*t)
    const colour=mix(leaf,tip,(.19+.48*flush+.27*sun)*young)
    const pigment=tint(colour,.75+.46*draw(k+2))
    blade(mesh,lod,path(t),yaw,young,pigment,draw,k+3,traits)
  }
  if(sprays)sprays.push([start,mesh.indexCount])
  if(draw(10)<.19+.21*sun)catkin(mesh,lod,path(.93),angle,draw,strands)
}

// Several stems spring from near ground level. A low outer branch
// runs out along the slope before it turns up. Use separate stable
// streams for the cane, the side twigs and their alternating leaves.
export function willow(form,forms,{down=0,strands=0,sprayRoll=1,shadowPixels=0,viewPixels=0,...extra}={}){
  if(Object.keys(extra).length||!Number.isFinite(down)||down<0||down>1||
    !Number.isFinite(shadowPixels)||shadowPixels!==0&&(shadowPixels<=3||shadowPixels>=49)||
    !Number.isFinite(viewPixels)||viewPixels<0||viewPixels>=56||
    !Number.isFinite(sprayRoll)||sprayRoll<0||sprayRoll>1||
    !Number.isInteger(strands)||strands<0||strands>6)throw RangeError('Invalid willow traits')
  const root=k=>hash(7139,form,119+k)/4294967296
  const count=6+Math.floor(3*root(0)),wide=.86+.31*root(1)
  function shape(lod){
    // A small projected plant can use a single plane per twig.
    // Collect the index span of each twig on the last leaf mesh.
    const sprays=lod===4?[]:null,stems=[]
    if(sprays)lod=3
    const traits={flush:root(2),down,strands,sprayRoll,sprays}
    const mesh=plantShape({mapped:true,thin:true})
    for(let i=0;i<count;i++){
      const draw=k=>hash(2261+form,i,991+k)/4294967296
      const yaw=tau*root(3)+2.4*i+.8*draw(0)
      const a=around(yaw),b=v().crossVectors(a,up)
      const lean=i?.29+.61*draw(1):.13
      const tall=height*(i?.72+.29*draw(2)-.26*lean:.91)
      const span=wide*lean*.44,phase=draw(3)*tau
      const wood=mix(old,red,.17+.46*draw(4))
      const main=mesh.stalk(t=>shift(v(0,-.057,0),a,span*(.044+t*(1.54-.584*t)),
        up,.057*t+tall*t*(1-lean*.79*(1-t)),b,.041*Math.sin(t*8+phase)*t),
        [15,9,5,3][lod],[7,5,3,3][lod],t=>.0013+.0082*(1-t)**1.42,
        (t,u)=>tint(mix(wood,newWood,t**7),.88+.18*Math.cos(3*u+18*t)))
      if(sprays)stems.push({root:main(0),tip:main(.89),a,b,wood})
      leaves(mesh,lod,main,yaw,k=>draw(900+k),.86,tall/height,traits)
      const twigs=5+Math.floor(3*draw(5))
      for(let j=0;j<twigs;j++){
        const pick=k=>hash(35061+form,i*11+j,k+75)/4294967296
        const t=.225+.627*(j+pick(0))/twigs
        const p=main(t),angle=yaw+j*2.431+pick(1)*1.42
        const d=around(angle),side=v().crossVectors(d,up)
        const reach=(.072+.18*pick(2))*(1.16-.48*t)
        const rise=(.099+.158*pick(3))*(1.18-.64*t)
        const bend=(pick(4)-.5)*.103
        const path=mesh.stalk(q=>shift(p,d,reach*q*(1.33-.33*q),up,rise*q*(.62+.38*q),
          side,bend*q*q+.014*q*Math.sin(q*9+phase)),
          [7,4,2,1][lod],[4,3,3,3][lod],q=>.00274-.00196*q,q=>mix(wood,newWood,q**3))
        const sun=Math.min(1,.49*path(1).y/height+.51*pick(5))
        leaves(mesh,lod,path,angle,pick,.25+.35*pick(6),sun,traits)
      }
    }
    const whole=mesh.geometry()
    if(!sprays)return whole
    const result=spraySheets(whole,sprays,stems)
    whole.dispose()
    return result
  }
  const thresholds=[524,189,56],shadowThresholds=[358,155,49]
  if(shadowPixels||viewPixels){
    // Keep this level out of views that did not request it.
    thresholds.push(viewPixels||Number.EPSILON)
    shadowThresholds.push(shadowPixels||Number.EPSILON)
  }
  return {shape,height,detail:{thresholds,shadowThresholds,minShadowPixels:3}}
}
