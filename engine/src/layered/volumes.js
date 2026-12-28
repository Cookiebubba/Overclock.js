// Small blocks of noise and of grains for masks and for what is too fine for a
// picture (evaluate.js), each made once and shared.
import {Data3DTexture,DataUtils,HalfFloatType,LinearFilter,LinearMipmapLinearFilter,RepeatWrapping,RGBAFormat} from "../../node_modules/three/build/three.webgpu.js"

// Every such block repeats after some cells. Walls and floors would show it, so
// they cut it at an angle at which they never meet the same part of it twice:
// askew turns a place that way, straight turns back what is found there. As
// shader nodes the same (evaluate.js, pieces.js).
export const ASKEW=[[.6987,-.637,-.3256],[-.3248,-.6879,.649],[-.6375,-.3477,-.6875]]
export const askew=v=>ASKEW.map(r=>r[0]*v[0]+r[1]*v[1]+r[2]*v[2]),straight=v=>[0,1,2].map(j=>ASKEW[0][j]*v[0]+ASKEW[1][j]*v[1]+ASKEW[2][j]*v[2])
const chance=seed=>()=>((seed=(seed*1664525+1013904223)>>>0)/2**32)
// With every coarser level: from far away one place asks far from where the next
// does, and of two megabytes of noise hardly any two of them would find theirs
// close together. data: four numbers for each texel, in halves.
const block=(name,data,n)=>Object.assign(new Data3DTexture(data,n,n,n),{name,mipmaps:levelsOf(data,n),format:RGBAFormat,type:HalfFloatType,minFilter:LinearMipmapLinearFilter,magFilter:LinearFilter,wrapS:RepeatWrapping,wrapT:RepeatWrapping,wrapR:RepeatWrapping,unpackAlignment:1,needsUpdate:true})
function levelsOf(data,n){
  const out=[{data,width:n,height:n,depth:n}],h=DataUtils.toHalfFloat
  for(let from=Float32Array.from(data,DataUtils.fromHalfFloat),m=n/2;m>=1;m/=2){
    const to=new Float32Array(m**3*4),w=m*2
    for(let z=0;z<w;z++)for(let y=0;y<w;y++)for(let x=0,i=(z*w+y)*w*4;x<w;x++,i+=4){const o=(((z>>1)*m+(y>>1))*m+(x>>1))*4;for(let k=0;k<4;k++)to[o+k]+=from[i+k]/8}
    out.push({data:Uint16Array.from(to,h),width:m,height:m,depth:m});from=to
  }
  return out
}
// Three sends the finest level to the card and no other: the rest goes there from
// here, once for each renderer.
const sent=new WeakMap()
export function sendLevels(renderer,maps){
  if(!sent.has(renderer))sent.set(renderer,new WeakSet())
  const there=sent.get(renderer)
  for(const map of maps){
    if(there.has(map))continue
    renderer.initTexture(map);there.add(map)
    const {device}=renderer.backend,{texture}=renderer.backend.get(map)
    map.mipmaps.forEach(({data,width:n},mipLevel)=>{if(mipLevel)device.queue.writeTexture({texture,mipLevel},data,{bytesPerRow:n*8,rowsPerImage:n},[n,n,n])})
  }
}

// Soft noise that says which way it rises (yzw, for one step through the whole
// block). Even: every value from 0 to 1 is as likely, so "above .6" is 40
// percent of the ground.
let cloud=null
export function noiseVolume(n=64,cells=8){
  if(cloud)return cloud
  const r=chance(1234567),dirs=new Float32Array(cells**3*3)
  for(let i=0;i<cells**3;i++){const z=r()*2-1,a=r()*Math.PI*2,q=Math.sqrt(1-z*z);dirs.set([q*Math.cos(a),q*Math.sin(a),z],i*3)}
  const value=new Float32Array(n**3),slope=new Float32Array(n**3*3),f=t=>t*t*t*(t*(t*6-15)+10),df=t=>30*t*t*(t*(t-2)+1)
  // Along each axis: the cell, how far into it, and how much its far side counts.
  const cell=Int32Array.from({length:n},(_,i)=>Math.floor((i+.5)/n*cells)),into=Float64Array.from({length:n},(_,i)=>(i+.5)/n*cells-cell[i]),far=into.map(f),turn=into.map(df)
  for(let z=0,i=0;z<n;z++)for(let y=0;y<n;y++)for(let x=0;x<n;x++,i++){
    let v=0,gx=0,gy=0,gz=0
    for(let c=0;c<8;c++){
      const a=c&1,b=c>>1&1,e=c>>2,j=(((cell[z]+e)%cells*cells+(cell[y]+b)%cells)*cells+(cell[x]+a)%cells)*3,X=dirs[j],Y=dirs[j+1],Z=dirs[j+2]
      const u=a?far[x]:1-far[x],w=b?far[y]:1-far[y],q=e?far[z]:1-far[z],along=X*(into[x]-a)+Y*(into[y]-b)+Z*(into[z]-e),W=u*w*q
      v+=W*along
      gx+=W*X+along*(a?turn[x]:-turn[x])*w*q;gy+=W*Y+along*(b?turn[y]:-turn[y])*q*u;gz+=W*Z+along*(e?turn[z]:-turn[z])*u*w
    }
    value[i]=v;slope[i*3]=gx;slope[i*3+1]=gy;slope[i*3+2]=gz
  }
  // Even out how often each value comes, and bend the slopes along.
  const bins=512,lo=-.9,hi=.9,count=new Float64Array(bins+1)
  for(const v of value)count[1+Math.min(bins-1,Math.floor((v-lo)/(hi-lo)*bins))]++
  for(let i=1;i<=bins;i++)count[i]+=count[i-1]
  const half=new Uint16Array(n**3*4),h=DataUtils.toHalfFloat
  for(let i=0;i<value.length;i++){
    const q=(value[i]-lo)/(hi-lo)*bins,b=Math.min(bins-1,Math.floor(q)),up=(count[b+1]-count[b])/value.length
    half.set([h(count[b]/value.length+up*(q-b)),...[0,1,2].map(k=>h(slope[i*3+k]*up*bins/(hi-lo)*cells))],i*4)
  }
  return cloud={map:block('layered noise',half,n),cells}
}

