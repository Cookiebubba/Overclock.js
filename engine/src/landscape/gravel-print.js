import {jointSkin} from './stone-joints.js'

const maxSpread=.078
const between=(x,a,b)=>Number.isFinite(x)&&x>=a&&x<=b

export function contactSettings(rule){
  const {samples=192,spread=.012,strength=.85}=rule??{}
  if(!rule||typeof rule!=='object'||Array.isArray(rule)||!Number.isInteger(samples)||
     !between(samples,64,256)||!between(spread,.002,.024)||!between(strength,0,1))
    throw RangeError('Invalid gravel contact')
  return {samples,spread,strength}
}

// Keep the part of a grain's footprint on the neighbouring page.
// The maximum radius is 4 cm. Allow for its penumbra and filtering.
export const contactBorder=({samples,spread})=>Math.ceil(samples*(.04+1.5*spread))+1

export function gravelPrint(x0,z0,side,rule){
  const {samples,spread}=rule
  const pad=contactBorder(rule),n=side*samples+2*pad
  const data=new Uint8Array(n*n)
  function stamp(x,z,c,s,w,l,reach,amount){
    const r=Math.max(w,l)+reach
    const left=Math.max(0,Math.floor((x-x0-r)*samples)+pad)
    const right=Math.min(n-1,Math.floor((x-x0+r)*samples)+pad)
    const top=Math.max(0,Math.floor((z-z0-r)*samples)+pad)
    const bottom=Math.min(n-1,Math.floor((z-z0+r)*samples)+pad)
    for(let j=top;j<=bottom;j++){
      const dz=(j-pad+.5)/samples-(z-z0)
      for(let i=left;i<=right;i++){
        const dx=(i-pad+.5)/samples-(x-x0)
        const a=(dx*c-dz*s)/w,b=(dx*s+dz*c)/l
        const d=Math.sqrt(a*a+b*b)
        if(d>1+reach/Math.min(w,l))continue
        const gap=d<=1?0:Math.sqrt(dx*dx+dz*dz)*(1-1/d)
        if(gap>=reach)continue
        const f=1-gap/reach,k=i+j*n
        data[k]=Math.max(data[k],Math.round(amount*f*f*(3-2*f)))
      }
    }
  }
  // The three coarser grades have known elliptical footprints.
  function stone(x,z,c,s,w,l){
    const reach=Math.min(.083,spread*1.65+.34*Math.min(w,l))
    stamp(x,z,c,s,.89*w,.89*l,reach,234)
  }
  // A scan line crosses the same half-metre terrain triangles used
  // for placement. Inside one triangle height and distance to a joint
  // plane are linear in x. Clip to the outer edge of the
  // penumbra first. Only the remaining span can darken the ground.
  const values=new Float64Array(n)
  function markRow(planes,dx,dy,dz,offset,last,rise,reach){
    let lo=0,hi=last
    values.fill(0,0,last+1)
    for(let k=0;k<planes.length;k+=4){
      const a=planes[k],b=planes[k+1],c=planes[k+2],q=planes[k+3]
      const value=a*dx+b*dy+c*dz-jointSkin
      const slope=a/samples+b*rise
      const first=value+lo*slope,end=value+hi*slope,limit=q*reach
      if(first<=0&&end<=0)continue
      if(first>=limit&&end>=limit)return
      if(first>=limit)lo=Math.floor((limit-value)/slope)+1
      if(end>=limit)hi=Math.ceil((limit-value)/slope)-1
      if(lo>hi)return
      for(let i=lo;i<=hi;i++)values[i]=Math.max(values[i],(value+slope*i)/q)
    }
    for(let i=lo;i<=hi;i++){
      const f=1-values[i]/reach,k=offset+i
      data[k]=Math.max(data[k],Math.round(234*f*f*(3-2*f)))
    }
  }
  function block(row,height){
    const {x,y,z,w,l,c,s,planes}=row
    const reach=Math.min(maxSpread,spread+.128*Math.min(w,l),.38*Math.min(w,l))
    if(!planes)return stamp(x,z,c,s,.41*w,.41*l,reach,234)
    const radius=Math.max(w,l)+reach
    if(x+radius<x0-pad/samples||x-radius>x0+side+pad/samples)return
    const top=Math.max(0,Math.ceil((z-z0-radius)*samples+pad-.5))
    const bottom=Math.min(n-1,Math.floor((z-z0+radius)*samples+pad-.5))
    const cell=.5*samples
    for(let j=top;j<=bottom;j++){
      const v=z0+(j-pad+.5)/samples,dz=v-z
      const extent=Math.sqrt(Math.max(0,radius*radius-dz*dz))
      const left=Math.max(0,Math.ceil((x-x0-extent)*samples+pad-.5))
      const right=Math.min(n-1,Math.floor((x-x0+extent)*samples+pad-.5))
      // Work in sample coordinates. Even with odd samples per metre
      // the grid and diagonal crossings are exact half-integers.
      const q=j-pad+.5,split=cell-(q-cell*Math.floor(q/cell))
      for(let i=left;i<=right;){
        const t=i-pad+.5,base=Math.floor(t/cell)*cell
        const edge=base+(t-base<split?split:cell)
        const last=Math.min(right,i+Math.ceil(edge-t)-1)
        const u=x0+t/samples,h=height(u,v),span=last-i
        const rise=span?(height(x0+(last-pad+.5)/samples,v)-h)/span:0
        markRow(planes,u-x,h-y,dz,i+j*n,span,rise,reach)
        i=last+1
      }
    }
  }
  // Fit the orientation and width to the actual clipped skirt.
  // The rim normal can be almost horizontal on a thin sliver.
  function chip(p,first,last,h){
    const n=(last-first)/6
    let x=0,z=0
    for(let i=first;i<last;i+=6){x+=p[i];z+=p[i+2]}
    x/=n;z/=n
    let a=0,b=0
    for(let i=first;i<last;i+=6){
      const u=p[i]-x,v=p[i+2]-z
      a+=u*u-v*v;b+=2*u*v
    }
    const theta=-.5*Math.atan2(b,a),c=Math.cos(theta),s=Math.sin(theta)
    let l=Infinity,r=-Infinity,t=Infinity,q=-Infinity
    for(let i=first;i<last;i+=6){
      const u=p[i]-x,v=p[i+2]-z
      const dx=u*c-v*s,dz=u*s+v*c
      l=Math.min(l,dx);r=Math.max(r,dx)
      t=Math.min(t,dz);q=Math.max(q,dz)
    }
    const dx=.5*(l+r),dz=.5*(t+q),w=(r-l)*.456,m=(q-t)*.456
    const reach=spread*(.34+.99*Math.min(1,h*108))
    stamp(x+c*dx+s*dz,z-s*dx+c*dz,c,s,w,m,reach,136+115*Math.min(1,h*133))
  }
  return {data,stone,chip,block,margin:pad/samples+maxSpread}
}
