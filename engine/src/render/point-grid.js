import {Vector4} from "../../node_modules/three/build/three.webgpu.js"

// Four exact 16-bit integers per float4, for up to 64 lights. Use the
// existing uniform table so the shader needs no extra texture or binding.
// The outer cells extend to infinity. Clamping a query to a box that
// contains every light centre can only shorten its distance to each centre.
export const NX=14,NY=6,NZ=14
const channels=['x','y','z','w']
const clamp=(v,n)=>Math.max(0,Math.min(n-1,Math.floor(v)))

export function pointGrid(count,{activeOnly=false}={}){
  if(!Number.isInteger(count)||count<1||count>64)throw RangeError('Invalid light grid size')
  const origin=new Vector4(),steps=new Vector4()
  const masks=Array.from({length:NX*NY*NZ},()=>new Vector4(0,0,0,0))
  const state=new Float64Array(count*4)
  let updates=0,entries=0,active=count
  function update(points){
    if(points.length!==count)throw RangeError('Point count changed')
    let changed=!updates
    let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity,z1=-Infinity
    let reach=0,finite=0,enabled=0
    for(let i=0;i<count;i++){
      const k=i*4,{position:{x,y,z},distance:r}=points[i]
      // A dormant slot must neither widen the cells nor light the next
      // frame with its old radius. Crossing zero invalidates its bit.
      if(activeOnly&&points[i].intensity===0){
        if(state[k+3]!==-Infinity)changed=true
        state[k+3]=-Infinity
        continue
      }
      enabled++
      if(!Number.isFinite(x+y+z)||!Number.isFinite(r))throw RangeError('Non-finite point')
      if(state[k]!==x||state[k+1]!==y||state[k+2]!==z||state[k+3]!==r)changed=true
      state[k]=x;state[k+1]=y;state[k+2]=z;state[k+3]=r
      if(r<=0)continue
      x0=Math.min(x0,x);x1=Math.max(x1,x)
      y0=Math.min(y0,y);y1=Math.max(y1,y)
      z0=Math.min(z0,z);z1=Math.max(z1,z)
      reach+=r;finite++
    }
    if(!changed)return
    active=enabled
    if(!finite)x0=x1=y0=y1=z0=z1=0
    const pad=finite?Math.max(.01,.5*reach/finite):1
    x0-=pad;y0-=pad;z0-=pad
    const dx=(x1+pad-x0)/NX,dy=(y1+pad-y0)/NY,dz=(z1+pad-z0)/NZ
    origin.set(x0,y0,z0,0)
    steps.set(1/dx,1/dy,1/dz,0)
    for(const row of masks)row.set(0,0,0,0)
    entries=0
    for(let i=0;i<count;i++){
      if(state[i*4+3]===-Infinity)continue
      const channel=channels[i>>4],bit=1<<(i&15)
      const {position:{x,y,z},distance}=points[i]
      if(distance<=0){
        for(const row of masks)row[channel]|=bit
        entries+=masks.length
        continue
      }
      // Expand only the candidate set for float roundoff. The shader
      // still tests the exact cutoff in view space.
      const r=distance+.001+.00001*Math.max(Math.abs(x),Math.abs(y),Math.abs(z),distance)
      const ax=clamp((x-r-x0)/dx,NX),bx=clamp((x+r-x0)/dx,NX)
      const ay=clamp((y-r-y0)/dy,NY),by=clamp((y+r-y0)/dy,NY)
      const az=clamp((z-r-z0)/dz,NZ),bz=clamp((z+r-z0)/dz,NZ)
      for(let k=az;k<=bz;k++){
        const d=Math.max(0,Math.abs(z-z0-(k+.5)*dz)-dz*.5)
        for(let j=ay;j<=by;j++){
          const e=Math.max(0,Math.abs(y-y0-(j+.5)*dy)-dy*.5)
          const left=r*r-d*d-e*e
          if(left<0)continue
          for(let h=ax;h<=bx;h++){
            const f=Math.max(0,Math.abs(x-x0-(h+.5)*dx)-dx*.5)
            if(f*f>left)continue
            masks[(k*NY+j)*NX+h][channel]|=bit
            entries++
          }
        }
      }
    }
    updates++
  }
  return {rows:[origin,steps,...masks],update,
    stats:()=>({updates,active,cells:masks.length,meanCandidates:entries/masks.length,bytes:(masks.length+2)*16})}
}
