import {Color,DoubleSide,MeshPhysicalNodeMaterial,MeshStandardNodeMaterial,PhysicalLightingModel} from "../../node_modules/three/build/three.webgpu.js"
import {attribute,If,BRDF_Lambert,F_Schlick,mix,positionViewDirection,specularColor,specularF90,diffuseContribution,materialReference,normalView,normalWorld,positionWorld,screenCoordinate,mat4,vec2} from "../../node_modules/three/build/three.tsl.js"

// The incoming colour already includes the light's attenuation and shadow.
// On the unlit face scatter a share of the remaining light through the
// pigment. No emission, extra lamp list, texture or second geometry pass.
class LeafLighting extends PhysicalLightingModel {
  throughPigment({material}){
    const filter=material.leafFilterNode??materialReference('leafFilter','color')
    const albedo=diffuseContribution.clamp()
    return albedo.mul(albedo.oneMinus()).mul(filter).mul(1/Math.PI)
  }
  direct(input,builder){
    super.direct(input,builder)
    const {lightColor,lightDirection,reflectedLight}=input
    const cosine=normalView.dot(lightDirection)
    const through=this.throughPigment(builder)
    reflectedLight.directDiffuse.addAssign(lightColor.mul(through).mul(cosine.negate().clamp()))
    // Optional unit directions in view space. A.w sets strength,
    // B.w is the fraction of the surface represented by B.
    const {leafAxisA:a,leafAxisB:b,leafSpread:spread}=builder.material
    if(spread){
      // This share of what is seen here are leaves that face every way. Of
      // those the eye sees the half that is turned to it, and what a light
      // gives to such a half depends on the angle between the two alone.
      const between=positionViewDirection.dot(lightDirection)
      const front=between.add(1).mul(.25).sub(cosine.clamp()).mul(spread)
      const back=between.oneMinus().mul(.25).sub(cosine.negate().clamp()).mul(spread)
      reflectedLight.directDiffuse.addAssign(lightColor.mul(BRDF_Lambert({diffuseColor:diffuseContribution}).mul(front).add(through.mul(back))))
    }
    if(a&&b){
      // A single normal can be edge-on to the light even though one
      // part of a tuft is front lit and another backlit. Recover the
      // missing projected area, retaining the front/back difference.
      // The new sum is bounded by the larger of the two estimates.
      const area=mix(a.xyz.dot(lightDirection).abs(),b.xyz.dot(lightDirection).abs(),b.w)
      const extra=area.sub(cosine.abs()).max(0).mul(a.w).mul(.5)
      const dotVH=positionViewDirection.dot(lightDirection.add(positionViewDirection).normalize()).clamp()
      const fresnel=F_Schlick({f0:specularColor,f90:specularF90,dotVH})
      const front=BRDF_Lambert({diffuseColor:diffuseContribution}).mul(fresnel.oneMinus())
      reflectedLight.directDiffuse.addAssign(lightColor.mul(extra).mul(front.add(through)))
    }
  }
  indirect(builder){
    super.indirect(builder)
    const {irradianceVolume,reflectedLight}=builder.context
    const {leafIndirect:share}=builder.material
    if(!share||!irradianceVolume)return
    // The visible face's depth and occlusion cannot describe the
    // opposite side. Its own probe offset and cosine lobe already
    // account for occlusion. Add the result after front-face AO.
    const interpolate=builder.material.userData.irradianceFilter==='linear'
    const add=()=>{
      const back=irradianceVolume.irradiance(positionWorld,normalWorld.negate(),{useScreen:false,interpolate,beyond:builder.material.skyBeyond})
      reflectedLight.indirectDiffuse.addAssign(back.mul(this.throughPigment(builder)).mul(share.isNode?share:1))
    }
    // A node instead of true: that share of it, and where it is none no work.
    if(share.isNode)If(share.greaterThan(0),add)
    else add()
  }
}

