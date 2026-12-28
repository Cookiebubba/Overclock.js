import {BufferAttribute,BufferGeometry,Box3,InterleavedBuffer,InterleavedBufferAttribute,Matrix4,Sphere,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {liftedBoxes} from './lifted-boxes.js'

const targets=['farPosition','farRise','farNormal','farColor']
const channels={position:3,normal:3,uv:2,color:3,burial:1,rise:3,raisedNormal:3}
for(const name of targets)channels[name]=3

// Only describe the inputs to the vertex shader. Empty indices keep
// the compile example invisible even if the application draws early.
export function patchSample({uv=false,relief=false,lifted=false,morph=false,indexed=false}={}){
  const data={index:new Uint16Array()}
  if(indexed)return patchGeometry({...data,vertices:new Float32Array(12),farIndex:new Uint32Array(1),
    liftedBoxes:new Float64Array(6)},morph,true)
  const names=['position','normal','color',lifted?'rise':'burial']
  if(uv)data.uv=uv==='unorm16'?new Uint16Array(2):new Float32Array(2)
  if(relief)names.push('rise','raisedNormal')
  if(morph)names.push(...targets)
  for(const name of names)data[name]=new Float32Array(channels[name])
  return patchGeometry(data,morph)
}

// Keep the old page bounds, including the guard for float32
// multiplication and addition in the vertex shader.
function guard({min,max}){
  return Math.max(1,-min.x,-min.y,-min.z,max.x,max.y,max.z)*4e-7
}
function liftedBounds(data){
  const boxes=data.liftedBoxes??liftedBoxes(data)
  const box=new Box3(),v=new Vector3()
  for(let k=0;k<boxes.length;k+=3)box.expandByPoint(v.fromArray(boxes,k))
  return box.expandByScalar(guard(box))
}

// Boxes enclose vertices, not necessarily triangle interiors. They
// must all lie outside the SAME plane to reject a page. This also
// excludes triangles spanning several boxes at different fade weights.
function outside(boxes,{normal:{x,y,z},constant},margin){
  const a=x>0?3:0,b=y>0?4:1,c=z>0?5:2
  for(let k=0;k<boxes.length;k+=6){
    if(x*boxes[k+a]+y*boxes[k+b]+z*boxes[k+c]+constant>=-margin)return false
  }
  return true
}
const identity=new Matrix4()
export function liftedVisibility(boxes){
  return function(frustum){
    if(!frustum.intersectsObject(this))return false
    // Pages use absolute world coordinates. Keep the sphere test
    // alone for transformed parents and multi-camera frusta.
    if(!frustum.planes||!this.matrixWorld.equals(identity))return true
    const {boundingBox,boundingSphere}=this.geometry
    if(!frustum.intersectsBox(boundingBox))return false
    // Only spend time on the groups if a plane excludes the centre.
    // Each plane is normalized. Allow for the guard on all three axes.
    const margin=2*guard(boundingBox)
    for(const plane of frustum.planes)
      if(plane.distanceToPoint(boundingSphere.center)<0&&outside(boxes,plane,margin))return false
    return true
  }
}

// As Three's computeBoundingBox, without a vector for every vertex: pages
// arrive while the picture is running.
function boxOf(p){
  let x=Infinity,y=Infinity,z=Infinity,X=-Infinity,Y=-Infinity,Z=-Infinity
  for(let i=0;i<p.length;i+=3){
    const a=p[i],b=p[i+1],c=p[i+2]
    if(a<x)x=a
    if(a>X)X=a
    if(b<y)y=b
    if(b>Y)Y=b
    if(c<z)z=c
    if(c>Z)Z=c
  }
  return new Box3(new Vector3(x,y,z),new Vector3(X,Y,Z))
}

// The worker packs four vec3s without padding. Fetch the near end
// with ordinary vertex attributes. The same allocation also backs
// a read-only array of vec4s for the destination lookups.
function movingVertices(g,{vertices,farIndex,liftedBoxes}){
  if(!(vertices instanceof Float32Array)||!(farIndex instanceof Uint32Array)||
    vertices.length!==12*farIndex.length||!liftedBoxes)throw Error('Missing indexed patch morph target')
  const rows=new InterleavedBuffer(vertices,12)
  for(const [i,name] of ['position','rise','color','normal'].entries()){
    const view=new InterleavedBufferAttribute(rows,3,i*3)
    // Three chooses GPU usage from the first view uploaded in any pass.
    view.isStorageBufferAttribute=true
    g.setAttribute(name,view)
  }
  g.setAttribute('farIndex',new BufferAttribute(farIndex,1))
}

export function patchGeometry(data,morph=false,indexed=false){
  if(morph&&!indexed&&targets.some(k=>data[k]?.length!==data.position.length))throw Error('Missing patch morph target')
  const g=new BufferGeometry()
  g.setIndex(new BufferAttribute(data.index,1))
  if(indexed)movingVertices(g,data)
  else for(const [name,n] of Object.entries(channels))
    if(data[name])g.setAttribute(name,new BufferAttribute(data[name],n,name==='uv'&&data[name] instanceof Uint16Array))
  if(indexed||data.rise&&!data.burial)g.boundingBox=liftedBounds(data)
  else{
    g.boundingBox=boxOf(data.position)
    let depth=0,offset=0
    for(const d of data.burial??[])depth=Math.max(depth,d)
    if(data.rise)for(const v of data.rise)offset=Math.max(offset,Math.abs(v))
    g.boundingBox.min.y-=depth
    g.boundingBox.expandByScalar(offset)
  }
  g.boundingSphere=g.boundingBox.getBoundingSphere(new Sphere())
  return g
}
