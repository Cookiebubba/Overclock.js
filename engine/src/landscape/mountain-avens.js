import {hash} from './noise.js'
import {bladeUV} from './leaf-veins.js'
import {mix,tint,v,tau,radial,shift,plantShape} from './plant-shape.js'

const up=v(0,1,0),around=radial(up),height=.104
const bark=[.063,.021,.008],stem=[.102,.077,.019],rust=[.162,.043,.011]
const dark=[.016,.039,.004],fresh=[.038,.156,.009],rim=[.221,.187,.072]
const white=[.757,.799,.761],cream=[.57,.351,.051],gold=[.82,.302,.004]
const dust=[.964,.399,.005],heart=[.421,.272,.009]

// The lateral veins gather the leaf into lobes. Fold each half
// independently above its midrib and roll the pale margins down.
function leaf(mesh,lod,p,a,b,length,reach,lift,twist,green,phase){
  const joint=shift(p,a,reach,up,reach*1.32)
  const w=length*(.274+.053*Math.sin(phase))*(lod===3?1.14:1)
  const axis=t=>shift(joint,a,length*t*Math.sqrt(1-lift*lift*.71),
    up,length*t*(lift+.35*(1-t)),b,.23*length*twist*t*t)
  const base=tint(green,.46)
  if(!lod)mesh.stalk(t=>p.clone().lerp(joint,t),2,4,t=>.00052-.00017*t,t=>mix(bark,base,t))
  else if(lod<3)mesh.point(p,joint,b,.00071,bark,base)
  if(lod===3){
    const mid=axis(.49)
    mesh.point(mid,p,b,w*1.29,green,base)
    mesh.point(mid,axis(1),b,w*1.29,green,green)
    return
  }
  mesh.sheet([36,10,4][lod],[8,4,2][lod],(t,u)=>{
    const d=Math.abs(u),width=.037+.963*Math.sin(Math.PI*t)**.57,x=d*width
    const offset=8*t-1.07*x-.58*d*d+.064*u*Math.cos(phase)
    const lobe=1-(.5+.5*Math.cos(tau*offset))**2
    const edge=lod?0:lobe*d*d
    const span=w*width*(1+edge*.273+.054*Math.cos(11*t+phase)*u)
    const curl=.54*d-.72*d**5+twist*u*(t-.18)-.119*(1-d)**8
    const roll=lod?.016:.227*x*lobe
    const point=shift(axis(t),b,u*span,up,span*(curl+roll))
    const body=mix(base,green,Math.min(1,t*3.5))
    const c=mix(body,rim,d**6*(.135+.145*Math.cos(phase))*(.68+.32*lobe))
    return [point,tint(c,(.58+.49*lobe)*(d===0?.68:1)),bladeUV(t,u)]
  })
}

// A woody runner roots below the surface and turns up at its tips.
// Neighbouring tips grow together into a mat.
function runners(mesh,lod,draw){
  for(let j=0;j<4;j++){
    const k=200+j*220,yaw=2.4*j+draw(k)*1.42
    const a=around(yaw),b=v().crossVectors(a,up)
    const radius=j?.021+draw(k+1)*.012:.004
    const tip=.012+.007*draw(k+2)
    const path=t=>shift(v(0,-.014,0),a,radius*t,
      up,(tip+.014)*(1-(1-t)**2),b,radius*.47*t*(1-t))
    const joint=mesh.stalk(path,[8,4,2,1][lod],lod?3:6,t=>.00165-.00081*t,t=>mix(bark,rust,t))
    const count=6+Math.floor(draw(k+3)*3)
    for(let i=0;i<count;i++){
      const s=k+12+i*12,t=i/(count-1)
      const p=joint(.48+.52*t),ray=around(yaw+i*2.4+.48*draw(s))
      const size=(.019+.0094*draw(s+1))*(1-.35*t*t)
      const pigment=tint(mix(dark,fresh,.62*t+.38*draw(s+2)),.68+.54*draw(s+3))
      const green=draw(s+4)<.085?mix(pigment,rust,.53):pigment
      const lift=.13+.46*t+.34*draw(s+5)
      leaf(mesh,lod,p,ray,v().crossVectors(ray,up),size,.002+.004*draw(s+6),
        lift,.79*draw(s+7)-.395,green,tau*draw(s+8))
    }
  }
}

