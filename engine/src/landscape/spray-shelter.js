import {Vector3} from "../../node_modules/three/build/three.webgpu.js"

// Estimate which sprays are buried once, after shaping each model. A
// cell spans about a third of a metre on a 20 m tree. Measure depth
// from both sides of the crown to include views from above and below.
// This is an approximation for middle distance, independent of the eye.
const cells=96,views=16
const golden=Math.PI*(3-Math.sqrt(5))

export function exposedSprays(position,corners,height,trim){
  if(!Number.isFinite(trim)||trim<0||trim>1||!Number.isFinite(height)||height<=0)
    throw RangeError('Invalid spray trimming fraction or height')
  const n=corners.length/4,limit=Math.min(n-1,Math.floor(n*trim))
  if(limit<=0)return corners

  const x=new Float64Array(n),y=new Float64Array(n),z=new Float64Array(n)
  const area=new Float64Array(n),weight=new Float64Array(n)
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),d=new Vector3()
  let total=0,radius=height*.75
  for(let i=0;i<n;i++){
    a.fromBufferAttribute(position,corners[i*4])
    b.fromBufferAttribute(position,corners[i*4+1])
    c.fromBufferAttribute(position,corners[i*4+2])
    d.fromBufferAttribute(position,corners[i*4+3])
    x[i]=(a.x+b.x+c.x+d.x)*.25
    y[i]=(a.y+b.y+c.y+d.y)*.25-height*.5
    z[i]=(a.z+b.z+c.z+d.z)*.25
    // Cross the two diagonals for twice the area of a planar quad.
    area[i]=a.sub(d).cross(b.sub(c)).length()
    total+=area[i]
    radius=Math.max(radius,Math.hypot(x[i],y[i],z[i]))
  }
  const scale=cells*.5/radius
  const front=new Float64Array(cells*cells),back=new Float64Array(cells*cells)
  const bin=new Uint16Array(n),depth=new Float64Array(n)
  const cell=q=>Math.min(cells-1,Math.max(0,Math.floor(q*scale+cells*.5)))
  // Spread the axes around the tree by the golden angle. Bias toward
  // side views where the gaps between tiers of branches are visible.
  for(let j=0;j<views;j++){
    const sin=Math.sin(j*golden),cos=Math.cos(j*golden)
    const up=((j+.5)/views)**2,flat=Math.sqrt(1-up*up)
    front.fill(Infinity)
    back.fill(-Infinity)
    for(let i=0;i<n;i++){
      const forward=x[i]*sin+z[i]*cos
      const k=bin[i]=cell(x[i]*cos-z[i]*sin)+cells*cell(y[i]*flat-forward*up)
      const t=depth[i]=forward*flat+y[i]*up
      if(t<front[k])front[k]=t
      if(t>back[k])back[k]=t
    }
    for(let i=0;i<n;i++){
      const k=bin[i],t=depth[i]
      const inset=scale*Math.min(t-front[k],back[k]-t)
      // Half a cell in from either surface counts half as much.
      weight[i]+=1/(1+4*inset*inset)
    }
  }

  // Never remove a spray which is often exposed, even a tiny one.
  // Among sheltered ones favour keeping large sheets. Keep source
  // order and both triangles together in the eventual index buffer.
  const hidden=[]
  for(let i=0;i<n;i++)if(weight[i]<views/2){
    weight[i]*=area[i]+total/(3*n)
    hidden.push(i)
  }
  if(!hidden.length)return corners
  hidden.sort((i,j)=>weight[i]-weight[j])
  const skip=new Uint8Array(n)
  for(let i=0;i<Math.min(limit,hidden.length);i++)skip[hidden[i]]=1
  const kept=[]
  for(let i=0;i<n;i++)if(!skip[i])
    kept.push(corners[4*i],corners[4*i+1],corners[4*i+2],corners[4*i+3])
  return kept
}
