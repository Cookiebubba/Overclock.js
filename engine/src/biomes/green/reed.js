import {v,plantShape,shift,mix,tint,tau} from '../../landscape/plant-shape.js'
import {hash} from '../../landscape/noise.js'

const up=v(0,1,0),axis=a=>v(Math.cos(a),0,Math.sin(a))
const straw=[.39,.236,.089],stem=[.158,.178,.028],old=[.075,.029,.009]

// A short piece of creeping rhizome sending up shoots of different ages.
// LODs take the same seeds for roots, joint heights, aging and heads.
export function reed(form,lod){
  const m=plantShape(),near=lod===0
  for(let i=0;i<5;i++){
    const r=k=>hash(i,form+101,k+199)/4294967296
    const a=i*2.4+r(0),out=axis(a),side=axis(a+tau/4)
    const base=out.clone().multiplyScalar(.05+.22*r(1))
    base.y=-.13
    const dry=r(2)<.26,tall=(dry?1.36:1.81)*(.61+.57*r(3)),lean=.09+.34*r(4)
    const stalk=t=>shift(base,up,tall*t,out,t*t*lean,side,.06*t*(1-t))
    const color=tint(dry?straw:stem,.6+.55*r(5))
    const skin=t=>mix(old,color,t)
    // A straight segment can sit 10 cm from the smooth path.
    // Keep the joint on the actual stem.
    const joint=m.stalk(stalk,[6,2,1][lod],near?5:3,
      t=>near?.008-.005*t:(lod===1?.011:.019)*(1-.32*t),skin)
    for(let j=0;j<8;j++){
      if(lod===2&&j%4!==0&&j%4!==3)continue
      const k=10+j*7,t=.16+j*.092+.045*r(k)
      const along=axis(a+Math.PI*j+r(k+1)),across=v().crossVectors(up,along)
      const age=dry||t<.39,leaf=tint(age?straw:color,.54+.64*r(k+2))
      const len=(1-t*.63)*(.33+.41*r(k+3)),rise=.53+t*.63
      const bend=(age?1.6:.48)+.62*r(k+4)
      const start=joint(t),width=(.013+.011*r(k+5))*[1,1.1,2.2][lod]
      const blade=(f,u)=>{
        const w=width*(1-f*f)*(.58+.42*Math.sin(3*f))
        const p=shift(start,along,len*f*(1-.26*f),up,len*f*(rise-bend*f)+w*.39*Math.abs(u)*Math.min(1,8*f),
          across,w*u+f*f*(r(k+6)-.5)*.24)
        const rib=f===1?1:u===0?1.24:u<0?.83:1.03
        return [p,tint(leaf,(.48+.53*f)*rib*(.87+.19*r(301+Math.round(10*f))))]
      }
      // End in one point. A zero-width last row of the sheet leaves
      // a collapsed triangle and an unlit vertex on each blade.
      const [end,colour]=blade(1,0)
      if(lod===2){
        m.point(start,end,across,width*.58,tint(leaf,.48),colour)
        continue
      }
      const rows=near?10:2,cols=near?4:1
      const baseRow=m.sheet(rows,cols,(t,u)=>blade(t*rows/(rows+1),u))
      const rim=baseRow+rows*(cols+1),tip=m.put(end,colour)
      for(let j=0;j<cols;j++)m.triangle(rim+j,rim+j+1,tip)
    }
    if(r(6)<.47)continue
    const tip=joint(1),head=t=>shift(tip,up,t*.27,out,t*t*.12)
    if(lod===2){
      // Two crossed, continuous silhouettes in the same four triangles
      // previously spent on separate floating seeds.
      const middle=head(.43),end=shift(head(1),up,.045)
      for(const axis of [out,side]){
        const base=m.put(tip,old)
        const left=m.put(shift(middle,axis,-.037),tint(straw,.46))
        const right=m.put(shift(middle,axis,.037),tint(straw,.61))
        const top=m.put(end,straw)
        m.triangle(base,left,right)
        m.triangle(right,left,top)
      }
      continue
    }
    const spike=m.stalk(head,near?4:1,near?4:3,t=>near?.003*(1-.95*t):.009-.005*t,()=>old)
    for(let k=0;k<47;k+=near?1:5){
      const t=k/47,f=axis(k*2.4),w=near?.007:.015
      const p=spike(t),q=shift(p,up,.083-.033*t,f,(.03+.061*r(100+k))*(1-t))
      m.point(p,q,v().crossVectors(f,up),w,old,tint(straw,.44+.68*r(210+k)))
      if(near)m.point(q,p,up,.004,straw,old)
    }
  }
  return m.geometry()
}

// A sparse outer ring. Each triangle represents a small bundle of
// stems, spread on the ground in the same habitat as the close clumps.
export function reedBed(form){
  const m=plantShape()
  for(let i=0;i<27;i++){
    const draw=k=>hash(i,form+438,k)/4294967296
    const a=i*2.4,side=axis(a+tau/4)
    const foot=shift(v(0,-.16,0),axis(a),.86*draw(0))
    const tip=shift(foot,up,1.14+draw(1),axis(a),.42*draw(2))
    const c=mix(stem,straw,draw(3)*.69)
    m.point(foot,tip,side,.086+draw(4)*.055,old,c)
    if(i%2===0)m.point(tip,shift(foot,up,.54),axis(a),.046,c,old)
  }
  return m.geometry()
}

export function lily(form){
  const m=plantShape()
  for(let i=0;i<4;i++){
    const a=i*2.4+form,centre=axis(a).multiplyScalar(i*.11),r=.085+.021*((form+i)%4)
    const c=tint([.056,.126,.016],.69+i*.16)
    centre.y=.01+i*.004
    const hub=m.put(centre,tint(c,.64))
    const ring=m.sheet(3,20,(t,u)=>{
      const f=.25+.75*t,w=a+u*3.02
      return [shift(centre,axis(w),r*f,up,f*f*(.008+.005*Math.sin(w*5))),
        tint(c,.64+f*.38+.13*Math.cos(u*62))]
    })
    // Keep the radial slit open all the way to the single centre.
    for(let j=0;j<20;j++)m.triangle(hub,ring+j+1,ring+j)
  }
  return m.geometry()
}
