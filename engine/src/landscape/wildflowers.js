import {hash} from './noise.js'
import {mix,tint,v,tau,radial,shift,plantShape} from './plant-shape.js'

const up=v(0,1,0),around=radial(up),turn=2.39996323
const root=[.032,.052,.012],sage=[.061,.146,.038],green=[.135,.213,.048]
const cream=[.79,.741,.61],milk=[.87,.836,.829],heart=[.397,.236,.042]
const lavender=[.292,.253,.808],blue=[.063,.054,.549],violet=[.07,.025,.215]

function stem(mesh,path,lod,width){
  mesh.stalk(path,[14,7,4,2][lod],[6,4,3,3][lod],
    t=>width*(1-.45*t)*(lod>=2?1.34:1),
    (t,a)=>tint(mix(root,green,Math.sqrt(t)),.83+.17*Math.cos(3*a)))
}

// Alternate leaves with a raised rib. Split the lower leaves of
// yarrow into pairs of little combs along each side of the stem.
function foliage(mesh,path,lod,draw,split){
  if(lod===3)return
  const n=split?11:8
  for(let i=0;i<n;i++){
    const k=i*8+20
    const t=.044+.676*(i/n)**1.26,p=path(t)
    const a=around(i*turn+.42*draw(k)),b=v().crossVectors(a,up)
    const rise=.31+.53*draw(k+1)+.36*t,twist=draw(k+2)-.5
    const len=(split?.111:.078)*(.85+.43*draw(k+3))*(1-.75*t)
    const w=len*(split?.125:.039+.073*Math.max(0,1-t*6))
    const colour=tint(sage,.61+.64*draw(k+4))
    const leaf=s=>shift(p,a,len*s*.89,up,len*s*(rise-.62*s*s),b,twist*len*s*s*.62)
    if(lod===2){
      mesh.point(p,leaf(1),b,w,root,colour)
      continue
    }
    mesh.sheet(lod?4:9,lod?1:2,(s,u)=>{
      const q=.057+Math.sin(s**.85*Math.PI)
      const r=w*(split?.16:1)*q
      return [shift(leaf(s),b,u*r,up,r*(.3*u*u+twist*u*s)),u===0?green:colour]
    })
    if(!split)continue
    const steps=lod?6:14
    for(let j=0;j<steps;j++){
      for(const sign of [-1,1]){
        const s=.072+(j+.54+.21*sign)*.877/steps
        const d=w*(.14+Math.sin(Math.PI*s**.73))
        const base=leaf(s),end=shift(leaf(Math.min(1,s+.052)),b,d*sign,up,d*(.18+twist*sign))
        mesh.point(base,end,a,w*(lod?.47:.171),root,colour)
        if(!lod)for(const side of [-1,1]){
          const joint=base.clone().lerp(end,.58)
          const tip=shift(end,a,d*side*.37,up,d*(.165+side*.18))
          mesh.point(joint,tip,a,w*.099,colour,tint(colour,1.18))
        }
      }
    }
  }
}

function smallHead(mesh,p,axis,r,c,lod,phase){
  const ring=radial(axis),n=5
  const depth=r*.83
  const base=mesh.sheet(1,n,(t,a)=>{
    const d=t?r*(lod?.97:.56):r*.24
    return [shift(p,ring(a),d,axis,t?0:-depth),t?(lod?c:heart):sage]
  },true)
  mesh.fan(shift(p,axis,r*.38),heart,base+n,n)
  if(lod)return
  for(let j=0;j<n;j++){
    const a=ring(j*tau/n+phase),b=v().crossVectors(a,axis)
    const curl=Math.cos(j*3.03+phase)*.24
    mesh.sheet(3,4,(t,u)=>{
      const w=r*(.093+.547*t*(2-t))
      const q=shift(p,a,r*(.28+.79*t-.248*t*u*u+.13*curl),b,u*w,axis,r*(.31*t-.49*t*t+.16*u*u+curl*t))
      return [q,tint(c,.77+.19*t+.21*curl)]
    })
    mesh.point(shift(p,a,r*.31),shift(p,a,r*.43,axis,r*.43),b,r*.17,heart,cream)
  }
}

