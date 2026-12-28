import * as T from "../../../node_modules/three/build/three.webgpu.js"
import {v,shift,tint,mix,plantShape,tau} from '../../landscape/plant-shape.js'
import {hash} from '../../landscape/noise.js'

const up=v(0,1,0),axis=a=>v(Math.cos(a),0,Math.sin(a))
const dark=[.042,.022,.012],bark=[.163,.117,.078]
const summer=[[.065,.151,.022],[.136,.173,.031],[.081,.123,.027],[.09,.195,.046]]

// Grow a cutout from a set of branching twigs. Only the viewer needs
// this texture. Placement and lighting have no Canvas dependency.
export function twigTexture(){
  const canvas=new OffscreenCanvas(512,512)
  const c=canvas.getContext('2d')
  let k=0
  const r=()=>hash(++k,1,245)/4294967296
  function limb(x,y,length,angle,depth){
    const ax=Math.sin(angle),ay=-Math.cos(angle)
    const endX=x+length*ax,endY=y+length*ay
    c.lineWidth=1+depth*1.6;c.strokeStyle='#69615a'
    c.beginPath();c.moveTo(x,y);c.lineTo(endX,endY);c.stroke()
    for(let j=0;j<8;j++){
      const t=(j+1)*.122,a=angle+(j%2?1:-1)*(.44+1.12*r())
      const X=x+t*ax*length,Y=y+t*ay*length
      if(depth>0){
        limb(X,Y,length*(.23+.24*r())*(1-t*.41),a,depth-1)
        continue
      }
      c.save();c.translate(X,Y);c.rotate(a)
      c.scale(.38+r()*.51,.52+r()*.48)
      const light=33+66*r()
      for(const sign of [-1,1]){
        c.fillStyle='hsl(0,0%,'+(light+(sign===1?0:10))+'%)'
        c.beginPath();c.moveTo(0,0)
        c.bezierCurveTo(19*sign,-9,11*sign,-20,0,-33)
        c.closePath();c.fill()
      }
      c.restore()
    }
  }
  limb(256,510,402,.03,2)
  const tex=new T.CanvasTexture(canvas)
  tex.anisotropy=4
  return tex
}

export function broadleaf(form,lod,{palette=summer,trunk=1,crown=1,rooted=false}={}){
  const m=plantShape(),sprays=plantShape({mapped:true})
  const draw=(i,k)=>hash(form+921,i,k)/4294967296
  const near=lod===0,far=lod===2
  const h=(7.4+3.5*draw(0,0))*trunk
  const width=(.11+.117*draw(0,1))*trunk
  const lean=axis(tau*draw(0,2)),sweep=axis(tau*draw(0,3))
  const bole=t=>shift(v(0,-.41,0),up,h*t,lean,t*t*h*.118,sweep,Math.sin(t*6.5)*.23)
  const barkColor=(t,a)=>tint(mix(dark,bark,.22+.61*t),.84+.31*Math.sin(a*9+t*4))
  const centre=m.stalk(bole,[17,8,4][lod],[14,8,5][lod],
    t=>width*(1.12-1.07*t+1.15*(1-t)**18),barkColor)
  if(!far)for(let i=0;i<7;i++){
    const radial=axis(i*2.4+draw(i,8)),across=v().crossVectors(up,radial)
    const fin=rooted&&(i===0||draw(i,71)>.54)
    const start=centre(fin?.095+.129*draw(i,9):.052+.035*draw(i,9))
    const span=width*(3+draw(i,10)*5)*(fin?1.34:1)
    const kink=span*(draw(i,72)-.5)*.54,drop=1.8+draw(i,73)*2.2
    const foot=t=>shift(start,radial,span*t,up,start.y*((1-t)**drop-1)-.41*t*t*t,
      across,kink*Math.sin(t*4.2)*t)
    m.stalk(foot,near?9:4,near?7:4,t=>width*(fin?.43:.62)*(1-.91*t),barkColor)
    if(fin){
      // Narrow ridges meet the trunk at different heights. Each turns
      // into a low, winding root rather than spanning the entire base.
      m.sheet(near?10:5,near?8:4,(f,a)=>{
        const p=foot(f),depth=(p.y+.58)*.5
        const edge=width*(.43-.33*f)*(1-.23*Math.sin(a))
        const q=shift(p,across,edge*Math.cos(a),up,depth*(Math.sin(a)-1))
        return [q,tint(barkColor(.36+.41*f,a),.89+.16*Math.sin(a))]
      },true)
      if(near){
        const branch=t=>shift(foot(.38+t*.55),across,span*t*(.22+draw(i,74)*.34),up,-.25*t)
        m.stalk(branch,7,5,t=>width*(.28-.25*t),barkColor)
      }
    }
  }
  const green=palette[form%palette.length],ropes=[]
  for(let i=1;i<=15;i++){
    const angle=i*2.4+draw(i,1)*.78,out=axis(angle),side=axis(angle+tau*.25)
    const t=(rooted?.46:.24)+(rooted?.51:.72)*i/15
    const start=centre(t),length=(1.43+2.04*draw(i,2))*(1-.55*t*t)*crown
    const lift=(.14+.47*draw(i,3))*length+(1-t)*h*.21
    const limb=f=>shift(start,out,length*f,up,lift*f*(1.4-.4*f),side,.29*Math.sin(f*5))
    const branch=far?limb:m.stalk(limb,near?6:3,near?5:3,f=>width*(.11+.27*(1-t))*(1-.9*f),barkColor)
    if(rooted&&!far&&i<9){
      const anchor=branch(.78),other=ropes.at(-1)
      ropes.push(anchor)
      if(other){
        const sag=Math.min(anchor.y,other.y)*(.28+.71*draw(i,57))
        const line=f=>shift(anchor.clone().lerp(other,f),up,-4*sag*f*(1-f),
          side,.11*Math.sin(f*12)*Math.sin(f*Math.PI))
        const rope=m.stalk(line,near?22:8,near?5:3,()=>.024+.017*draw(i,58),
          (f,a)=>tint([.076,.069,.021],.82+.19*Math.sin(5*a+22*f)))
        if(near)for(let j=1;j<17;j++){
          const along=axis(j*2.4+i),p=rope(j/18)
          m.sheet(5,2,(u,w)=>[shift(p,along,u*.18,up,.13*u-.16*u*u+.023*Math.abs(w),
            v().crossVectors(up,along),.061*w*Math.sin(u*Math.PI)),tint(green,1.2+.28*w)])
        }
      }
    }
    const shade=tint(green,.52+.45*t+.28*draw(i,4))
    for(let j=0;j<(far?3:7);j++){
      const seed=20+j*5
      const p=branch(1-j*.104),a=angle+(j%2?1:-1)*(.46+draw(i,seed)*1.43)
      const normal=axis(a),across=axis(a+tau/4)
      const rise=draw(i,seed+1)*1.9-.33
      const reach=(.88+.79*draw(i,seed+2))*crown*(far?1.27:1)
      const twist=draw(i,seed+3)-.5
      sprays.sheet(near?3:1,near?2:1,(f,u)=>{
        const w=u*reach*.61
        const q=shift(p,normal,reach*f,up,rise*f*reach+w*twist-.42*f*f-.16*Math.abs(w),across,w)
        return [q,tint(shade,.62+f*.66),[.5+.49*u,f]]
      })
    }
  }
  return {wood:m.geometry(),leaves:sprays.geometry()}
}
