import {PhysicalLightingModel} from "../../node_modules/three/build/three.webgpu.js"
import {
  float,mix,normalFlat,normalView,positionViewDirection,vec3,specularColor,specularColorBlended,specularF90
} from "../../node_modules/three/build/three.tsl.js"

// A bumpy normal can reflect the sky through the back of the
// triangle. Limit this lobe at the geometric horizon. See Filament,
// https://google.github.io/filament/main/filament.html#horizon-specular-occlusion
export class DielectricLighting extends PhysicalLightingModel{
  indirect(builder){
    super.indirect(builder)
    const r=positionViewDirection.negate().reflect(normalView)
    const open=r.dot(normalFlat).add(1).clamp()
    const weight=builder.material.dielectricNode
    builder.context.reflectedLight.indirectSpecular.mulAssign(mix(float(1),open.mul(open),weight))
  }
}

function setupSpecular(){
  specularColor.assign(vec3(this.reflectanceNode))
  specularColorBlended.assign(specularColor)
  specularF90.assign(1)
}
function setupLightingModel(){return new DielectricLighting()}

// Mix a dielectric layer over a nonmetallic standard material.
// Change F0 in direct light and reflections together.
export function dielectric(ior,weight){
  const f0=((ior-1)/(ior+1))**2
  return {reflectanceNode:mix(float(.04),float(f0),weight),dielectricNode:weight,setupSpecular,setupLightingModel}
}
