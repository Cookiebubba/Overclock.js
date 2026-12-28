import * as T from "../node_modules/three/build/three.webgpu.js"
import {crownField} from '../src/crown-field.js'
import {plantParts} from '../src/plant-model.js'
import {scalePieces} from '../src/plant-pieces.js'
import {leafMaterial} from '../src/render/leaf.js'
import {packMap} from '../src/render/cutout.js'

// The parts (geometry + material) of every variant (top-level mesh node)
// of a cooked glTF.
export function variantsOf(gltf){
  const out=[]
  for(const node of gltf.scene.children){
    const parts=plantParts(node)
    if(parts.length)out.push(parts)
  }
  return out
}

export function fixMaterials(root){
  root.traverse(o=>{
    if(!o.isMesh)return
    const m=o.material
    if(m.transparent&&m.alphaMode!=='BLEND')m.transparent=false
    if((m.map&&m.alphaTest>0)||/twig|needle|leaf|fern|grass|branch/i.test(m.name))m.side=T.DoubleSide
  })
}

// Load variant groups whose levels share material names and textures.
// Give each material a distinct name. The loader transfers ownership of
// the model and optional opacity mask. The returned parts share materials.
export async function floraKind(info,load,{limit=Infinity,mask:readMask,leaves=false,indirect=false,filter=[.68,.8,.47]}={}){
  const {id,foliage:name}=info
  const lods=await Promise.all(info.lods.slice(0,limit).map(l=>load(l.file)))
  if(!lods.length)throw Error('Expected plant detail levels for '+id)
  // Every level names the same materials and images. Share their uploads.
  const byName=new Map()
  for(const g of lods){
    fixMaterials(g.scene)
    g.scene.traverse(o=>{
      if(o.isMesh&&o.material.name&&!byName.has(o.material.name))byName.set(o.material.name,o.material)
    })
  }
  if(name&&(readMask||leaves)){
    const m=byName.get(name)
    if(!m?.map)throw Error('Missing colour sheet for '+id)
    const mask=await readMask?.(id)
    if(mask){
      try{m.map=await packMap(m.map,mask)}finally{mask.dispose()}
      m.alphaTest=.5
    }
    m.transparent=false
    m.side=T.DoubleSide
    if(leaves)byName.set(name,leafMaterial(m,{indirect,filter}))
  }
  for(const g of lods)g.scene.traverse(o=>{
    if(!o.isMesh)return
    const m=byName.get(o.material.name)
    if(m&&m!==o.material){o.material.dispose();o.material=m}
  })
  return {info,lods:lods.map(variantsOf)}
}

// Optionally rescale disconnected leaf pieces to balance crown coverage.
export function treeLevels(lods,foliage,scales){
  if(!scales)return lods
  return lods.map((variants,i)=>!scales[i]||scales[i]===1?variants:variants.map(parts=>parts.map(part=>{
    if(part.material.name!==foliage)return part
    const geometry=part.geometry.clone()
    const p=geometry.attributes.position
    if(p.isInterleavedBufferAttribute||p.itemSize!==3)throw Error('Expected a packed needle mesh for '+foliage)
    geometry.setAttribute('position',new T.BufferAttribute(scalePieces(p.array,geometry.index?.array,scales[i]),3))
    geometry.computeBoundingBox()
    geometry.computeBoundingSphere()
    return {...part,geometry}
  })))
}

// Upper-bound control for the same tree without any gaps.
function envelope(twig){
  if(!twig.boundingBox)twig.computeBoundingBox()
  const box=twig.boundingBox,centre=box.getCenter(new T.Vector3()),size=box.getSize(new T.Vector3()).multiplyScalar(.5)
  return new T.SphereGeometry(1,12,8).scale(size.x,size.y,size.z).translate(centre.x,centre.y,centre.z)
}

// Static shapes for the shared lighting snapshot. Modelled trunks at
// the second level and the coverage of the finest crown remain the same
// across visible detail changes.
export function treeLighting({canopy='clusters',leafArea=1,barkColor=0x534136,leafColor=0x3d5020}={}){
  if(!['off','solid','clusters'].includes(canopy))throw Error('Unknown canopy '+canopy)
  const bark=new T.MeshStandardMaterial({color:barkColor})
  const needles=new T.MeshStandardMaterial({color:leafColor})
  const crowns={}
  function field(key,levels){
    const parts=(levels[1]??levels[0]).filter(p=>p.stem||p.material.name.includes('_trunk_'))
      .map(({geometry:source})=>{
        // This detached blocker uses only triangles and a plain bark
        // colour. Vertex wind channels belong to the visible mesh.
        const geometry=new T.BufferGeometry()
        geometry.setAttribute('position',source.attributes.position)
        geometry.setIndex(source.index)
        geometry.setDrawRange(source.drawRange.start,source.drawRange.count)
        return {geometry,material:bark}
      })
    if(parts.length&&canopy!=='off'){
      const foliage=levels[0].find(p=>p.crown||p.material.name.endsWith('_twig'))
      if(!foliage)throw Error('Missing crown for '+key)
      const {geometry:twig,crown}=foliage
      const geometry=canopy==='solid'?envelope(twig):crownField(twig,{leafArea:leafArea*(crown?.coverage??1),margin:crown?.margin})
      crowns[key]=geometry?.userData.crown??null
      if(geometry)parts.push({geometry,material:needles})
    }
    return parts
  }
  return {crowns,field,bark}
}