// Put the outside branches lower down the stalk. Their tops meet the
// centre in a gently crowned, almost flat group of white flower heads.
export function yarrow(form,forms){
  const draw=k=>hash(form,2104,k)/4294967296
  const height=.58,lean=around(draw(0)*tau),arc=around(draw(1)*tau)
  const path=t=>shift(v(0,height*t-.013,0),lean,t*(.03+.078*draw(2)),arc,t*(1-t)*.143)
  const axis=shift(up,lean,.38*draw(3),arc,-.25).normalize()
  const ring=radial(axis),count=6+Math.floor(5*draw(4))
  const radius=.026+.019*draw(5),c=mix(cream,milk,draw(6))
  const budding=(form+.5)/forms>.88
  function shape(lod){
    const mesh=plantShape()
    stem(mesh,path,lod,.00193)
    foliage(mesh,path,lod,draw,true)
    const p=shift(path(1),axis,.017)
    if(lod===3){
      const n=7,q=mesh.sheet(1,n,(t,a)=>[
        shift(p,ring(a),radius*(t?1.07:.14),axis,t?-.004:-.025),t?c:green],true)
      mesh.fan(p,budding?cream:c,q+n,n)
      return mesh.geometry()
    }
    for(let j=0;j<count;j++){
      const k=170+j*24,t=j/count,r=Math.sqrt(t)*radius
      const a=ring(j*turn+.46*draw(k))
      const base=path(1-t*(.09+.085*draw(k+1)))
      const end=shift(p,a,r,axis,-.012*t+.009*(draw(k+2)-.5))
      const joint=shift(end,axis,-.014)
      const branch=s=>shift(base.clone().lerp(joint,s),a,s*(1-s)*r*.56)
      const young=budding&&draw(k+3)>.18
      const colour=young?mix(green,cream,.62):tint(c,.87+.21*draw(k+4))
      if(lod<2)mesh.stalk(branch,lod?1:4,3,s=>.00087-.0004*s,()=>sage)
      else{
        mesh.point(base,end,v().crossVectors(axis,a),.0013,sage,green)
        smallHead(mesh,end,axis,.0115,colour,lod,j)
        continue
      }
      const heads=5+Math.floor(5*draw(k+5))
      for(let h=0;h<heads;h++){
        const off=ring(h*turn+j*1.72)
        const extent=h/heads
        const q=shift(end,off,.011*Math.sqrt(extent),axis,.003*draw(k+6+h)-.002*extent)
        const direction=shift(axis,off,extent*.73,a,.38*draw(k+3)).normalize()
        const size=(.0037+.0019*draw(k+15+h))*(young?.62:1)
        mesh.point(joint,shift(q,direction,-size*.41),v().crossVectors(axis,off),.00063,sage,green)
        smallHead(mesh,q,direction,size,colour,lod||young,j+h)
      }
    }
    return mesh.geometry()
  }
  return {shape,height}
}

