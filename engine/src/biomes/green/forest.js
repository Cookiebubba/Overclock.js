import {plantShape,v,tau,shift,tint,mix} from '../../landscape/plant-shape.js'
import {ladyFern} from '../../landscape/lady-fern.js'
import {hash} from '../../landscape/noise.js'
import {ramp} from './country.js'
import {broadleaf} from './woods.js'

const up=v(0,1,0),axis=a=>v(Math.cos(a),0,Math.sin(a))
const fall=[[.68,.287,.016],[.54,.048,.006],[.61,.412,.019],[.19,.239,.026],[.39,.105,.013],[.83,.187,.008]]
const deep=[[.033,.121,.014],[.074,.174,.021],[.033,.079,.014],[.119,.242,.024]]
const leafOutline=[.13,.46,.84,.54,1,.61,.7,.32,.36,.17,.01]

// Individual curled, fallen leaves over the continuous litter scan.
// Lobes, raised midrib, edge curl and the petiole share one depth pass.
export function leaves(form,lod){
  const mesh=plantShape()
  for(let i=0;i<6;i++){
    const r=k=>hash(i,form+203,k)/4294967296
    const a=tau*r(1),out=axis(a),side=axis(a+tau*.25)
    const p=shift(v(0,.006+.002*i,0),axis(i*2.4),.17*r(2))
    const length=.07+.089*r(3),curl=.008+.014*r(4)
    const color=tint(fall[Math.floor(r(5)*fall.length)],.31+.56*r(6))
    const brown=[.062,.021,.007]
    mesh.sheet(lod?4:10,lod?1:4,(f,u)=>{
      const width=leafOutline[Math.round(f*10)]*length*.42
      const q=shift(p,out,length*f,side,u*width,up,curl*(f*f+.73*u*u-.48*f))
      const rim=mix(color,brown,Math.abs(u)*(.14+.24*r(7)))
      return [q,tint(rim,u===0?1.42:.81+.32*f)]
    })
    if(!lod)mesh.point(p,shift(p,out,-.034,up,-.003),side,.0018,color,brown)
  }
  return mesh.geometry()
}

// Large pleated rosettes in the damp light below the second canopy.
// Short edge splits break the margins on older fans.
export function elephantEar(form,lod){
  const mesh=plantShape()
  for(let i=0;i<9;i++){
    const r=k=>hash(i,form+614,k)/4294967296
    const a=i*2.4+.74*r(1),out=axis(a),side=axis(a+tau*.25)
    const h=(.51+.63*r(2))*(1-i*.068),span=(.21+.34*r(3))*(1+i*.081)
    const root=v(0,-.11,0)
    const stem=t=>shift(root,out,.48*span*t*t,up,h*t)
    mesh.stalk(stem,lod?2:5,lod?3:5,t=>.022-.011*t,t=>tint(deep[1],.45+t*.64))
    const start=stem(1),flex=.2+.26*r(4),base=tint(deep[form%4],.97+.58*r(5))
    const rows=[26,10,4][lod]
    mesh.sheet(rows,[6,4,2][lod],(t,u)=>{
      const edge=Math.abs(u),rib=Math.sin(47*t+2*edge)
      const w=span*.41*(.036+Math.sin(t*Math.PI)**.62)*(1-.65*t)
      const notch=edge===1&&t>.25&&r(37+Math.round(t*rows))<.07?.75:1
      const p=shift(start,out,t*span*(1.35-.21*t)-w*.23*edge,side,w*u*notch,
        up,t*span*(.93-(.69+flex)*t)+w*edge*(.28+.045*rib))
      return [p,tint(base,(.46+.64*t)*(u===0?1.67:1+.14*rib+.13*u))]
    })
  }
  return mesh.geometry()
}

const fern={name:'fern',salt:345,n:5,range:16,lods:[2.5,6],bend:.068,
  shape:(i,l)=>ladyFern(i).shape(l+1),
  grow:(s,d)=>ramp(.01,.29,d)*ramp(.1,-.37,s.grain)*(.38+.51*s.grove)}
export const autumn=[
  {name:'hardwoods',salt:246,n:2,range:178,lods:[20,56],forms:6,wood:true,canopy:true,bend:.0028,
    shape:(i,l)=>broadleaf(i,l,{trunk:1.26,crown:1.11,palette:fall}),
    grow:(s,d)=>.86*s.grove+.087*ramp(.17,.9,d)},
  {name:'saplings',salt:258,n:3,range:51,lods:[6,21],forms:4,wood:true,scale:.246,bend:.001,
    shape:(i,l)=>broadleaf(i,l,{palette:fall}),
    grow:(s,d)=>ramp(.01,.39,d)*ramp(.23,-.31,s.patch)*.46},
  {name:'leaf litter',salt:194,n:28,side:4,range:8,lods:[3],shape:leaves,rest:true,
    grow:(s,d)=>ramp(-.02,.08,d)*(.19+.72*s.grove+.27*s.grain)},
  fern
]
export const jungle=[
  {name:'emergents',salt:661,n:2,range:188,lods:[27,65],forms:4,wood:true,canopy:true,bend:.0015,
    shape:(i,l)=>broadleaf(i,l,{trunk:2.18,crown:1.71,rooted:true,palette:deep}),
    grow:(s,d)=>ramp(.01,.6,d)*(.23+.35*s.grove)},
  {name:'understorey',salt:772,n:3,range:97,lods:[14,38],forms:4,wood:true,scale:.67,bend:.003,
    shape:(i,l)=>broadleaf(i,l,{crown:1.21,palette:deep}),
    grow:(s,d)=>ramp(-.03,.32,d)*(.32+.24*s.grove)},
  {name:'elephant ear',salt:633,n:7,range:30,lods:[4,12],shape:elephantEar,bend:.088,
    grow:(s,d)=>ramp(.01,.19,d)*ramp(-.14,.22,s.patch)*(.42-.39*s.grain)},
  {name:'young trees',salt:769,n:4,range:44,lods:[5,14],forms:4,wood:true,scale:.29,bend:.004,
    shape:(i,l)=>broadleaf(i,l,{trunk:1.3,crown:1.21,palette:deep}),
    grow:(s,d)=>ramp(.02,.37,d)*ramp(-.19,.24,s.grain+.21*s.patch)*(.18+.27*s.grove)},
  {...fern,n:10,scale:1.84}
]