class LeafMaterial extends MeshStandardNodeMaterial {
  static get type(){return 'LeafMaterial'}
  constructor(){
    super()
    this.leafFilter=new Color()
    // A node in place of that colour, for a material that lights many kinds.
    this.leafFilterNode=null
    this.leafIndirect=false
    this.leafAxisA=null
    this.leafAxisB=null
    this.leafSpread=null
    this.skyBeyond=null
  }
  setupLightingModel(){return new LeafLighting()}
}

// glTF often uses KHR_materials_ior and KHR_materials_specular on needles.
// Keep these parameters, including the very low specular intensity.
class PhysicalLeafMaterial extends MeshPhysicalNodeMaterial {
  static get type(){return 'PhysicalLeafMaterial'}
  constructor(){
    super()
    this.leafFilter=new Color()
    this.leafFilterNode=null
    this.leafIndirect=false
    this.leafAxisA=null
    this.leafAxisB=null
    this.leafSpread=null
    this.skyBeyond=null
  }
  setupLightingModel(){
    return new LeafLighting(this.useClearcoat,this.useSheen,this.useIridescence,this.useAnisotropy,
      false,false,this.useRetroreflection,this.useDiffuseRoughness)
  }
}

// Approximate partial transmission with coverage in the light's depth
// map. PCF averages the surviving samples. Opaque surfaces behind a
// petal can still block the light. Unlike a checkerboard, these ranks
// give 1-2 gaps in every 2x2 at 6/16 coverage and 1-3 shared gaps
// per 4x4 at every nonzero relative shift. No frame or instance ID.
function sheetMask(pass){
  const light=attribute('sheetLight','vec2'),phase=light.y.round()
  const p=screenCoordinate.xy.floor().add(vec2(phase,phase.div(4).floor())).mod(4)
  const rank=mat4(2,5,6,9, 7,13,1,14, 0,8,4,11, 10,12,15,3)
  const threshold=rank.element(p.y).element(p.x).add(.5).div(16)
  return threshold.greaterThanEqual(light.x.mul(pass))
}

// Accept an ordinary standard or physical material so its base colour, painted normals,
// cutout, mip levels and shadow contract survive. RGB settings are linear.
export function leafMaterial(source,{filter=[.65,.7,.48],indirect=false,lightPass=0}={}){
  if(!source?.isMeshStandardMaterial||source.transmission>0||source.isNodeMaterial||
    source.transparent||source.onBeforeCompile!==Object.getPrototypeOf(source).onBeforeCompile)
    throw TypeError('Expected an opaque or cutout standard or physical material')
  if(!Array.isArray(filter)||filter.length!==3||Array.from(filter).some(v=>!Number.isFinite(v)||v<0||v>1))
    throw RangeError('Expected three leaf filter components in 0..1')
  const m=(source.isMeshPhysicalMaterial?new PhysicalLeafMaterial():new LeafMaterial()).copy(source)
  m.side=DoubleSide
  if(typeof indirect!=='boolean')throw TypeError('Expected indirect leaf lighting to be true or false')
  if(!Number.isFinite(lightPass)||lightPass<0||lightPass>1)throw RangeError('Expected leaf lightPass in 0..1')
  if(lightPass){
    m.maskShadowNode=sheetMask(lightPass)
    m.userData.sheetLight=true
  }
  m.leafFilter.fromArray(filter)
  m.leafIndirect=indirect
  return m
}

export const isLeaf=m=>m.constructor===LeafMaterial||m.constructor===PhysicalLeafMaterial

// Only the built-in lighting change is certified for the source snapshot.
export const staticLeaf=m=>isLeaf(m)&&!m.leafFilterNode&&!m.colorNode&&!m.fragmentNode&&!m.outputNode&&
  !m.opacityNode&&!m.alphaTestNode&&!m.normalNode&&!m.leafAxisA&&!m.leafAxisB&&!m.leafSpread&&!m.skyBeyond&&!m.maskNode&&!m.castShadowNode&&!m.maskShadowNode&&
  m.setupLightingModel===m.constructor.prototype.setupLightingModel
