import {contactSettings,gravelPrint} from './gravel-print.js'
import {depositLayer,stoneStride} from './deposits.js'
import {shingleBand} from './shingle.js'
import {nearby} from './nearby.js'
import {hash,noise} from './noise.js'

const valid=(x,a,b)=>Number.isFinite(x)&&x>=a&&x<=b
const unit=x=>Math.min(1,Math.max(0,x))
const smooth=x=>{x=unit(x);return x*x*(3-2*x)}

function smoothing(rule){
  if(!rule||typeof rule!=='object'||Array.isArray(rule))throw RangeError('Invalid gravel smoothing')
  const {radius=.52,fade=.49,minWidth=.017,amount=1}=rule
  if(!valid(radius,.05,2)||!valid(fade,.1,2)||!valid(minWidth,0,.08)||!valid(amount,0,1))
    throw RangeError('Invalid gravel smoothing')
  return {radius,fade,minWidth,amount}
}

export function gravelSettings(rule){
  if(!rule||typeof rule!=='object'||Array.isArray(rule))throw RangeError('Invalid gravel settings')
  const {cells=32,density=.97,diameter=[.007,Math.min(.054,2/cells)],rim=.9}=rule
  if(!Number.isInteger(cells)||!valid(cells,8,48)||!valid(density,0,1)||!valid(rim,0,1)||
    !Array.isArray(diameter)||diameter.length!==2||!valid(diameter[0],.004,.03)||
    !valid(diameter[1],diameter[0],Math.min(.08,2/cells)))
    throw RangeError('Invalid gravel settings')
  return {cells,density,diameter:[...diameter],rim,
    ...rule.contact!==undefined&&{contact:contactSettings(rule.contact)},
    ...rule.smoothing!==undefined&&{smoothing:smoothing(rule.smoothing)}}
}

// Clip the cap against the perpendicular bisectors to the neighbours.
// A radius of at most one cell means only two rings of neighbours
// can cut the cap. Use the same addresses in the halo on every page.
function cellOutline(){
  // Six corners plus at most one new vertex per bisector. Even a
  // small isolated chip that misses all bisectors gets its own turn.
  let a=new Float64Array(60),b=new Float64Array(60)
  return (x,z,k,stride,r,px,pz,yaw)=>{
    let u0=r*Math.cos(yaw),v0=r*Math.sin(yaw),n=12
    for(let i=0;i<n;i+=2){
      a[i]=u0;a[i+1]=v0
      const u=u0*.5+v0*.8660254037844386
      v0=v0*.5-u0*.8660254037844386
      u0=u
    }
    for(let j=-2;j<=2;j++)for(let i=-2;i<=2;i++){
      if(i===0&&j===0)continue
      const q=k+i+j*stride,dx=px[q]-x,dz=pz[q]-z
      const d=.5*(dx*dx+dz*dz)
      if(d>=2*r*r)continue
      let u=a[n-2],v=a[n-1],prev=u*dx+v*dz-d,m=0
      for(let t=0;t<n;t+=2){
        const s=a[t],w=a[t+1],next=s*dx+w*dz-d
        if(next*prev<0){
          const f=prev/(prev-next)
          b[m++]=u+f*(s-u)
          b[m++]=v+f*(w-v)
        }
        if(next<=0){b[m++]=s;b[m++]=w}
        u=s;v=w;prev=next
      }
      const tmp=a;a=b;b=tmp;n=m
    }
    return a.subarray(0,n)
  }
}

