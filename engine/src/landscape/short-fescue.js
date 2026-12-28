import {hash} from './noise.js'
import {v,tau,shift,plantShape,mix,tint} from './plant-shape.js'

const up=v(0,1,0)
const fresh=[.108,.203,.018],olive=[.173,.171,.021]
const straw=[.254,.173,.057],brown=[.115,.053,.016]

// Several small fans of folded leaves. The older blades are caught
// flat between neighbouring crowns. A few kink back toward their roots.
// All measurements in metres, before the height and girth of a plant.
export function shortFescue(form){
  const height=.047
  const draw=(n,k)=>hash(form*53+n,1543+k,5781)/4294967296
  const axis=t=>v(Math.sin(t),0,Math.cos(t))
  const fans=4+Math.floor(draw(0,1)*2)
  const green=mix(fresh,olive,draw(0,2)**1.3)
  const age=.21+.55*draw(0,3)
  const leaning=axis(draw(0,4)*tau)
  const blades=[]
  for(let i=0;i<fans;i++){
    const angle=i*2.4+draw(i,5)*1.3
    const root=axis(angle).multiplyScalar(i?.011+.026*draw(i,6):0)
    root.y=-.008
    const n=6+Math.floor(draw(i,7)*5)
    for(let j=0;j<n;j++){
      const pick=k=>draw(i*11+j,20+k)
      const dry=j>1&&pick(0)<age
      const yaw=angle+Math.PI*j+2.4*(pick(1)-.5)
      const a=axis(yaw),b=v().crossVectors(a,up)
      const base=shift(root,a,.003*pick(2),b,.009*(pick(3)-.5))
      const h=dry?.002+.016*pick(4):height*(i+j===0?1:.37+.73*pick(4))
      const run=dry?.044+.068*pick(5):.011+.055*pick(5)**1.25
      const bend=(dry?.008:.004)+pick(6)*(dry?.021:.024)
      const drift=(pick(7)-.5)*run*.63
      const width=(dry?.00149:.00118)*(.83+.71*pick(8))
      const curl=(pick(9)-.5)*(dry?2.87:1.13)
      const turn=(pick(10)-.5)*.51
      const kink=.38+.41*pick(11)
      const torn=dry&&pick(12)<.48
      const colour=tint(dry?mix(straw,brown,pick(13)**1.6):green,.68+pick(14)*.61)
      const baseColour=tint(mix(brown,colour,dry?.5:.69),.28)
      const endColour=dry?colour:mix(colour,straw,pick(15)**4*.91)
      const rank=pick(16)
      blades.push({a,b,base,dry,h,run,bend,drift,width,curl,turn,kink,torn,colour,baseColour,endColour,rank})
    }
  }
  function shape(level){
    const mesh=plantShape()
    for(const blade of blades){
      const {a,b,base,dry,h,run,bend,drift,width,curl,turn,kink,torn,colour,baseColour,endColour,rank}=blade
      if(h<height&&rank>[1,.91,.63,.33][level])continue
      const half=width*[1,1.12,1.66,2.17][level]
      function point(t){
        const free=Math.max(0,t-kink)/(1-kink)
        const wave=dry?.0041*Math.sin(t*12+curl)*Math.sin(Math.PI*t):0
        const rise=(h-base.y)*t+bend*t*(1-t)*(dry?3.4:2.74)+wave
        const dist=run*(t*(.19+.81*t)+(dry?free*turn:0))
        const sweep=drift*t*t+(dry?.01*free*curl:0)
        const p=shift(base,up,rise,a,dist,b,sweep)
        return shift(p,leaning,dry?0:.012*t*t)
      }
      if(level===3){
        const middle=point(.53)
        mesh.point(middle,base,b,half,colour,baseColour)
        mesh.point(middle,point(1),b,half,colour,endColour)
        continue
      }
      const steps=[9,5,3][level]
      let p,q,side,normal
      mesh.sheet(steps,level?1:2,(t,u)=>{
        if(u===-1){
          p=point(t)
          const axis=point(Math.min(1,t+.008)).sub(point(Math.max(0,t-.008))).normalize()
          const tilt=curl*t+turn
          side=b.clone().applyAxisAngle(axis,tilt)
          normal=v().crossVectors(side,axis).normalize()
          q=t<.57?mix(baseColour,colour,t/.57):mix(colour,endColour,(t-.57)/.43)
        }
        const w=half*(.76+.24*Math.sin(t*3.8))*(1-(torn?.32:.95)*t**3)
        const crease=w*Math.abs(u)*(dry?.14:.48)
        const edge=shift(p,side,w*u,normal,crease)
        return [edge,tint(q,level?1:u<0?.82:u>0?1.13:.76)]
      })
    }
    return mesh.geometry()
  }
  return {height,shape,detail:{thresholds:[169,76,34],shadowThresholds:[99,45,21],minPixels:5,minShadowPixels:7}}
}
