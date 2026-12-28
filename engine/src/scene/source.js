import {movingObject} from './motion.js'
import {staticFabric} from '../render/fabric.js'
import {staticLeaf} from '../render/leaf.js'
import {valuesOf} from '../mesh-numbers.js'
import {BufferGeometry,BufferAttribute,Matrix4} from "../../node_modules/three/build/three.webgpu.js"

// Snapshot static input BEFORE attaching any derived render objects. Never
// ask a proxy for vertices or infer clump positions from its template.
const sizes={position:3,normal:3,uv:2,uv1:2,color:3,tangent:4}
export function unsupportedSource(o,camera,moving){
  const g=o.geometry
  if(o.userData.clusterDag||o.userData.pulled||g?.indirect)return 'render proxy'
  if(!g?.attributes.position)return 'missing position'
  if(g.isInstancedBufferGeometry||Object.values(g.attributes).some(a=>a.isInstancedBufferAttribute||a.data?.isInstancedInterleavedBuffer))return 'custom instances'
  if(movingObject(o)||moving?.(o))return 'deformation or moving object'
  if(o.instanceColor)return 'instance colours'
  if(o.isInstancedMesh&&!o.count)return 'empty instances'
  for(let parent=o;parent;parent=parent.parent){
    if(!parent.visible)return 'hidden'
    if(parent.isLOD)return 'managed LOD'
  }
  if(o.layers.mask!==1||camera&&!camera.layers.test(o.layers))return 'layers'
  if(o.customDepthMaterial||o.customDistanceMaterial||o.onBeforeRender!==Object.getPrototypeOf(o).onBeforeRender)return 'custom draw'
  if(o.matrixWorld.determinant()<=0)return 'reflected or singular transform'
  for(const [name,a] of Object.entries(g.attributes)){
    if(!Object.hasOwn(sizes,name)||a.itemSize!==sizes[name]||a.count!==g.attributes.position.count||a.isGLBufferAttribute)return 'unsupported attributes'
  }
}

function drawRanges(o){
  const g=o.geometry,total=g.index?.count??g.attributes.position.count
  const {start,count}=g.drawRange
  const groups=Array.isArray(o.material)?g.groups:[{start:0,count:total}]
  const ranges=[]
  for(const group of groups){
    const material=Array.isArray(o.material)?o.material[group.materialIndex]:o.material
    const a=Math.max(start,group.start),b=Math.min(total,start+count,group.start+group.count)
    if(!material?.visible||b<=a)continue
    if(!Number.isInteger(a)||(b-a)%3)return null
    ranges.push({start:a,count:b-a,material})
  }
  return ranges
}

function materialReason(m){
  if(m.transparent||m.transmission>0||m.alphaHash)return 'blend or transmission'
  if(m.onBeforeCompile!==Object.getPrototypeOf(m).onBeforeCompile)return 'custom shader'
  if(m.positionNode||m.vertexNode||m.displacementMap||m.isNodeMaterial&&!staticLeaf(m)&&!staticFabric(m))return 'custom shader'
  if(!m.isMeshStandardMaterial&&!m.isMeshBasicMaterial&&!m.isMeshLambertMaterial&&!m.isMeshPhongMaterial)return 'unsupported material'
}

// Stable across page loads (no Three UUIDs). This is an input checksum
// for comparing runs, not an asset manifest or a texture content hash.
export function checksum(){
  let h=2166136261
  function byte(b){h=Math.imul(h^b,16777619)}
  return {
    add(value){
      const bytes=ArrayBuffer.isView(value)?new Uint8Array(value.buffer,value.byteOffset,value.byteLength):new TextEncoder().encode(JSON.stringify(value))
      for(let i=0;i<bytes.length;i++)byte(bytes[i])
      byte(255)
    },
    hex:()=>(h>>>0).toString(16).padStart(8,'0')
  }
}
function geometryCopy(g,digest){
  const copy=new BufferGeometry()
  for(const [name,a] of Object.entries(g.attributes)){
    const values=valuesOf(a)
    copy.setAttribute(name,new BufferAttribute(values,a.itemSize))
    digest.add(name)
    digest.add(values)
  }
  if(g.index){copy.setIndex(g.index.clone());digest.add(copy.index.array)}
  if(!copy.attributes.normal)copy.computeVertexNormals()
  return copy
}