// Reserve the projected ellipses of the other three grades. Query a
// short distance past the border so grains can collect at the foot
// of a stone whose centre belongs to another worker page.
function rims(ground,settings){
  const grades=['boulders','cobbles','pebbles'].map(kind=>{
    const layer=depositLayer(ground,settings,kind)
    return {...layer,load:nearby(layer.size,layer.page,32).page}
  })
  return (x0,z0,step,side,stride,px,pz,print)=>{
    const gaps=new Float32Array(px.length).fill(.11)
    for(const {size,maxWidth,load} of grades){
      const reach=maxWidth*.54+.13
      for(let j=Math.floor((z0-reach)/size);j<=Math.floor((z0+side+reach)/size);j++)
        for(let i=Math.floor((x0-reach)/size);i<=Math.floor((x0+side+reach)/size);i++){
          const a=load(i,j)
          for(let k=0;k<a.length;k+=stoneStride){
            const x=a[k],z=a[k+2],w=.46*a[k+3],l=.46*a[k+5]
            const r=Math.max(w,l)+.11
            if(x<x0-r||x>x0+side+r||z<z0-r||z>z0+side+r)continue
            const angle=a[k+6]*2*Math.PI,c=Math.cos(angle),s=Math.sin(angle)
            print?.stone(x,z,c,s,w,l)
            const last=(u)=>Math.min(stride-3,2+Math.floor(u/step))
            const u0=Math.max(2,2+Math.floor((x-x0-r)/step)),u1=last(x-x0+r)
            const v0=Math.max(2,2+Math.floor((z-z0-r)/step)),v1=last(z-z0+r)
            for(let v=v0;v<=v1;v++)for(let u=u0;u<=u1;u++){
              const t=u+v*stride,dx=px[t]-x,dz=pz[t]-z
              const p=(dx*c-dz*s)/w,q=(dx*s+dz*c)/l
              const d=Math.sqrt(p*p+q*q)
              // Distance along the ray from the centre to its rim.
              const gap=d>0?Math.sqrt(dx*dx+dz*dz)*(1-1/d):-Math.min(w,l)
              if(gap<gaps[t])gaps[t]=gap
            }
          }
        }
    }
    return gaps
  }
}

