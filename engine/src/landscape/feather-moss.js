import {hash} from './noise.js'
import {v,shift,plantShape,tint,mix} from './plant-shape.js'

const up=v(0,1,0),red=[.108,.027,.006]
const pale=[.151,.187,.037],young=[.081,.142,.019]

// One new shoot bends over as its leaves open. Shorter branches
// spread from alternate sides and curve back towards the tip.
function branch(mesh,lod,p,a,b,length,lift,turn,colour){
  const path=t=>shift(p,a,t*length,b,turn*t*t*length,up,length*t*(lift-.46*t))
  const shade=tint(colour,.44)
  if(lod===3){
    mesh.point(p,shift(path(.9),up,.0035),shift(b,up,(turn-.13)*5.2),.00161,shade,colour)
    return
  }
  if(lod===2){
    const mid=shift(path(.46),up,.00209)
    mesh.point(mid,p,b,.001211,colour,shade)
    mesh.point(mid,path(1),b,.001211,colour,colour)
    return
  }
  mesh.sheet(4,2,(t,u)=>{
    const w=(lod?.000876:.00059)*(1-.7*t**4)
    return [shift(path(t),b,u*w,up,-Math.abs(u)*w*(lod?.87:.65)),mix(shade,colour,t)]
  })
  if(lod)return
  const n=4+Math.floor(Math.min(1,length/.012)*4)
  for(let k=0;k<n;k++){
    const side=k%2?-1:1,t=k/n*.86
    const origin=path(t),l=.00235-t*.00081
    const tinting=tint(colour,.74+.37*t+.08*side)
    mesh.sheet(2,2,(s,u)=>{
      const curl=(.71-.34*t)*s
      const width=(s===.5?.00062:.00021)*u
      const tip=shift(origin,a,l*.72*s,b,side*curl*l+width,up,l*s*(.74-.39*s)+Math.abs(width)*.54)
      return [tip,tint(tinting,.55+.56*s)]
    })
  }
}

export function featherMoss(form){
  const height=.028,shoots=5+form%3
  function shape(lod){
    const mesh=plantShape()
    for(let i=0;i<shoots;i++){
      const draw=k=>hash(form+892,i-175,k+834)/4294967296
      const yaw=i*2.4+2.21*draw(0),a=v(Math.sin(yaw),0,Math.cos(yaw)),b=v().crossVectors(a,up)
      const tall=height*(.23+.74*draw(1))
      const run=.008+.026*draw(2),sway=.025*(draw(3)-.5)
      const origin=shift(v(0,-.014,0),a,.012*draw(4),b,.028*(draw(8)-.5))
      const bow=.37+draw(9)*1.17
      const stem=t=>shift(origin,a,t*t*run,b,sway*t*t,up,(tall+.014)*t*(1+bow*(1-t)))
      const tip=tint(mix(young,pale,draw(5)),.33+.81*draw(6))
      if(lod===0)mesh.stalk(stem,8,4,t=>.00057-.00032*t,t=>mix(red,tip,t*t))
      else mesh.sheet([0,5,3,2][lod],1,(t,u)=>[shift(stem(t),b,u*(lod>=2?.00116:.00089)),mix(red,tip,t)])
      const count=10+Math.floor(draw(7)*5)
      for(let j=0;j<count;j++){
        const k=30+j*6,t=.24+.74*(j+.63*draw(k))/count,sign=j%2?-1:1
        const length=(.0083+.0074*draw(k+1))*(1-.76*t**4)
        const side=shift(b.clone().multiplyScalar(sign),a,.37*t+.19*draw(k+2)).normalize()
        const light=(.37+.69*t)*(.83+.36*draw(k+3))
        branch(mesh,lod,stem(t),side,a,length,-.07+.91*draw(k+4),draw(k+5)*.26,tint(tip,light))
      }
    }
    return mesh.geometry()
  }
  return {height,shape,detail:{thresholds:[71,39,19],shadowThresholds:[49,24,12],minPixels:6,minShadowPixels:5}}
}
