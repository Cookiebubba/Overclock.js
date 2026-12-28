import {finishIndexedSurface} from './indexed-surface.js'
import {BufferGeometry,Float32BufferAttribute,Ray,Vector3} from "../node_modules/three/build/three.webgpu.js"
import {fracture} from './plant-fracture.js'
import {hash} from './landscape/noise.js'

// Short tube parts with an open root and a closed end. UV splits and
// hard normals introduce coincident vertices. Weld only for finding
// the rings so that none of the source attributes need to change.
function stems(source){
  const attr=source.attributes.position,index=source.index
  const ids=new Map(),verts=[],neighbours=[],edges=new Map(),id=[]
  for(let i=0;i<attr.count;i++){
    const p=new Vector3().fromBufferAttribute(attr,i),key=p.toArray().join(',')
    if(!ids.has(key)){
      ids.set(key,verts.length)
      verts.push(p)
      neighbours.push(new Set())
    }
    id.push(ids.get(key))
  }
  const count=index?.count??id.length
  for(let j=0;j<count;j+=3)for(let k=0;k<3;k++){
    const a=id[index?index.getX(j+k):j+k],l=j+(k+1)%3
    const b=id[index?index.getX(l):l]
    const key=Math.min(a,b)+','+Math.max(a,b)
    edges.set(key,(edges.get(key)??0)+1)
    neighbours[a].add(b);neighbours[b].add(a)
  }
  const open=new Set()
  for(const [key,n] of edges)if(n===1)for(const v of key.split(','))open.add(+v)
  const visited=new Set(),out=[]
  for(const i of open){
    if(visited.has(i))continue
    let front=new Set([i])
    for(const j of front)for(const n of neighbours[j])if(open.has(n))front.add(n)
    const row=[]
    while(front.size){
      const centre=new Vector3()
      for(const j of front){centre.add(verts[j]);visited.add(j)}
      centre.divideScalar(front.size)
      const r=[...front].reduce((s,j)=>s+centre.distanceTo(verts[j]),0)/front.size
      if(front.size>=3)row.push({centre,r})
      const next=new Set()
      for(const j of front)for(const n of neighbours[j])if(!visited.has(n))next.add(n)
      front=next
    }
    if(row.length<2)throw Error('Expected a tube with at least two rings')
    out.push(row)
  }
  if(!out.length||visited.size!==verts.length)throw Error('Expected separate branches with an open root')
  return out
}

// Locate the collar on the real trunk. The root ring of the branch is
// usually buried inside the trunk, sometimes by more than its own width.
function collar(stem,a,b,axis,r,buried){
  const p=stem.attributes.position,indices=stem.index
  const read=(v,i)=>v.fromBufferAttribute(p,indices?indices.getX(i):i)
  const margin=buried?Math.max(8*r,.42):r
  const ray=new Ray(b.clone().addScaledVector(axis,margin),axis.clone().negate())
  const x=new Vector3(),y=new Vector3(),z=new Vector3(),hit=new Vector3()
  const length=b.distanceTo(a)
  let depth=length
  for(let i=0;i<(indices?.count??p.count);i+=3)
    if(ray.intersectTriangle(read(x,i),read(y,i+1),read(z,i+2),false,hit))
      depth=Math.min(depth,ray.origin.distanceTo(hit)-margin)
  return buried?depth:Math.max(r*.66,depth)
}