// Optional detached field roots describe static light blockers for draws
// that change with the view. Explicit roots keep these shapes out of colour,
// depth, shadow and mirror rendering. They use the same field admission,
// budget, transform and palette as ordinary geometry.
export function sceneInput(root,{camera,moving,skipDag,skipField,fieldSources=[]}={}){
  root.updateWorldMatrix(true,true)
  const copies=new Map(),entries=[],dag=[],fields=[],digest=checksum(),ids=new Map()
  const stats={meshes:0,placements:0,dag:{},fields:{}}
  const reject=(map,reason)=>{map[reason]=(map[reason]??0)+1}
  const matrix=new Matrix4()
  function visit(o,lightOnly=false){
    // Camera-specific instances are only a projection of this layout.
    // The snapshot is identical before a draw and after any camera moves.
    if(o.isLOD&&o.userData.sourceLayout)digest.add(['layout',o.userData.sourceLayout,o.matrixWorld.elements])
    if(!o.isMesh||o.userData.viewInstance)return
    stats.meshes++
    const reason=unsupportedSource(o,camera,lightOnly?null:moving)
    if(reason==='custom instances'){
      const g=o.geometry
      digest.add(g.instanceCount??0)
      for(const a of Object.values(g.attributes))if(a.isInstancedBufferAttribute)digest.add(a.array)
    }
    const ranges=reason?null:drawRanges(o)
    const common=reason||(!ranges?.length?'empty or partial triangle':ranges.map(r=>materialReason(r.material)).find(Boolean))
    let d=common||(lightOnly?'lighting only':o.userData.noDag||skipDag?.(o)?'opt out':null)
    let f=common||(o.userData.noField||skipField?.(o)?'opt out':null)
    // A cluster draw shares one receiver flag. Keep excluded surfaces
    // as individual draws while still using them for field lighting.
    if(o.userData.receiveDecals===false){
      d??='decal exclusion'
      digest.add('no decals')
    }
    if(!d&&o.isInstancedMesh&&ranges.some(r=>r.material.normalMap||o.geometry.attributes.tangent))d='placed tangent frame'
    const n=o.isInstancedMesh?o.count:1
    digest.add([o.name,o.userData.sourceId,o.visible,o.layers.mask,o.castShadow,o.receiveShadow,n,common])
    if(!d||!f){
      const matrices=new Float32Array(n*16)
      for(let i=0;i<n;i++){
        if(o.isInstancedMesh){o.getMatrixAt(i,matrix);matrix.premultiply(o.matrixWorld)}
        else matrix.copy(o.matrixWorld)
        if(!(matrix.determinant()>0)){d=f='reflected or singular transform';break}
        matrix.toArray(matrices,i*16)
      }
      if(!d||!f){
        if(!copies.has(o.geometry))copies.set(o.geometry,geometryCopy(o.geometry,digest))
        const geometry=copies.get(o.geometry)
        if(!ids.has(geometry))ids.set(geometry,ids.size)
        digest.add(ids.get(geometry))
        digest.add(matrices)
        for(const {start,count,material:m} of ranges){
          if(!ids.has(m))ids.set(m,ids.size)
          if(staticFabric(m))digest.add([m.sheen,m.sheenColor,m.sheenRoughness,m.sheenNode?m.fabricRange:null,m.sheenColorMap?.name,m.sheenRoughnessMap?.name])
          if(staticLeaf(m))digest.add(m.leafIndirect?[m.leafFilter,true]:m.leafFilter)
          if(m.userData?.irradianceScreenWeight!=null)digest.add(m.userData.irradianceScreenWeight)
          if(m.userData?.irradianceFilter==='linear')digest.add('linear')
          if(m.normalMap||m.roughnessMap)digest.add([m.normalMap?.name,m.normalScale,m.roughnessMap?.name])
          digest.add([start,count,ids.get(m),m.type,m.name,m.color,m.emissive,m.emissiveIntensity,m.roughness,m.metalness,m.alphaTest,m.side,m.map?.name])
        }
        const entry={object:o,geometry,ranges,matrices,instanced:!!o.isInstancedMesh,cast:o.castShadow,receive:o.receiveShadow}
        entries.push(entry)
        if(!d)dag.push(entry)
        if(!f)fields.push(entry)
        stats.placements+=n
      }
    }
    if(d)reject(stats.dag,d)
    if(f)reject(stats.fields,f)
    // A detached shape's only purpose is to affect lighting. A general
    // exclusion count can hide losses among the ordinary scene meshes.
    if(lightOnly&&f)(stats.lightingOnlyRejected??=[]).push({
      name:o.userData.sourceId??o.name,reason:f,placements:n
    })
  }
  root.traverse(o=>visit(o))
  const seen=new Set()
  for(let p=root;p;p=p.parent)seen.add(p)
  for(const other of fieldSources){
    if(!other?.isObject3D||other.parent||seen.has(other))throw TypeError('Expected distinct detached lighting roots')
    seen.add(other)
    other.updateWorldMatrix(true,true)
    digest.add('lighting only')
    const before=fields.length
    other.traverse(o=>visit(o,true))
    stats.lightingOnly=(stats.lightingOnly??0)+fields.length-before
  }
  return {entries,dag,fields,stats:{...stats,hash:digest.hex(),dagEligible:dag.length,fieldEligible:fields.length}}
}

export function rangeIndices(geometry,{start,count}){
  const indices=new Uint32Array(count)
  for(let i=0;i<count;i++)indices[i]=geometry.index?geometry.index.getX(start+i):start+i
  return indices
}
