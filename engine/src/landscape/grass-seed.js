import {hash} from './noise.js'
import {mix,tint,v,tau,radial,shift,plantShape} from './plant-shape.js'

const up=v(0,1,0),around=radial(up)
const dark=[.037,.052,.009],joint=[.128,.149,.031],green=[.093,.16,.018]
const straw=[.425,.311,.091],husk=[.074,.032,.013],tip=[.248,.22,.083]
const pollen=[.652,.47,.017],lime=[.253,.346,.029]

// Narrow folded hulls, their tips carried on as bristles.
// The open spray has short pale florets on long fine branches.
function spikelet(mesh,lod,p,end,side,width,base,colour,awn){
  if(lod){
    mesh.point(p,end,side,width*1.23,base,colour)
    return
  }
  const back=v().crossVectors(end.clone().sub(p),side).normalize()
  mesh.sheet(4,5,(t,a)=>{
    const q=p.clone().lerp(end,t)
    const w=width*(.072+Math.sin(t**.74*Math.PI))
    const c=tint(mix(base,colour,t),1+.26*Math.cos(a*2))
    return [shift(q,side,w*Math.cos(a),back,w*.65*Math.sin(a)),c]
  },true)
  if(awn){
    const q=shift(end,end.clone().sub(p),awn,side,.0018)
    mesh.point(p.clone().lerp(end,.64),q,back,width*.27,husk,tip)
  }else{
    const q=shift(end,up,-.002,side,.001)
    mesh.point(end,q,back,width*.78,pollen,straw)
  }
}

function ear(mesh,lod,path,side,draw,colour){
  const n=15+Math.floor(draw(4)*5)
  for(let i=0;i<n;i++){
    const s=i/n,p=path(.771+s*.21),sign=i%2?-1:1
    const k=i*4+51,t=1.04-.52*s
    const q=shift(path(.801+s*.192),side,sign*t*(.004+.003*draw(k)))
    const b=v().crossVectors(side,up)
    const c=tint(colour,.74+.59*draw(k+1))
    spikelet(mesh,lod,p,q,b,.00224*t,husk,c,.63+draw(k+2)*.53)
    if(!lod){
      const glume=shift(q,b,-.0023*t,side,.00085*sign)
      mesh.point(p,glume,side,.00198*t,joint,tint(c,.68))
    }
  }
}

function panicle(mesh,lod,path,side,draw,colour){
  const levels=6+Math.floor(draw(5)*3)
  for(let i=0;i<levels;i++){
    const t=i/levels,start=path(.68+.304*t)
    for(let j=0;j<3;j++){
      const k=55+(i*3+j)*8
      const a=around(i*2.4+j*2.09+.66*draw(k)),b=v().crossVectors(a,up)
      const length=(.041+.043*draw(k+1))*(1-.68*t*t)
      const width=length*(.24+.49*draw(k+2))
      const branch=s=>shift(start,a,width*s,up,length*s*(1-.13*s),side,.007*s*t)
      const c=tint(colour,.78+.42*draw(k+3))
      const joint=branch(.9)
      mesh.point(start,joint,b,lod?.00107:.00061,green,c)
      if(lod){
        mesh.point(shift(joint,up,.013),branch(.4),b,.0035,c,green)
        continue
      }
      for(let h=0;h<4;h++){
        const sign=h%2?-1:1,p=branch(.47+h*.117)
        const q=shift(p,up,.011+.009*draw(k+4+h),a,.005,b,.006*sign)
        spikelet(mesh,lod,p,q,b,.00173,green,c,0)
      }
    }
  }
}

function flag(mesh,lod,path,a,s,length,colour){
  const b=v().crossVectors(a,up),p=path(s)
  const f=t=>shift(p,a,length*(.27*t+.53*t*t),up,length*(t-.76*t*t*t))
  if(lod)return mesh.point(p,f(1),b,.005,green,colour)
  mesh.sheet(9,2,(t,u)=>{
    const w=.0051*(1-.986*t*t)
    return [shift(f(t),b,w*u,up,w*(u*u*.49+u*(.4-t))),tint(mix(green,colour,t),u===0?1.23:.84)]
  })
}

// At distance keep each stem and the taper of its inflorescence.
// The wider panicle breaks into distinct sprays one level earlier.
function silhouette(mesh,lod,path,side,colour,open){
  const h=open?.685:.773
  const joint=path(h),top=path(1)
  const cross=v().crossVectors(up,side)
  const r=open?.0064:.0048
  for(const a of [side,cross]){
    mesh.sheet(1,1,(t,u)=>[shift(path(t*h),a,u*.00138),t?green:dark])
    if(open&&lod===2){
      for(let j=0;j<6;j++){
        const s=j/6,t=h+(1-h)*s
        const q=shift(path(t+.057),a,r*(1-.46*s)*(j%2?1:-1)*3.48)
        mesh.point(q,path(t),a===side?cross:side,r*.51,colour,green)
      }
    }
    mesh.sheet(lod===2?4:2,1,(t,u)=>{
      const w=r*(.105+.88*Math.sin(Math.PI*t))
      return [shift(joint.clone().lerp(top,t),a,u*w),t?tint(colour,open?.77:1):green]
    })
  }
}

function tuft(form,forms,open){
  const height=open?.649:.81
  const age=(form+.5)/forms
  const count=2+(form%3)
  function shape(lod){
    const mesh=plantShape()
    for(let i=0;i<count;i++){
      const draw=k=>hash(form,i+759,k)/4294967296
      const a=around(i*2.4+draw(0)),side=around(tau*draw(1))
      const lean=.036+.176*draw(2),bow=.026+.061*draw(3)
      const y=height*(i===0?1:.68+.27*draw(7))
      const path=t=>shift(v(0,y*t-.018*(1-t),0),a,lean*(.13+.87*t),
        side,bow*t*(.24-t))
      const colour=open?mix(lime,pollen,age):mix(husk,straw,age**1.6)
      if(lod>=2){
        silhouette(mesh,lod,path,side,colour,open)
        continue
      }
      mesh.stalk(path,lod?6:14,lod?3:5,t=>.00139-.00071*t,
        (t,a)=>tint(mix(joint,colour,t**4),.86+.14*Math.cos(a*2)))
      for(let j=0;j<3;j++){
        const t=.18*j+.145
        flag(mesh,lod,path,around(j*2.47+draw(6)*tau),t,(.139+.13*draw(j+12))*(1-t),tint(lime,1-.55*age))
      }
      if(open)panicle(mesh,lod,path,side,draw,colour)
      else ear(mesh,lod,path,side,draw,colour)
    }
    return mesh.geometry()
  }
  return {height,shape,detail:{thresholds:[490,201,66],minShadowPixels:23}}
}

export const grassEar=(form,forms)=>tuft(form,forms,false)
export const grassPanicle=(form,forms)=>tuft(form,forms,true)