export function brokenLimbs(source,stem,{sides=14,seed=0,thickness=1,weathering=0,fractured}={}){
  if(!Number.isInteger(sides)||sides<6||sides>64)throw RangeError('Invalid broken limb sides')
  if(!Number.isFinite(thickness)||thickness<.2||thickness>2||!Number.isFinite(weathering)||weathering<0||weathering>1)
    throw RangeError('Invalid broken limb profile')
  if(!Number.isSafeInteger(seed))throw RangeError('Invalid broken limb seed')
  const positions=[],indices=[],uv=[],colours=[],seams=[],grain=[],knots=[]
  const result={positions,indices,uv,colours,seams,grain,knots}
  const limbs=stems(source)
  limbs.forEach((limb,i)=>{
    const a=limb[0],b=limb.at(-1)
    const random=(k,s)=>hash(i,k,seed+s)/4294967296
    const width=thickness*(1+weathering*(random(4,12)-.58)*.78)
    const r=a.r*width,tip=b.r*width
    const axis=b.centre.clone().sub(a.centre).normalize()
    if(!axis.lengthSq()||!(b.r>0&&r>0))throw Error('Invalid branch rings')
    // Keep the junction fixed as the exposed length wears down.
    // Some limbs remain long and thin, others break near the bark.
    const exposed=collar(stem,a.centre,b.centre,axis,r,fractured)
    if(fractured){
      const joint=b.centre.clone().addScaledVector(axis,-exposed)
      return fracture(result,{joint,axis,exposed,r,random,sides,weathering},fractured)
    }
    const loss=weathering*random(3,15)**1.5
    const length=Math.max(r*.66,exposed*(1-loss))
    const end=b.centre.clone().addScaledVector(axis,length-exposed)
    const u=new Vector3().crossVectors(axis,new Vector3(0,Math.abs(axis.y)<.96?1:0,Math.abs(axis.y)<.96?0:1)).normalize()
    const v=new Vector3().crossVectors(axis,u)
    const phase=random(0,11)*2*Math.PI
    const normal=Array.from({length:sides},(_,k)=>{
      const t=k/sides*2*Math.PI
      return u.clone().multiplyScalar(Math.cos(t)).addScaledVector(v,Math.sin(t))
    })
    const split=normal.map((_,k)=>tip*(Math.sin(k/sides*2*Math.PI+phase)*.53+
      .44*(random(k,13)-.5)+.91*random(k,14)**4))
    const curl=r*(random(0,10)-.5)*.63
    const level=positions.length/3
    // Swollen collar, weathered shaft, ragged bark rim and splintered
    // heartwood. Keep the radial cracks all the way to the broken end.
    const rings=[
      [-r*1.1,r*1.72,.43,0],[0,r*1.61,.69,0],[Math.min(r*.54,length*.26),r*1.14,.85,0],
      [length*.49,r*.71+tip*.29,.83,.08],[length*.81,tip*(1.17+.28*weathering),.76,.35],
      [length,tip,.81,1],[length+tip*.05,tip*.82,1.52,1],
      [length-tip*.04,tip*.49,1.29,.79],[length-tip*.13,tip*.15,.94,.33]]
    for(let j=0;j<rings.length;j++){
      const [z,width,light,ragged]=rings[j]
      seams.push([positions.length/3,sides])
      for(let m=0;m<=sides;m++){
        const k=m%sides,index=positions.length/3
        const size=width*(.9+random(k,2)*.18+random(k,3+j)*.07)
        const p=end.clone().addScaledVector(axis,z-length+split[k]*ragged)
          .addScaledVector(normal[k],size)
          .addScaledVector(u,curl*Math.sin(z/length*Math.PI))
        positions.push(...p.toArray())
        uv.push(m/sides+random(1,19),z/(r*6)+random(0,20)+j*.019)
        const shade=light*(.74+.39*random(k,23))*(1-.43*loss)
        colours.push(shade*1.05,shade*.89,shade*.73)
        if(m&&j){
          const start=index-sides-2
          indices.push(start,start+1,index,start,index,index-1)
        }
      }
    }
    const last=level+(rings.length-1)*(sides+1)
    const centre=positions.length/3
    positions.push(...end.clone().addScaledVector(axis,-tip*.24).toArray())
    colours.push(.32,.25,.18)
    uv.push(.5+random(1,19),length/(r*6)+random(0,20)+.21)
    for(let k=0;k<sides;k++)indices.push(last+k,last+k+1,centre)
  })
  const g=new BufferGeometry()
  g.setAttribute('position',new Float32BufferAttribute(positions,3))
  g.setAttribute('color',new Float32BufferAttribute(colours,3))
  g.setAttribute('uv',new Float32BufferAttribute(uv,2))
  if(fractured){
    g.setAttribute('grain',new Float32BufferAttribute(grain,2))
    g.userData.knots=knots
  }
  g.setIndex(indices)
  finishIndexedSurface(g)
  const n=g.attributes.normal,average=new Vector3(),other=new Vector3()
  for(const [i,sides] of seams){
    average.fromBufferAttribute(n,i).add(other.fromBufferAttribute(n,i+sides)).normalize()
    n.setXYZ(i,average.x,average.y,average.z)
    n.setXYZ(i+sides,average.x,average.y,average.z)
  }
  g.userData.limbs=limbs.length
  return g
}
