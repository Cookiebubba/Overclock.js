import {BufferAttribute,BufferGeometry,Float32BufferAttribute} from "../../node_modules/three/build/three.webgpu.js"
import {finishIndexedSurface} from '../indexed-surface.js'
import {noise} from './noise.js'
import {joints,jointSkin} from './stone-joints.js'

// The largest plane projection is one on the hull. Taking the
// 64-norm in place of that maximum leaves broad faces flat and
// cuts back a corner according to all the faces meeting there.
// The strip inside an edge must follow the same curve. Insetting
// just the outer row can fold a narrow face back on itself.
function wornRadius(p,faces){
  let sum=0
  for(const {plane} of faces){
    const h=plane.dot(p)
    if(h<.79)continue
    const h2=h*h,h4=h2*h2,h8=h4*h4,h16=h8*h8,h32=h16*h16
    sum+=h32*h32
  }
  return sum**(-1/64)
}

// Fold the lower hemisphere of an octahedral normal map onto the
// four corners. Store it beside the bed coordinates so the smooth
// projection does not need another vertex input.
function stoneBed(uv,welded,original){
  const count=welded.length/3,length=uv.length/2
  const packed=new Float32Array(4*length)
  for(let i=0;i<length;i++){
    const j=3*(i<count?i:original[i-count])
    const x=welded[j],y=welded[j+1],z=welded[j+2]
    const k=1/(Math.abs(x)+Math.abs(y)+Math.abs(z))
    packed[4*i]=uv[2*i];packed[4*i+1]=uv[2*i+1]
    packed[4*i+2]=z>=0?x*k:(1-Math.abs(y)*k)*(x<0?-1:1)
    packed[4*i+3]=z>=0?y*k:(1-Math.abs(x)*k)*(y<0?-1:1)
  }
  return new BufferAttribute(packed,4)
}

// The two faces meeting at a joint may catch the sun at different
// angles. Give each face its own normal there, keeping every position
// and triangle in order so the shadow and the soil still fit exactly.
function separateRims(positions,uv,indices,ends,sharpness){
  const smooth=new BufferGeometry()
  smooth.setAttribute('position',new Float32BufferAttribute(positions,3))
  smooth.setIndex(indices)
  finishIndexedSurface(smooth)
  const welded=smooth.attributes.normal.array
  const count=positions.length/3
  const face=new Uint8Array(count),copy=new Uint32Array(count)
  const original=[]
  let k=0
  for(let j=0;j<ends.length;j++){
    for(;k<ends[j];k++){
      const i=indices[k]
      if(!sharpness[i])continue
      if(face[i]!==j+1){
        if(face[i]){
          copy[i]=positions.length/3
          original.push(i)
          positions.push(positions[3*i],positions[3*i+1],positions[3*i+2])
          uv.push(uv[2*i],uv[2*i+1])
        }else copy[i]=i
        face[i]=j+1
      }
      indices[k]=copy[i]
    }
  }
  return (mesh,project)=>{
    const n=mesh.attributes.normal.array
    if(project)mesh.setAttribute('stoneBed',stoneBed(uv,welded,original))
    for(let i=0;i<n.length/3;i++){
      if(i<count&&(!sharpness[i]||copy[i]===i))continue
      const source=i<count?i:original[i-count],t=sharpness[source]
      const j=3*source,k=3*i
      const x=n[k]*t+welded[j]*(1-t)
      const y=n[k+1]*t+welded[j+1]*(1-t)
      const z=n[k+2]*t+welded[j+2]*(1-t)
      const scale=1/Math.sqrt(x*x+y*y+z*z)
      n[k]=x*scale;n[k+1]=y*scale;n[k+2]=z*scale
    }
  }
}

export function fracturedStone(seed,crease=0,faceted=false){
  return fractureMesh(joints(seed),crease,faceted)
}