export function riverGravel(ground,settings,{cells,density,diameter:[lo,hi],rim,smoothing,contact},side){
  const {seed}=ground.recipe,step=1/cells,n=side*cells,stride=n+4
  const px=new Float64Array(stride*stride),pz=new Float64Array(px.length)
  const cut=cellOutline()
  let reserve
  return (x0,z0,edge,height,free,habitat,shared=null)=>{
    const gx=x0*cells,gz=z0*cells
    for(let j=-2;j<n+2;j++)for(let i=-2;i<n+2;i++){
      const k=i+2+(j+2)*stride
      px[k]=(gx+i+.047+.906*hash(gx+i,gz+j,seed+591)/4294967296)*step
      pz[k]=(gz+j+.047+.906*hash(gx+i,gz+j,seed+592)/4294967296)*step
    }
    reserve??=rims(ground,settings)
    const print=contact?.strength?shared??gravelPrint(x0,z0,side,contact):null
    const gaps=reserve(x0,z0,step,side,stride,px,pz,print)
    const position=[],normal=[],index=[],color=[],burial=[]
    const kinds=['slab','block','shale']
    let count=0
    for(let j=0;j<n;j++)for(let i=0;i<n;i++){
      const k=i+2+(j+2)*stride,gap=gaps[k]
      if(gap<-.002)continue
      const x=px[k],z=pz[k]
      const draw=s=>hash(gx+i,gz+j,seed+593+s)/4294967296
      const {cover,bank,rock}=habitat(x,z)
      if(draw(0)>=density*cover)continue
      const band=shingleBand(x,z,bank,seed)
      const edgeWeight=rim*smooth((.089-gap)/.073)
      const run=.93*noise(x*3.7,z*4.3,seed+645)+.61*noise(x*9.8,z*7.42,seed+646)
      const rich=smooth(.19+1.25*band+.76*run+.86*edgeWeight)
      if(draw(1)>.047+.953*rich)continue
      const sort=smooth(.46+1.59*noise(x*3.58,z*4.23,seed+677)+.81*noise(x*9.2,z*6.81,seed+678))
      const radius=.5*(lo+(hi-lo)*draw(2)**(.27+1.45*sort+.54*(1-rich)))
      const r=Math.min(radius,Math.max(.0027,gap+.005))
      if(Math.abs(x)+r>edge||Math.abs(z)+r>edge||!free(x,z,r))continue
      const cap=cut(x,z,k,stride,r,px,pz,draw(75)*Math.PI/3)
      const tint=settings.tint[draw(3)<.73?rock:kinds[Math.floor(3*draw(4))]]
      const value=(.25+1.48*draw(5)**1.1+.48*draw(6)**3)*(.93+.15*rich)*(.72+.28*smooth(gap/.013))
      const warm=.43*(draw(7)-.57)
      const red=value*(1+warm)*.139*tint[0]
      const green=value*(1+.24*warm)*.139*tint[1]
      const blue=value*(1-.78*warm)*.145*tint[2]
      const y=height(x,z),dx=(height(x+r,z)-height(x-r,z))/(2*r)
      const dz=(height(x,z+r)-height(x,z-r))/(2*r)
      if(dx*dx+dz*dz>1.1)continue
      const start=burial.length,begin=index.length
      // Limit the height of a squeezed chip by its remaining area.
      // Keep the occasional thick piece among flatter ones.
      let area=0
      for(let t=0;t<cap.length;t+=2){
        const u=(t+2)%cap.length
        area+=cap[t+1]*cap[u]-cap[t]*cap[u+1]
      }
      const h=Math.sqrt(area/(2*Math.PI))*(.168+.637*draw(8)**1.25)*(.88+.17*rich)
      const tx=dx+.63*(draw(9)-.5),tz=dz+.63*(draw(10)-.5)
      const scale=.896+.104*draw(11),round=.03+.21*draw(77)
      const lean=Math.min(1.62,.5*r/(h+.001))
      // Vary the point of disappearance within the transition.
      const drop=h*(1.13+2.44*draw(76)**2)+.00132
      function point(u,v,level,nx,ny,nz,shade){
        const inv=1/Math.sqrt(nx*nx+ny*ny+nz*nz)
        position.push(Math.fround(x+u),level,Math.fround(z+v))
        normal.push(nx*inv,ny*inv,nz*inv)
        color.push(red*shade,green*shade,blue*shade)
        burial.push(drop)
      }
      // The very bottom sits in the actual triangle on that side,
      // even when the centre is on the other side of a diagonal.
      for(let t=0;t<cap.length;t+=2){
        // Roll off the sharp corners inside the clipped footprint.
        const prev=(t+cap.length-2)%cap.length,next=(t+2)%cap.length
        const a=cap[t]*(1-2*round)+round*(cap[prev]+cap[next])
        const b=cap[t+1]*(1-2*round)+round*(cap[prev+1]+cap[next+1])
        const d=Math.sqrt(a*a+b*b)
        const nx=a/d,nz=b/d
        const length=Math.min(d,r)*scale
        const u=length*nx,v=length*nz
        point(u,v,height(x+u,z+v)-.11*h,nx,.19,nz,.093)
        const shoulder=.42+.15*draw(12+t)+.184*draw(78)
        const dip=lean*((dx-tx)*nx+(dz-tz)*nz)
        const high=unit(.629+.21*draw(13+t)-.18*shoulder+dip)
        const slope=.19+.7*draw(78)
        point(u*shoulder,v*shoulder,y+(u*dx+v*dz)*shoulder+h*high,
          nx*slope-tx,1,nz*slope-tz,.37+.88*high)
      }
      const centre=burial.length
      point(0,0,y+h,-tx,1,-tz,1.13)
      function upward(a,b,c){
        const x=3*a,u=3*b,v=3*c
        return (position[u+2]-position[x+2])*(position[v]-position[x])>
          (position[v+2]-position[x+2])*(position[u]-position[x])
      }
      for(let t=0;t<cap.length;t+=2){
        const u=start+t,v=start+(t+2)%cap.length
        if(!upward(u,v,v+1)||!upward(u,v+1,u+1)||!upward(centre,u+1,v+1)){
          // A tiny face collapsed after rounding to world precision.
          position.length=normal.length=color.length=start*3
          burial.length=start;index.length=begin
          break
        }
        index.push(u,v,v+1,u,v+1,u+1,centre,u+1,v+1)
      }
      if(burial.length!==start){
        print?.chip(position,start*3,centre*3,h)
        count++
      }
    }
    const Index=burial.length>65535?Uint32Array:Uint16Array
    return count?[{asset:'gravel',grains:count,support:0,...print&&{print:print.data},refine:!!smoothing?.amount,x:x0,z:z0,side,index:new Index(index),position:new Float32Array(position),
      normal:new Float32Array(normal),color:new Float32Array(color),burial:new Float32Array(burial)}]:[]
  }
}