// A hanging corolla. Five ribs fan out into curled points, leaving
// the end open so the throat and forked style show from below.
function bell(mesh,p,axis,size,lod,closed,pigment,phase){
  const ring=radial(axis)
  const r=size*(closed?.176:.469),n=[60,20,10,5][lod]
  const length=size*(closed?.83:1)
  const throat=mix(violet,pigment,.65)
  mesh.sheet([11,5,2,1][lod],n,(t,a)=>{
    const lobe=.5+.5*Math.cos(5*a)
    const curl=Math.sin(a*2+phase)
    const s=t*(1+(closed?0:.054*curl)*t**3-(closed?.03:.34)*(1-lobe**.54)*t**2)
    const opening=closed?.29+.69*Math.sin(s*Math.PI)-.269*s**7:
      .226+.42*s+.235*(1-(1-s)**4)+(.21+.081*curl)*s**6
    const width=r*opening*(1+.054*lobe+.024*Math.sin(10*a+.85*t))
    const c=mix(throat,pigment,Math.min(1,1.93*s))
    const vein=.15*lobe**6+.24*(1-lobe)**6+.066*Math.sin(a*20+phase+t*3)
    const edge=closed?0:t**8*(.041-.024*curl)
    const q=shift(p,ring(a+(closed?.31:.086)*s),width,axis,length*(s-edge))
    return [q,tint(c,.94-vein+.153*t+.084*curl)]
  },true)
  if(lod>1)return
  // The green cup narrows towards the stalk. Slender sepals turn
  // back outside this rim, clear of the widening bell.
  const cup=[.048,.058,.015]
  const socket=t=>shift(p,axis,size*(t-.98)*.177)
  mesh.stalk(socket,lod?1:3,10,t=>size*(.046+.094*t),
    (t,a)=>tint(mix(cup,sage,t),.72+.28*Math.cos(5*a)))
  for(let i=0;i<5;i++){
    const a=ring(tau*i/5),b=v().crossVectors(a,axis)
    const turn=.17+.083*Math.cos(i*2+phase)
    mesh.sheet(lod?2:5,lod?1:2,(t,u)=>{
      const q=shift(p,a,size*(.105+.39*t),axis,-size*(.027-.15*t+turn*t*t),
        b,size*u*(.049-.045*t))
      return [q,tint(mix(cup,green,t*t),u===0?1.31:.72)]
    })
  }
  if(closed)return
  const centre=t=>shift(p,axis,length*t*.817)
  const pale=[.59,.51,.73]
  mesh.stalk(centre,1,5,t=>size*(.049-.022*t),t=>mix(lavender,pale,t))
  for(let j=0;j<3;j++){
    const a=ring(tau*j/3)
    mesh.stalk(t=>shift(centre(1),axis,size*.29*t*(1-t),a,size*.116*t),lod?2:6,4,
      t=>size*(.022+.01*t*t),t=>mix(pale,cream,t))
  }
}

export function harebell(form,forms){
  const draw=k=>hash(form,961,k)/4294967296
  const height=.407,lean=around(draw(0)*tau),arc=around(draw(1)*tau)
  const path=t=>shift(v(0,(height-.024)*t-.01,0),lean,t*(.044+.107*draw(2)),arc,t*(1-t)*.156)
  const count=2+Math.floor(4*draw(3)),colour=mix(blue,lavender,(form+.5)/forms)
  function shape(lod){
    const mesh=plantShape()
    stem(mesh,path,lod,.00106)
    foliage(mesh,path,lod,draw,false)
    for(let i=0;i<count;i++){
      const k=112+i*10
      const side=around(turn*i+tau*draw(4))
      const base=path(1-i/count*.285)
      const length=.023+.043*draw(k),size=.021+.013*draw(k+1)
      const closed=i>0&&draw(k+2)<.25
      const dip=closed?-.84:.14+.79*draw(k+3)
      const axis=shift(side,up,-dip).normalize()
      const tip=shift(base,side,length,up,.019+.029*draw(k+4))
      const branch=t=>shift(base,side,length*t*t,up,(tip.y-base.y)*t*(2-t)+2*length*dip*t*t*(1-t))
      if(lod>1)mesh.point(base,tip,v().crossVectors(side,up),.00116,sage,green)
      else mesh.stalk(branch,lod?3:9,lod?3:5,t=>.00072+.00185*t**10,()=>sage)
      bell(mesh,tip,axis,size,lod,closed,tint(colour,.88+.28*draw(k+5)),tau*draw(k+6))
    }
    return mesh.geometry()
  }
  return {height,shape}
}