export function fractureMesh({points,faces,span,draw,plate,seed},crease=0,faceted=false){
  if(typeof faceted!=='boolean'||!Number.isFinite(crease)||crease<0||crease>1)
    throw RangeError('Invalid joint shading')
  const dip=plate?.12*(draw(93)-.5):draw(93)*.37-.185,line=draw(94)*.48-.24
  const width=(plate?.046:.026)+.059*draw(95),breakage=.016+.057*draw(96)
  function shell(segments,project=false){
    if(!Number.isInteger(segments)||segments<1||segments>48)throw RangeError('Invalid stone resolution')
    const positions=[],uv=[],indices=[],ends=[]
    // At a distance a joint can be just one triangle across.
    // Derive the face normal per pixel and keep the corners welded.
    const facet=faceted&&crease>0&&segments<=5
    const detail=facet?0:crease*Math.max(0,Math.min(1,(segments-2)/5))
    const sharpness=detail?[]:null
    function vertex(p){
      const x=p.x/span.x,y=p.y/span.y,z=p.z/span.z
      const grain=noise(6.7*x+8.9*y,9.7*z-2.4*y,seed+1)
      const stroke=noise(2*x-1.6*y,3.9*z+2.7*y,seed+2)
      const bed=y+z*dip+.02*stroke
      const split=Math.max(0,1-Math.abs(bed-line)/width)**2
      const seam=Math.max(0,1-Math.abs(bed-line+.27)/(width*.67))**2
      const crack=split+.56*seam
      const chip=noise(5.3*x-1.8*z,11.4*bed,seed+3)
      const bare=wornRadius(p,faces)
      // A broad bed is flatter across the grain and loses more of
      // its edge along a seam. Keep it within the clearance skin.
      const r=plate?bare*Math.min(jointSkin,1+.027*stroke+.018*grain-.062*Math.max(0,Math.abs(chip)-.25)-breakage*crack):
        bare*(.991+.072*stroke+.036*grain-.081*Math.max(0,Math.abs(chip)-.15)-breakage*crack)
      positions.push(x*r,y*r,z*r)
      uv.push(bed,1-.49*crack)
      if(facet)uv.push(crease)
      if(sharpness){
        // Chipping and loss along a seam soften the break on both sides.
        const pits=noise(21.3*x-7.4*z,22.6*z+18.7*y,seed+4)
        const edge=.82+.94*grain-.92*Math.abs(chip)-.42*crack+1.37*pits
        sharpness.push(detail*Math.min(1,Math.max(0,edge)))
      }
    }
    // Split the longest side first. An edge longer than the sampling
    // distance splits in both adjacent triangles, even across a joint.
    // Both triangles address the very same point from opposite sides.
    const grid=points.slice(),midpoints=new Map(),limit=(1.04/segments)**2
    function midpoint(a,b){
      const hi=Math.max(a,b),key=hi*(hi+1)/2+Math.min(a,b)
      const j=midpoints.get(key)
      if(j!==undefined)return j
      const p=grid[a].clone().lerp(grid[b],.5)
      const i=grid.push(p)-1
      midpoints.set(key,i)
      return i
    }
    function divide(a,b,c){
      const x=grid[a],y=grid[b],z=grid[c]
      const ab=x.distanceToSquared(y),bc=y.distanceToSquared(z),ca=z.distanceToSquared(x)
      const longest=Math.max(ab,bc,ca)
      if(longest<=limit){indices.push(a,b,c);return}
      if(longest===bc){const i=a;a=b;b=c;c=i}
      else if(longest===ca){const i=a;a=c;c=b;b=i}
      const m=midpoint(a,b)
      divide(c,a,m);divide(b,c,m)
    }
    for(const {vertices:v,centre} of faces){
      if(segments<=2){
        for(let j=2;j<v.length;j++)indices.push(v[0],v[j-1],v[j])
      }else{
        const pole=grid.push(centre)-1
        for(let i=0;i<v.length;i++)divide(v[i],v[(i+1)%v.length],pole)
      }
      ends.push(indices.length)
    }
    for(const p of grid)vertex(p)
    const finish=sharpness?separateRims(positions,uv,indices,ends,sharpness):null
    const mesh=new BufferGeometry()
    mesh.setAttribute('position',new Float32BufferAttribute(positions,3))
    if(facet)mesh.setAttribute('stoneFace',new Float32BufferAttribute(uv,3))
    else if(!finish||!project)mesh.setAttribute('uv',new Float32BufferAttribute(uv,2))
    mesh.setIndex(indices)
    finishIndexedSurface(mesh,{bounds:true})
    if(finish)finish(mesh,project)
    mesh.computeBoundingSphere()
    return mesh
  }
  return {shell}
}