// Separate overlapping petals, raised edges, and a shallow trough
// from the yellow throat to each rounded tip. The sepals fold around
// a bud, then spread behind the white petals as they open.
function corolla(mesh,lod,p,axis,ring,draw,state){
  const bud=state==='bud',spent=state==='fruit',cup=state==='cup'
  const n=draw(5)<.13?9:8
  const yaw=draw(6)*tau
  const radius=.0118+.0031*draw(7)
  const reach=radius*(bud?.32:cup?.78:1)
  const rise=radius*(bud?.89:cup?.65:.15+.16*draw(8))
  const offset=Math.floor(draw(9)*16)
  if(lod===3){
    if(spent)return
    const width=reach*.96
    const first=mesh.sheet(1,n,(t,a)=>[
      shift(p,ring(a+yaw),t?width*.31:width,axis,t?.00043:rise*.93),
      t?cream:white,undefined,[t?0:bud?.24:1,offset]],true)
    mesh.fan(shift(p,axis,.002),gold,first+n,n)
    return
  }
  for(let j=0;j<n;j++){
    const i=30+j*12
    const angle=yaw+tau*(j+.15*draw(i))/n
    if(lod<2||bud){
      const a=ring(angle+.39),b=v().crossVectors(a,axis)
      const colour=mix(dark,rust,draw(i+1))
      mesh.sheet(lod?3:7,2,(t,u)=>{
        const w=.00014+.00148*Math.sin(Math.PI*t)**.77
        const r=bud?.0051*Math.sin(2.29*t):.0079*t
        const z=bud?.0094*t-.0022:-.0021+.0021*t-.0026*t**3
        const point=shift(p,a,r,b,w*u,axis,z+Math.abs(u)*w*.39)
        return [point,mix(colour,stem,t)]
      })
    }
    if(spent)continue
    const a=ring(angle),b=v().crossVectors(a,axis)
    const length=reach*(.91+.15*draw(i+2)),lift=rise*(.79+.39*draw(i+3))
    const span=length*(.339+.087*draw(i+4))
    const twist=.14+.23*draw(i+5)
    const tip=tint(white,.84+.16*draw(i+6))
    const phase=(offset+9*j)%16
    mesh.sheet([16,7,3][lod],[12,4,2][lod],(t,u)=>{
      const d=Math.abs(u)
      const w=span*(.06+.94*Math.sin(Math.PI*t**1.45)**.62)
      const r=bud?length*Math.sin(2.42*t):length*t
      const notch=.039*Math.cos(5*u+t*2+angle)*t**4
      const fold=.245*u*u+twist*u+.041*Math.sin(13*u+angle)*t-.026*Math.cos(5*u+3*t)
      const z=lift*(bud?t:t**1.54)+w*fold+notch*length+.00026*(j%2)
      const point=shift(p,a,r,b,u*w,axis,z)
      const pigment=mix(cream,tip,Math.min(1,2.21*t))
      const stria=.926+.069*Math.sin(13*u+t*1.4+angle)+.061*d
      return [point,tint(pigment,stria),undefined,[bud?.24:.38+.62*t,phase]]
    })
  }
}

function pad(mesh,lod,p,axis,ring,pigment){
  const n=[22,12,8,5][lod],rows=[6,3,2,1][lod]
  const size=[.0024,.0028,.0037,.0045][lod]
  const first=mesh.sheet(rows,n,(t,a)=>{
    const angle=t*2.11-.81
    const point=shift(p,ring(a),size*Math.cos(angle),axis,.0001+.0027*Math.sin(angle))
    return [point,mix(stem,pigment,Math.min(1,2*t))]
  },true)
  mesh.fan(shift(p,axis,.00285),pigment,first+n*rows,n)
}

