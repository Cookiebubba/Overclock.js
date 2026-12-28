import {MeshPhysicalNodeMaterial,Vector4} from "../../node_modules/three/build/three.webgpu.js"
import {materialSheen,materialMetalness,materialRoughness,materialReference,smoothstep} from "../../node_modules/three/build/three.tsl.js"

// A dedicated fabric can use its own sheen map. A shared atlas can also
// restrict sheen to the rough, non-metallic part of its existing maps.
// Read the material slots so a streamed mip replacement stays in sync.
const range=materialReference('fabricRange','vec4')
const maskedSheen=materialSheen.mul(smoothstep(range.x,range.y,materialRoughness))
  .mul(smoothstep(range.z,range.w,materialMetalness).oneMinus())

class FabricMaterial extends MeshPhysicalNodeMaterial {
  static get type(){return 'FabricMaterial'}
  constructor(){
    super()
    this.fabricRange=new Vector4(0,1,0,1)
  }
}

function unit(x){return Number.isFinite(x)&&x>=0&&x<=1}
function ramp(v){return Array.isArray(v)&&v.length===2&&unit(v[0])&&unit(v[1])&&v[0]<v[1]}

// Linear RGB. The existing physical BRDF handles incoming lights,
// occlusion and energy compensation. No emissive term or second pass.
export function fabricMaterial(source,{color=[.24,.24,.24],roughness=.56,mask=null}={}){
  if(!source?.isMeshStandardMaterial||source.isNodeMaterial||source.transmission>0||source.transparent||
      source.onBeforeCompile!==Object.getPrototypeOf(source).onBeforeCompile)
    throw TypeError('Expected an opaque or cutout standard or physical material')
  if(!Array.isArray(color)||color.length!==3||!Array.from(color).every(unit)||
      !unit(roughness)||roughness===0)
    throw RangeError('Expected linear sheen RGB in 0..1 and roughness in (0,1]')
  if(mask!==null&&!(ramp(mask?.roughness)&&ramp(mask?.metalness)))
    throw RangeError('Expected increasing roughness and metalness pairs in 0..1')
  const m=new FabricMaterial().copy(source)
  m.sheen=1
  m.sheenColor.fromArray(color)
  m.sheenRoughness=roughness
  if(mask){
    m.fabricRange.set(...mask.roughness,...mask.metalness)
    m.sheenNode=maskedSheen
  }
  return m
}

export const staticFabric=m=>m.constructor===FabricMaterial&&(!m.sheenNode||m.sheenNode===maskedSheen)&&
  !m.colorNode&&!m.fragmentNode&&!m.outputNode&&!m.opacityNode&&!m.alphaTestNode&&!m.normalNode&&!m.maskNode&&
  !m.castShadowNode&&!m.maskShadowNode&&m.setupLightingModel===FabricMaterial.prototype.setupLightingModel
