import {crowdVertex} from '../crowd.js'
import {footPlacement} from './feet.js'
import {bakeStep} from './steps.js'

// One skinned low point per paw/boot per baked row. These coordinates
// include import units, bind transforms and the model's floor correction.
// For active contacts keep the vertices supporting four tilted planes as
// well. A sloping patch can touch the uphill edge before the lowest point.
const slopes=[[0,0],[.19,.19],[.19,-.19],[-.19,.19],[-.19,-.19]]
function bakeEdges(samples,{rows}){
  // soleEnds supplies at most 21 different surface samples. One bit per
  // point lets both animation rows share a sample without another read.
  const mask=new Uint32Array(rows)
  for(let row=0;row<rows;row++){
    const a=3*row
    for(const [dx,dz] of slopes){
      let best=Infinity,index
      for(const [i,p] of samples.entries()){
        const score=p[a+1]+p[a]*dx+p[a+2]*dz
        if(score<best){best=score;index=i}
      }
      mask[row]|=1<<index
    }
  }
  return {samples,mask,byteLength:mask.byteLength+samples.length*rows*12}
}

export function bakeSupports(asset,baked,chains,plant=false,conform=true){
  asset.object.updateMatrixWorld(true)
  const parts=new Map()
  asset.object.traverse(m=>{if(m.isSkinnedMesh)parts.set(m,baked.parts[parts.size])})
  const legs=footPlacement(asset,asset.rig,chains).legs.filter(l=>l.samples.length)
  const tables=[],tracks=[],edges=[],p=[0,0,0]
  for(const leg of legs){
    const table=new Float32Array(baked.rows*3)
    const samples=plant?leg.samples.map(()=>new Float32Array(baked.rows*3)):null
    for(let row=0;row<baked.rows;row++){
      let low=Infinity
      for(const [i,{mesh,index}] of leg.samples.entries()){
        crowdVertex(baked,parts.get(mesh),index,row,p)
        samples?.[i].set(p,row*3)
        if(p[1]<low){low=p[1];table.set(p,row*3)}
      }
    }
    tables.push(table)
    if(samples){
      tracks.push(bakeStep(samples,table,baked,asset.height))
      if(conform)edges.push(bakeEdges(samples,baked))
    }
  }
  return {tables,tracks,legs,edges}
}

export function supportHeight(tables,range,member,matrix,ground,root,height,pose,slot){
  const {phase,x,z,scale}=member,e=matrix.elements
  const f=phase*range.frames,k=Math.min(Math.floor(f),range.frames-1),t=f-k
  const a=(range.start+k)*3,b=(range.start+(k+1)%range.frames)*3
  let lift=-Infinity,low=Infinity,lower=Infinity
  for(let j=0;j<tables.length;j++){
    const table=tables[j],at=pose?slot*pose.stride+j*4:0
    const dy=table[a+1]+t*(table[b+1]-table[a+1])
    let y=-Infinity
    if(pose){
      const d=pose.data,s=d[at+3],c=Math.sqrt(1-s*s)
      const {mask,samples}=pose.edges[j]
      let bits=mask[a/3]|mask[b/3]
      while(bits){
        const i=31-Math.clz32(bits),p=samples[i]
        bits^=1<<i
        const u=p[a]+t*(p[b]-p[a]),v=p[a+2]+t*(p[b+2]-p[a+2])
        const dx=c*u+s*v+d[at],dz=c*v-s*u+d[at+2]
        const floor=ground(x+e[0]*dx+e[8]*dz,z+e[2]*dx+e[10]*dz)
        y=Math.max(y,floor-scale*(p[a+1]+t*(p[b+1]-p[a+1])))
      }
      const step=d[at+1]
      d[at+1]=step+(y-root)/scale
      // Share the height difference across legs when both are loaded.
      // Ease back towards single support as the lower foot leaves.
      lower=Math.min(lower,y+scale*(step+Math.max(0,dy-height*.013)*4))
      y-=step*scale
    }else{
      const dx=table[a]+t*(table[b]-table[a]),dz=table[a+2]+t*(table[b+2]-table[a+2])
      y=ground(x+e[0]*dx+e[8]*dz,z+e[2]*dx+e[10]*dz)-dy*scale
    }
    lift=Math.max(lift,y)
    low=Math.min(low,dy)
  }
  // A running body must still leave the floor. As the last foot rises
  // lose contact smoothly and return control to the original animation.
  const weight=Math.max(0,1-Math.max(0,low-height*.005)/(height*.055))
  const limit=height*scale*.095
  const rise=weight*Math.max(-limit,Math.min(limit,(Math.min(lower,lift)+lift)*.5-root))
  // Ease each leg out as it lifts.
  if(pose)for(let j=0;j<tables.length;j++){
    const table=tables[j],at=slot*pose.stride+j*4+1
    const dy=table[a+1]+t*(table[b+1]-table[a+1])
    const w=Math.min(1,Math.max(0,2-dy/(height*.013)))
    pose.data[at]=w*Math.max(-height*.05,Math.min(height*.05,pose.data[at]-rise/scale))
  }
  return root+rise
}
