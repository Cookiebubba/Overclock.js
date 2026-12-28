import {Fn,modelWorldMatrix,referenceAttribute,smoothstep,varying} from "../../node_modules/three/build/three.tsl.js"
import {plantMatrix} from './plant-cutout.js'
import {perRender} from './per-render.js'
import {stipple} from './stipple.js'
import {coveragePhase} from './history.js'

const phase=perRender(0).onRenderUpdate(({camera})=>coveragePhase(camera))

// Both representations consult the same root and the visitor's position
// even when another camera is drawing a reflection or the sun map. The
// solid and distant masks must agree across colour and depth. The
// sun and views without temporal history keep the original pattern.
export function treeTransition(root,height,focus,{minimum,maximum,ratio,fade,temporalFade}){
  const distance=perRender(focus).sub(root).length()
  const start=height.mul(ratio).clamp(minimum,maximum)
  const fraction=varying(smoothstep(start,start.add(fade),distance))
  // The cluster handover can change this setting through a uniform.
  const offset=temporalFade?.isNode?temporalFade.select(phase,0):temporalFade?phase:0
  return {distance,start,distant:fraction.greaterThan(stipple(0,offset))}
}

// A streaming tree's height is its nominal height times the Y scale.
// Read the immutable instance matrix in the vertex shader just as the
// cutout test does. It leads to the draw, which can stand beside the eye.
// Reference renders may have extended the solid range.
export function treeMeshMask(height,focus,detail){
  return Fn(builder=>{
    const columns=builder.object.plantAxis
    const root=columns?referenceAttribute('plantBase','vec3'):plantMatrix[3].xyz
    const axis=columns?referenceAttribute('plantAxis','vec3'):plantMatrix[1].xyz
    return treeTransition(root.add(modelWorldMatrix[3].xyz),axis.length().mul(height),focus,detail).distant.not()
  })()
}
