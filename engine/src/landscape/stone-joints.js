import {Quaternion,Vector3} from "../../node_modules/three/build/three.module.js"
import {hash} from './noise.js'

export const stoneSeed=kind=>kind==='boulders'?703:kind==='cobbles'?159:419

// A bedding plane forms the two wide faces. The transverse
// fractures tend to come in pairs, with some skew between them.
// Trim the ends and corners without turning every face into a bevel.
function beddingJoints(draw,cut){
  const dx=(draw(0)-.5)*.19,dz=(draw(1)-.5)*.27
  cut(new Vector3(dx,1,dz),.45)
  cut(new Vector3(-dx+.18*(draw(2)-.5),-1,-dz+.17*(draw(3)-.5)),.45)
  const strike=(draw(4)-.5)*.73,skew=(draw(5)-.5)*.64
  for(let k=0;k<4;k++){
    const i=6+4*k,s=k<2?1:-1
    const tilt=.68*(draw(i)-.5)
    const q=(draw(i+1)-.5)*.43
    const side=k%2?new Vector3(s*(skew-strike)+q,tilt,s):new Vector3(s,tilt,s*strike+q)
    cut(side,.39+.11*draw(i+2))
    const a=(k+.23+.49*draw(i+3))*.5*Math.PI
    cut(new Vector3(Math.cos(a),.61*(draw(24+k)-.5),Math.sin(a)),.42+.28*draw(28+k))
  }
  for(let i=32;i<56;i+=4){
    const a=draw(i)*Math.PI*2
    const rise=(draw(i+1)<.5?1:-1)*(.43+.98*draw(i+2))
    cut(new Vector3(Math.cos(a),rise,Math.sin(a)),.52+.2*draw(i+3))
  }
}

export const fractureCount=({forms})=>Math.min(6,forms)

// All consumers of a placed block, from the planting worker to the
// drawable mesh, must reconstruct the same family of joint planes.
export function stoneJoints(recipe,index){
  const n=fractureCount(recipe)
  const seed=stoneSeed(recipe.kind)
  return index<n?joints(seed+index):joints(seed+6+index-n,true)
}

// A fresh fragment has not tumbled far. Intersect the joints before
// choosing any resolution, so that even a distant block has the same
// planes, edges and corners as a nearby one.
export function joints(seed,plate=false){
  if(!Number.isSafeInteger(seed))throw RangeError('Invalid fracture seed')
  const draw=i=>hash(seed,1403,i)/4294967296
  const planes=[]
  function cut(n,d){planes.push({n:n.normalize(),d,vertices:[]})}
  if(plate)beddingJoints(draw,cut)
  else{
    for(let i=0;i<6;i++){
      const n=new Vector3(draw(4*i)-.5,(draw(4*i+1)-.5)*.68,draw(4*i+2)-.5)
      n.setComponent(i%3,i<3?-1:1)
      cut(n,.34+.15*draw(4*i+3))
    }
    for(let i=24;i<84;i+=4){
      const n=new Vector3(draw(i)-.5,draw(i+1)-.5,draw(i+2)-.5)
      cut(n,.32+.3*draw(i+3))
    }
  }
  const points=[]
  for(let i=2;i<planes.length;i++)for(let j=1;j<i;j++)for(let k=0;k<j;k++){
    const a=planes[i],b=planes[j],c=planes[k]
    const bc=new Vector3().crossVectors(b.n,c.n),det=a.n.dot(bc)
    if(Math.abs(det)<1e-8)continue
    const p=bc.multiplyScalar(a.d).addScaledVector(new Vector3().crossVectors(c.n,a.n),b.d)
      .addScaledVector(new Vector3().crossVectors(a.n,b.n),c.d).divideScalar(det)
    if(planes.some(f=>p.dot(f.n)>f.d+1e-8))continue
    const index=points.push(p)-1
    for(const f of [a,b,c])f.vertices.push(index)
  }
  const faces=[]
  for(const {n,d,vertices} of planes){
    if(vertices.length<3)continue
    const centre=new Vector3()
    for(const i of vertices)centre.add(points[i])
    centre.divideScalar(vertices.length)
    const u=points[vertices[0]].clone().sub(centre).normalize(),v=n.clone().cross(u)
    const angle=i=>{
      const delta=points[i].clone().sub(centre)
      return Math.atan2(delta.dot(v),delta.dot(u))
    }
    vertices.sort((a,b)=>angle(a)-angle(b))
    faces.push({vertices,centre,plane:n.clone().divideScalar(d)})
  }
  const lo=new Vector3(Infinity,Infinity,Infinity),hi=lo.clone().negate()
  for(const p of points){lo.min(p);hi.max(p)}
  const span=hi.sub(lo)
  return {points,faces,span,draw,seed,plate}
}

// Express the original joint planes relative to a placed block's
// centre. Thickness, depth and width differ, so transform the plane
// normals by the reciprocal scale before applying yaw and tilt.
export function blockProfile({span,faces},data,k){
  const vertical=new Vector3(0,1,0),up=new Vector3().fromArray(data,k+7).normalize()
  const spin=new Quaternion().setFromUnitVectors(vertical,up)
    .multiply(new Quaternion().setFromAxisAngle(vertical,data[k+6]*2*Math.PI))
  const scale=new Vector3().fromArray(data,k+3)
  const out=new Float32Array(faces.length*4)
  for(let i=0;i<faces.length;i++){
    const n=faces[i].plane.clone().multiply(span).divide(scale).applyQuaternion(spin)
    n.toArray(out,i*4)
    out[i*4+3]=n.length()
  }
  return out
}

export const jointSkin=1.026

// Keep a little room for the rough surface beyond the joint. The
// fourth component turns a clearance in metres into plane units.
export function blockMargin(planes,x,y,z,r){
  let d=0
  for(let i=0;i<planes.length;i+=4){
    const h=x*planes[i]+y*planes[i+1]+z*planes[i+2]
    d=Math.max(d,h/(jointSkin+r*planes[i+3]))
  }
  return d*d
}

// Radius that fits outside a tilted block, measured perpendicular
// to its best separating plane. Underestimates space around corners.
export function blockClearance(planes,x,y,z){
  let gap=0
  for(let i=0;i<planes.length;i+=4){
    const h=x*planes[i]+y*planes[i+1]+z*planes[i+2]
    gap=Math.max(gap,(h-jointSkin)/planes[i+3])
  }
  return gap
}
