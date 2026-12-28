import {hash} from './noise.js'
import {mix,tint,v,tau,radial,shift,plantShape} from './plant-shape.js'

const up=v(0,1,0),around=radial(up)
const twig=[.07,.036,.012],joint=[.24,.046,.019],newLeaf=[.132,.231,.031],green=[.028,.103,.018]
const pearl=[.75,.72,.65],pink=[.64,.25,.24],calyx=[.26,.028,.014]

// Evergreen, alternate blades. The broadest part is above the middle.
// Turn the edges down and indent the tip on each side of the midrib.
function leaf(mesh,lod,origin,angle,length,tip,draw,k){
  const along=around(angle),side=v().crossVectors(along,up)
  // With the blade folded into one triangle we need some of the height
  // of the rolled edges in the tip, or a whole patch vanishes side on.
  const width=length*(.233+.076*draw(k))*(lod===1?1.075:1)
  const turn=draw(k+1)-.5,tilt=.12+.85*draw(k+2)+[0,.267,.357,.281][lod]
  const colour=tint(tip,.68+.54*draw(k+3))
  const base=tint(colour,.55)
  const axis=t=>shift(origin,along,length*t,side,length*turn*.22*t*t,
    up,length*t*(tilt-.48*t+.041*Math.sin(t*5)))
  if(lod===3){
    mesh.point(axis(.81),origin,side,width*1.87,colour,base)
    return
  }
  if(lod===2){
    mesh.sheet(2,1,(t,u)=>[shift(axis(t),side,u*width*(t===.5?1.26:.24)),t?colour:base])
    return
  }
  mesh.sheet(lod?4:11,lod?2:6,(t,u)=>{
    const a=Math.abs(u)
    const s=t-.056*t**14*(1-a)**2
    const w=width*(.066+.934*Math.sin(Math.PI*t**1.22)**.58)
    const y=w*(.31*a-.56*a**4+turn*u*t-.052*(1-a)**4)
    const vein=u===0?1.37-.26*t:.88+.12*a+.11*Math.sin(t*31-a*4)
    const pigment=mix(base,colour,Math.min(1,s*4))
    return [shift(axis(s),side,w*u,up,y),tint(pigment,vein)]
  })
}

// The four lobes of the lingonberry flare outwards. The five shorter
// lobes of an urn-shaped corolla curve back into a narrower throat.
export function pendantBell(mesh,lod,p,axis,size,blush,urn=false){
  const ring=radial(axis)
  const centre=t=>shift(p,axis,t*size)
  if(lod>=2){
    mesh.point(centre(1),p,ring(0),.5*size,pearl,blush)
    return
  }
  const lobes=urn?5:4
  mesh.sheet(lod?3:9,lod?2*lobes:6*lobes,(t,angle)=>{
    const lobe=Math.cos(angle*lobes)
    const u=t-(.084-.074*lobe)*(urn ? .61:1)*t**7
    const opening=urn ? .124+.077*u+.258*Math.sin(Math.PI*u)+.034*lobe*u**5
      :.13+.24*u+.16*Math.sin(Math.PI*u)+.053*lobe*u**4
    const c=t<.21?mix(calyx,blush,t/.21):mix(blush,pearl,Math.min(1,(t-.21)*(urn?1.83:2.6)))
    return [shift(centre(u),ring(angle),size*opening),tint(c,.96+.07*lobe)]
  },true)
  if(!lod)mesh.stalk(t=>centre(.43+t*.71),2,4,()=>.024*size,()=>[.64,.48,.2])
}

export function lingonberry(form){
  const height=.115,count=5+form%3
  function shape(lod){
    const mesh=plantShape()
    for(let i=0;i<count;i++){
      const draw=k=>hash(form+1712,i+146,k+1925)/4294967296
      const turn=2.4*i+draw(1)*.89,a=around(turn),b=v().crossVectors(a,up)
      const tall=i===0?height:height*(.45+.54*draw(2))
      const side=i===0?0:.013+.043*draw(3),bend=(draw(4)-.5)*.056
      const reach=.013+.038*draw(5)
      const path=t=>shift(v(0,t*tall-.016*(1-t),0),a,side+reach*t*(1.36-.36*t),
        b,bend*t*(1-t)*3.6+.002*Math.sin(15*t+turn))
      const fresh=draw(6)
      const young=mix(green,newLeaf,fresh)
      if(lod===3){
        for(const edge of [a,b])mesh.sheet(2,1,(t,u)=>[shift(path(t),edge,.0012*u),t?green:twig])
      }else mesh.stalk(path,[12,6,3][lod],[5,3,3][lod],t=>(.00109-.00051*t)*(lod?1.47:1),
        (t,angle)=>tint(mix(twig,joint,t),.91+.09*Math.cos(angle)))
      const bloom=draw(8)<=.23&&form%4!==0
      const leaves=9+Math.floor(draw(7)*6)
      for(let j=0;j<leaves;j++){
        const k=j*12+100,t=.18+.76*(j+.57*draw(k))/leaves
        const angle=turn+j*2.83+.34*draw(k+1)
        const length=.011+.008*draw(k+2)
        const paint=mix(tint(green,.53+.46*t),young,t**2.4)
        leaf(mesh,lod,path(t),angle,length,paint,draw,k+3)
      }
      if(!bloom){
        for(let j=0;j<2;j++)leaf(mesh,lod,path(.962+j*.038),turn+leaves*2.83+j*2.66,.011-.003*j,
          mix(young,newLeaf,.54),draw,271+j*5)
        continue
      }
      const n=2+Math.floor(draw(9)*4)
      for(let j=0;j<n;j++){
        const k=11+j*8,side=around(j*2.39+turn)
        const start=path(.97-.047*j/n)
        const bend=.0026+.0022*draw(k),alt=.0017+.0032*draw(k+1)
        const neck=t=>shift(start,side,bend*t,up,alt*t*(3-2*t))
        const axis=shift(side,up,-1.37-.64*draw(k+2)).normalize()
        if(lod<2)mesh.stalk(neck,lod?2:4,4,()=>.00033,t=>mix(joint,calyx,t))
        pendantBell(mesh,lod,neck(1),axis,.0041+.0026*draw(k+3),mix(pink,pearl,draw(k+4)))
      }
    }
    return mesh.geometry()
  }
  return {height,shape,detail:{thresholds:[192,89,28],shadowThresholds:[122,59,19],minPixels:4,minShadowPixels:12}}
}