// The outside filaments splay over the petals. The tightly packed
// inner ones leave the centre of the flower a little greener.
function stamens(mesh,lod,p,axis,ring,draw){
  pad(mesh,lod,p,axis,ring,lod>1?gold:heart)
  if(lod>1)return
  const count=73+Math.floor(16*draw(11))
  for(let j=0;j<count;j++){
    const k=1104+j*6
    const t=Math.sqrt((j+.6)/count)
    const a=ring(2.39996*j+.15*draw(k)),b=v().crossVectors(a,axis)
    const h=.00267+.0015*draw(k+1)+.00046*t
    const rad=.00055+.00172*t,run=.00342*t**1.47*(.81+.34*draw(k+2))
    const stalk=s=>shift(p,a,rad+run*s*s,b,(draw(k+3)-.5)*.001*s,axis,.00024+h*s)
    const c=mix(gold,dust,draw(k+4))
    if(lod===1){
      mesh.point(stalk(0),stalk(1),b,.00023,cream,gold)
      mesh.point(stalk(.89),stalk(1.09),b,.00051,c,dust)
    }else{
      mesh.stalk(stalk,3,4,t=>.000137-.000032*t,t=>mix(cream,gold,t))
      const point=stalk(1),d=.000321+.000133*draw(k+5)
      mesh.sheet(3,5,(s,w)=>{
        const r=d*(.32+.68*Math.sin(s*Math.PI))
        return [shift(point,a,r*Math.cos(w),b,r*.75*Math.sin(w),axis,(s-.47)*d*2.26),mix(c,dust,s)]
      },true)
    }
  }
}

function seedHead(mesh,lod,p,axis,ring,draw){
  pad(mesh,lod,p,axis,ring,cream)
  for(let j=0;j<[33,19,11,6][lod];j++){
    const k=1532+j*5,angle=tau*draw(k)
    const curl=.87+1.5*draw(k+1),length=.011+.006*draw(k+2)
    const tangle=.0021+.0023*draw(k+3)
    const tip=tint(cream,.64+.26*draw(k+4))
    mesh.sheet([9,5,3,1][lod],1,(t,u)=>{
      const a=angle+curl*t
      const w=[.00018,.00026,.00039,.00056][lod]*(1-.81*t**3)
      const q=shift(p,ring(a),tangle*(.54+1.14*t-1.29*t*t),ring(a+tau*.25),u*w,axis,t*length)
      return [q,mix(rust,tip,t)]
    })
  }
}

// The down follows the drawn segments, with dark glands crowded
// below the calyx. Its roots stay inside the tapered stem.
function scape(mesh,lod,path,draw,bow){
  const colour=t=>mix(bark,stem,t)
  if(lod>=2){
    mesh.sheet(lod===2?4:2,1,(t,u)=>[shift(path(t),bow,u*.00087),colour(t)])
    return
  }
  const radius=t=>.00079-.00034*t
  const line=mesh.stalk(path,lod?7:19,lod?4:8,radius,(t,a)=>tint(colour(t),.85+.23*Math.cos(a*3+t*13)))
  if(lod)return
  for(let j=0;j<384;j++){
    const k=1890+5*j,t=.98-.72*draw(k)**1.63
    const a=around(tau*draw(k+1)),b=v().crossVectors(a,up)
    const p=shift(line(t),a,.8*radius(t))
    const q=shift(p,a,.00028+.00069*draw(k+2),up,.00071*(draw(k+3)-.69))
    if(draw(k+4)<t*t*.45)mesh.point(q,p,b,.000066,bark,rust)
    else mesh.point(p,q,b,.000042,stem,[.39,.35,.24])
  }
}

export function mountainAvens(form,forms=12){
  const draw=k=>hash(9147,form,k+611)/4294967296
  const stage=(form+.5)/forms
  const state=stage>.9?'fruit':stage>.77?'bud':stage>.58?'cup':'open'
  const tilt=(state==='bud'?.56:.07)+draw(0)*.71
  const axis=shift(v(0,Math.cos(tilt),0),around(tau*draw(1)),Math.sin(tilt))
  const ring=radial(axis)
  const lean=around(tau*draw(2)),bow=around(tau*draw(3))
  const lift=height*(state==='fruit'?.81:state==='bud'?.79:.91+.05*draw(4))
  const path=t=>shift(v(0,lift*t-.017*(1-t),0),lean,(.009+.025*draw(12))*t,
    bow,.052*t*(1-t),axis,.005*t**11)
  const p=path(1)
  function shape(lod){
    const mesh=plantShape({mapped:true,thin:true})
    runners(mesh,lod,draw)
    scape(mesh,lod,path,draw,bow)
    corolla(mesh,lod,p,axis,ring,draw,state)
    if(state==='fruit')seedHead(mesh,lod,p,axis,ring,draw)
    else if(state==='bud')pad(mesh,lod,p,axis,ring,cream)
    else stamens(mesh,lod,p,axis,ring,draw)
    return mesh.geometry()
  }
  return {height,shape,state,detail:{thresholds:[209,92,39],shadowThresholds:[128,57,24],
    minPixels:4,minShadowPixels:6}}
}
