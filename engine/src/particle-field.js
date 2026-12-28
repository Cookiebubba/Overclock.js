import { Data3DTexture, LinearFilter, RepeatWrapping } from "../node_modules/three/build/three.webgpu.js"

export const packet=128

// Compact dispatches into consecutive packets while keeping persistent state
// at the same address through cancellation and eviction of other events.
export function particlePlan(emitters,stride){
  const owners=new Array(emitters)
  const slots=new Map()
  return (events,table,limit)=>{
    for(const [object,id] of slots)if(!events.includes(object)){
      owners[id]=null
      slots.delete(object)
    }
    let pages=0
    for(const [index,object] of events.entries()){
      let slot=slots.get(object)
      if(slot===undefined){
        slot=owners.findIndex(x=>!x)
        if(slot<0)throw RangeError('Particle pool exhausted')
        owners[slot]=object
        slots.set(object,slot)
      }
      const n=Math.min(limit,object.userData.def.count)
      for(let j=0;j<n;j+=packet)table[pages++].set(index,slot*stride+j,j,Math.min(packet,n-j))
    }
    return pages
  }
}

// Periodic vector potential, octave-weighted central differences. The
// discrete divergence of a curl vanishes before 8-bit quantization.
export function curlTexture(){
  const n=32,cells=n**3
  const data=new Uint8Array(cells*4)
  const potential=new Float32Array(cells*3)
  const index=(x,y,z)=>((x&31)+n*((y&31)+n*(z&31)))
  let state=0xf56c24ad
  const random=()=>((state=Math.imul(state,1664525)+1013904223|0)>>>0)/2147483648-1
  const blend=x=>x*x*(3-2*x)
  for(const span of [8,4,2]){
    const field=Float32Array.from({length:3*cells},random)
    for(let z=0;z<n;z++)for(let y=0;y<n;y++)for(let x=0;x<n;x++){
      const k=index(x,y,z)*3
      const a=x%span,b=y%span,c=z%span
      const u=blend(a/span),v=blend(b/span),w=blend(c/span)
      for(let i=0;i<8;i++){
        const q=index(x-a+(i&1?span:0),y-b+(i&2?span:0),z-c+(i&4?span:0))*3
        const f=(i&1?u:1-u)*(i&2?v:1-v)*(i&4?w:1-w)*span**1.45
        for(let j=0;j<3;j++)potential[k+j]+=field[q+j]*f
      }
    }
  }
  const del=(a,b,i)=>potential[a*3+i]-potential[b*3+i]
  for(let z=0;z<n;z++)for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const k=index(x,y,z)*4
    const xp=index(x+1,y,z),xm=index(x-1,y,z)
    const yp=index(x,y+1,z),ym=index(x,y-1,z)
    const zp=index(x,y,z+1),zm=index(x,y,z-1)
    const pack=s=>Math.max(0,Math.min(255,Math.round(127.5+s*6)))
    data[k]=pack(del(yp,ym,2)-del(zp,zm,1))
    data[k+1]=pack(del(zp,zm,0)-del(xp,xm,2))
    data[k+2]=pack(del(xp,xm,1)-del(yp,ym,0))
    data[k+3]=255
  }
  const t=new Data3DTexture(data,n,n,n)
  t.minFilter=t.magFilter=LinearFilter
  t.wrapS=t.wrapT=t.wrapR=RepeatWrapping
  t.needsUpdate=true
  return t
}