// What rust, sand, snow and concrete are made of, as such a block: a surface
// cuts it somewhere, and through balls of all sizes. 'grains' are bumps side by
// side, each as light or dark as it happens to be (x, every value as likely) and
// darker where it meets the next. 'pits' are dents here and there, dark inside
// with a pale raised rim, and .5 is what lies between them. yzw: which way it
// rises, for one step through the whole block. steep: how steep it is on average,
// light and dark: how far above and below the middle, where 1 is all of the way.
const stamps={}
export function stampVolume(kind,n=64,cells=8){
  if(kind==='soft'){const v=noiseVolume();if(!v.steep)Object.assign(v,{steep:steepness(v.map),light:.25,dark:.25});return v}
  if(stamps[kind])return stamps[kind]
  const r=chance(kind==='pits'?7331:4242),pits=kind==='pits',N=cells**3,mid=new Float64Array(N*3),R=new Float64Array(N),number=new Float64Array(N),there=new Uint8Array(N)
  for(let i=0;i<N;i++){for(let a=0;a<3;a++)mid[i*3+a]=r()*.9+.05;R[i]=pits?.3+.28*r():.62+.4*r()**2;number[i]=r();there[i]=!pits||r()<.7?1:0}
  const tone=new Float32Array(n**3),slope=new Float32Array(n**3*3),ring=v=>((v%cells)+cells)%cells
  for(let z=0,i=0;z<n;z++)for(let y=0;y<n;y++)for(let x=0;x<n;x++,i++){
    const px=(x+.5)/n*cells,py=(y+.5)/n*cells,pz=(z+.5)/n*cells;let best=-1e9,its=-1,dx=0,dy=0,dz=0
    for(let c=Math.floor(pz)-1,ce=c+3;c<ce;c++)for(let b=Math.floor(py)-1,be=b+3;b<be;b++)for(let a=Math.floor(px)-1,ae=a+3;a<ae;a++){
      const k=(ring(c)*cells+ring(b))*cells+ring(a)
      if(!there[k])continue
      const qx=px-a-mid[k*3],qy=py-b-mid[k*3+1],qz=pz-c-mid[k*3+2],h=1-(qx*qx+qy*qy+qz*qz)/(R[k]*R[k])
      if(h>best){best=h;its=k;dx=qx;dy=qy;dz=qz}
    }
    if(its<0){tone[i]=.5;continue}
    const wide=R[its],far=Math.sqrt(1-best);let turn
    if(pits){
      // far: 0 in its middle, 1 at its edge. A ring round it stands up a little.
      const rim=Math.exp(-(((far-1.12)/.16)**2)),deep=Math.max(0,best)
      tone[i]=.5-.5*Math.min(1,deep*2.2)+.5*rim*(.4+.6*number[its])
      turn=((deep>0?2*far:0)-.56*rim*(far-1.12)/.0256)/wide/Math.max(1e-6,far*wide)
    }else{
      tone[i]=number[its]+.45*Math.min(1,Math.max(0,best)/.4)
      turn=-2/(wide*wide)*Math.min(1,1/Math.max(1e-6,far))
    }
    slope[i*3]=dx*turn;slope[i*3+1]=dy*turn;slope[i*3+2]=dz*turn
  }
  if(!pits)evenOut(tone)
  const half=new Uint16Array(n**3*4),h=DataUtils.toHalfFloat
  for(let i=0;i<tone.length;i++)half.set([h(tone[i]),...[0,1,2].map(a=>h(slope[i*3+a]*cells))],i*4)
  const map=block('layered '+kind,half,n)
  let light=0,dark=0;for(const v of tone){light+=Math.max(0,2*v-1);dark+=Math.max(0,1-2*v)}
  return stamps[kind]={map,cells,steep:steepness(map),light:light/tone.length,dark:dark/tone.length}
}
// The mean square of how steeply such a block rises along any plane through it.
function steepness(map){
  const d=map.image.data,f=DataUtils.fromHalfFloat;let s=0
  for(let i=0;i<d.length;i+=4)s+=f(d[i+1])**2+f(d[i+2])**2+f(d[i+3])**2
  return s/(d.length/4)*2/3
}
// Bends a list of values until every one from 0 to 1 is as likely.
function evenOut(values,bins=4096){
  let lo=Infinity,hi=-Infinity;for(const v of values){lo=Math.min(lo,v);hi=Math.max(hi,v)}
  const count=new Float64Array(bins+1),per=bins/(hi-lo)
  for(const v of values)count[1+Math.min(bins-1,Math.floor((v-lo)*per))]++
  for(let i=1;i<=bins;i++)count[i]+=count[i-1]
  for(let i=0;i<values.length;i++){const q=(values[i]-lo)*per,b=Math.min(bins-1,Math.floor(q));values[i]=(count[b]+(count[b+1]-count[b])*(q-b))/values.length}
}
