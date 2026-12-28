import {MeshStandardMaterial,MeshStandardNodeMaterial,MeshPhysicalNodeMaterial,DoubleSide} from "../../node_modules/three/build/three.webgpu.js"
import {float,vec3,normalView} from "../../node_modules/three/build/three.tsl.js"
import {fabricMaterial} from '../render/fabric.js'
import {dielectric} from '../render/dielectric.js'
import {subsurface} from '../render/subsurface.js'

// Older interchange formats often carry Phong materials. Share the maps
// (including their UV transforms) but never modify the caller's material.
function standard(source){
  if(source.isMeshStandardMaterial)return source
  const m=new MeshStandardMaterial()
  for(const key of ['name','color','map','normalMap','normalScale','bumpMap','bumpScale','emissive','emissiveMap',
    'emissiveIntensity','aoMap','aoMapIntensity','alphaMap','alphaTest','transparent','opacity','side','vertexColors','depthWrite','flatShading']){
    if(source[key]==null)continue
    if(source[key].isColor||source[key].isVector2)m[key].copy(source[key])
    else m[key]=source[key]
  }
  if(source.shininess!=null)m.roughness=Math.min(1,Math.sqrt(2/(source.shininess+2))**.5)
  return m
}

function guess(name){
  if(/hair|eyelash|beard|fur\b/i.test(name))return 'hair'
  if(/skin|flesh/i.test(name))return 'skin'
  if(/fabric|cloth|linen|cotton|shirt|trouser|denim|wool/i.test(name))return 'cloth'
  return 'surface'
}

export function characterMaterial(source,recipe,directional=true){
  if(source.isNodeMaterial&&recipe==null)return source
  const base=standard(source)
  if(typeof recipe==='string')recipe={kind:recipe}
  const {kind=guess(source.name),color,roughness}=recipe??{}
  let m
  if(kind==='cloth'&&!base.transparent&&!base.transmission&&!base.isNodeMaterial){
    m=fabricMaterial(base,recipe?.sheen)
  }else if(kind==='skin'){
    m=new MeshStandardNodeMaterial().copy(base)
    m.metalness=0
    Object.assign(m,dielectric(1.4,float(1)),
      subsurface(vec3(...(recipe?.length??[.004,.0018,.001])),float(recipe?.scatter??.46),normalView,float(.008)))
  }else if(kind==='hair'){
    // Alpha-tested cards cast their own silhouette. Strand direction is
    // the tangent of the authored UV, optionally rotated or mapped.
    m=new MeshPhysicalNodeMaterial().copy(base)
    m.side=DoubleSide
    if(m.transparent||m.alphaMap||recipe?.cutoff!=null){
      m.transparent=false
      m.depthWrite=true
      m.alphaTest=recipe?.cutoff??(m.alphaTest||.45)
    }
    // A derivative tangent frame built from missing UVs is singular.
    // Non-finite highlights then spread to the whole image via bloom.
    m.anisotropy=directional?(recipe?.anisotropy??.6):0
    m.anisotropyRotation=recipe?.rotation??Math.PI/2
    if(!directional){
      m.sheen=.35
      m.sheenColor.copy(m.color)
      m.sheenRoughness=.52
    }
  }else{
    if(!['surface','cloth'].includes(kind))throw Error('Unknown character surface '+kind)
    m=base.isNodeMaterial?base.clone():new (base.isMeshPhysicalMaterial?MeshPhysicalNodeMaterial:MeshStandardNodeMaterial)().copy(base)
  }
  if(color!=null)m.color.set(color)
  if(roughness!=null)m.roughness=roughness
  return m
}
