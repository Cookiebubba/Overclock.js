import {hash} from './noise.js'
import {mix,tint,v,tau,radial,shift,plantShape} from './plant-shape.js'
import {bladeUV} from './leaf-veins.js'
import {pendantBell} from './lingonberry.js'

const up=v(0,1,0),around=radial(up)
const old=[.065,.037,.021],young=[.163,.205,.038],flush=[.27,.043,.012]
const shade=[.017,.056,.012],green=[.049,.171,.022],lime=[.173,.286,.032]
const rose=[.55,.142,.15],wax=[.72,.58,.45]

function blade(mesh,lod,p,angle,length,pigment,draw,k){
  const dir=around(angle),side=v().crossVectors(dir,up)
  const width=length*(.242+.086*draw(k))*[1,1.05,1.37,1.12][lod]
  const rise=-.06+1.14*draw(k+1),turn=draw(k+2)-.5
  const tip=tint(pigment,.67+.65*draw(k+3)),base=tint(tip,.58)
  const arch=.18+.69*draw(k+4),roll=1.38*(draw(k+5)-.5)
  const path=t=>shift(p,dir,t*length,up,t*length*(rise-arch*t*t),side,.31*length*turn*t*t)
  if(lod===3){
    const middle=shift(path(.48),up,length*.176)
    // At this size one vein map texel covers most of a leaf.
    const tone=tint(tip,.843)
    mesh.point(middle,p,side,width*1.28,tone,tint(base,.84))
    mesh.point(middle,path(1),side,width*1.28,tone,tone)
    return
  }
  const phase=draw(k+6)*tau,flushEdge=draw(k+11)**4
  mesh.sheet([22,6,2][lod],[4,2,1][lod],(t,u)=>{
    const d=Math.abs(u),teeth=lod?0:.054*Math.sin(64*t+phase)*d
    const q=lod===2?t:Math.max(0,(t-.072)/.928)
    const breadth=width*(.034+.966*Math.sin(Math.PI*q**.903)**.638)*(1+teeth+.093*Math.sin(12*t+phase+2*u))
    const s=t-.046*(1-d)*Math.sin(Math.PI*t)
    const y=breadth*(.31*d-.12*u*u+roll*u*(.48+.78*t)+.13*Math.sin(t*11+phase+u)*d)
    const hue=mix(base,tip,Math.min(1,s*3.5))
    const margin=mix(hue,flush,flushEdge*.68*d**4*t)
    const tone=.94+.16*d+.096*Math.sin(s*19+u*3+phase)
    return [shift(path(s),side,breadth*u,up,y),tint(margin,tone),bladeUV(q,u)]
  })
}

// A leaf and occasionally a single nodding bloom grow from the same
// node. The new growth at the end of each twig is narrower and paler.
function shoot(mesh,lod,path,angle,draw,n,base,sunlit){
  for(let i=0;i<n;i++){
    const k=40+i*16,t=base+(1-base)*(i+.22*draw(k))/(n-.57)
    const a=angle+Math.PI*i+.32*i+1.17*(draw(k+1)-.5)
    const p=path(t),size=(.031+.025*draw(k+2))*(i===n-1 ? .77 : 1)
    const leaf=mix(shade,green,.32+.48*t+.2*sunlit)
    const colour=mix(leaf,lime,(.11+.89*sunlit)*t**3)
    blade(mesh,lod,p,a,size,colour,draw,k+3)
    if(lod>1||t<.52||i===n-1||draw(k+10)>.116)continue
    const dir=around(a+.78),length=.006+.004*draw(k+11)
    const neck=s=>shift(p,dir,s*length,up,-s*s*.006)
    const axis=shift(dir,up,-1.43-1.7*draw(k+15)).normalize()
    mesh.stalk(neck,lod?1:3,3,()=>.00039,()=>flush)
    pendantBell(mesh,lod,neck(1),axis,.0042+.002*draw(k+12),mix(rose,wax,.62*draw(k+13)),true)
  }
}

// One rooted cane in a colony. Keep the same branch junctions and
// alternating leaves at all levels, including the sun projection.
export function huckleberry(form){
  const height=.615,root=k=>hash(9283,form,k+381)/4294967296
  function shape(lod){
    const mesh=plantShape({mapped:true})
    const tilt=.21+.67*root(0),lean=(root(1)-.5)*.39
    const main=mesh.stalk(t=>v(tilt*.28*t+.056*Math.sin(t*6.7+root(6)*tau)*t,
      height*t-.045*(1-t),lean*t+.042*Math.sin(t*9.3+root(7)*tau)*t),
      [16,12,8,6][lod],[7,5,3,3][lod],t=>.0052-.00445*t,(t,a)=>tint(mix(old,young,t*t),.82+.18*Math.sin(3*a+13*t)))
    shoot(mesh,lod,main,tau*root(2),root,11,.73,root(3))
    const count=7+Math.floor(4*root(4)),open=root(5)
    for(let j=0;j<count;j++){
      const draw=k=>hash(149+form,j+12,k+783)/4294967296
      const level=.141+.661*(j+draw(0))/count
      const p=main(level),turn=j*2.48+.84*draw(1),a=around(turn),b=v().crossVectors(a,up)
      const span=(.131+.21*draw(2))*(1-.3*level)*(.85+.33*open)
      const rise=(.133+.185*draw(3))*(1-.61*level)
      const bow=.13*(draw(4)-.5),sun=.43*level+.57*draw(5)
      const wave=tau*draw(11),stem=mix(old,flush,.19+.59*draw(10))
      const newWood=mix(young,flush,.68*draw(12)**3)
      const path=mesh.stalk(t=>shift(p,a,span*t*(1.26-.26*t),b,t*(bow+.028*Math.sin(t*9+wave)),
        up,rise*t*(.67+.33*t)+.017*t*Math.sin(t*13+wave)),
        [9,7,4,3][lod],[5,3,3,3][lod],t=>.00218-.00164*t,t=>mix(stem,newWood,t))
      shoot(mesh,lod,path,turn+.89,draw,8+Math.floor(4*draw(6)),.32,sun)
      if(draw(7)>.77)continue
      const q=path(.24+.22*draw(8)),side=around(turn+(j%2?1:-1)*(.81+.59*draw(9)))
      const fork=mesh.stalk(t=>shift(q,side,span*t*.51,up,t*(.052+.046*t)),
        [5,4,2,2][lod],[4,3,3,3][lod],t=>.00137-.0009*t,t=>mix(stem,newWood,t))
      shoot(mesh,lod,fork,turn+.53,k=>draw(k+400),6,.19,sun*.78)
    }
    return mesh.geometry()
  }
  return {height,shape,detail:{thresholds:[456,178,59],shadowThresholds:[334,143,52],minPixels:8,minShadowPixels:15}}
}
