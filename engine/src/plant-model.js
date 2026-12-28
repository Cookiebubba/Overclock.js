import {BufferAttribute,BufferGeometry,Matrix4} from "../node_modules/three/build/three.webgpu.js"

// Decode normalized values before applying a part's transform. Writing
// metres back into signed 16-bit normalized storage would clamp a tree
// to the unit cube. Interleaved attributes can share the same buffer.
function unpack(attribute){
  const {count,itemSize}=attribute
  const array=new Float32Array(count*itemSize)
  for(let i=0,k=0;i<count;i++)for(let j=0;j<itemSize;j++)array[k++]=attribute.getComponent(i,j)
  return new BufferAttribute(array,itemSize)
}

function bake(source,matrix){
  const det=matrix.determinant()
  if(!Number.isFinite(det)||det===0)throw RangeError('Invalid plant transform')
  if(matrix.equals(identity)&&source.attributes.position.array instanceof Float32Array&&
      !source.attributes.position.isInterleavedBufferAttribute)return source
  const geometry=new BufferGeometry()
  geometry.name=source.name
  if(source.index)geometry.setIndex(source.index)
  geometry.setDrawRange(source.drawRange.start,source.drawRange.count)
  for(const [key,a] of Object.entries(source.attributes)){
    const transform=key==='position'||key==='normal'||key==='tangent'
    geometry.setAttribute(key,transform||a.isInterleavedBufferAttribute?unpack(a):a)
  }
  geometry.applyMatrix4(matrix)
  if(det<0){
    // Negative scale normally reverses the front face at draw time.
    // Once baked it no longer appears in the instance matrix.
    const n=geometry.index?.count??geometry.attributes.position.count
    const indices=Array.from({length:n},(_,i)=>geometry.index?.getX(i)??i)
    for(let i=0;i<n;i+=3)[indices[i+1],indices[i+2]]=[indices[i+2],indices[i+1]]
    geometry.setIndex(indices)
    const tangent=geometry.attributes.tangent
    if(tangent)for(let i=0;i<tangent.count;i++)tangent.setW(i,-tangent.getW(i))
  }
  return geometry
}

const identity=new Matrix4()

// One model can contain several meshes and arbitrarily nested nodes.
// The root's local transform belongs to the model. Its parent does not.
// Reuse ordinary identity geometry and all materials without editing them.
export function plantParts(root){
  const parts=[]
  function visit(node,parent){
    if(!node.visible)return
    const local=node.matrixAutoUpdate?new Matrix4().compose(node.position,node.quaternion,node.scale):node.matrix
    const matrix=new Matrix4().multiplyMatrices(parent,local)
    if(node.isMesh){
      if(node.isSkinnedMesh||node.isInstancedMesh||node.isBatchedMesh||node.morphTargetInfluences?.length||
         Array.isArray(node.material)||!node.geometry?.attributes.position)
        throw TypeError('Expected a static plant mesh with one material per part')
      parts.push({geometry:bake(node.geometry,matrix),material:node.material})
    }else if(node.isLine||node.isPoints||node.isSprite||node.isLOD){
      throw TypeError('Expected one triangle level per plant model')
    }
    for(const child of node.children)visit(child,matrix)
  }
  visit(root,identity)
  return parts
}

// Keep the authored wrap and any longitudinal split in a trunk. Use
// local metres for height so an atlas seam on a ring disappears, and
// remove the original texture's helical drift (wraps per metre).
export function stemMapping(geometry,{size,twist=0}){
  const {position,uv}=geometry.attributes
  if(!uv||!position||uv.count!==position.count||!(Number.isFinite(size)&&size>0)||!Number.isFinite(twist))
    throw RangeError('Invalid stem mapping')
  const mapped=new BufferGeometry()
  mapped.name=geometry.name
  if(geometry.index)mapped.setIndex(geometry.index)
  mapped.setDrawRange(geometry.drawRange.start,geometry.drawRange.count)
  // A tangent fitted to the old wrapping would point the grooves in
  // the wrong direction. Three can build the new frame at the sample.
  for(const [key,a] of Object.entries(geometry.attributes))if(key!=='uv'&&key!=='tangent')mapped.setAttribute(key,a)
  const st=new Float32Array(uv.count*2)
  for(let i=0;i<uv.count;i++){
    const y=position.getY(i)
    st[i*2]=uv.getX(i)-y*twist
    st[i*2+1]=y/size
  }
  mapped.setAttribute('uv',new BufferAttribute(st,2))
  return mapped
}
