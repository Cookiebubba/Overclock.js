import {NodeMaterial} from "../../node_modules/three/build/three.webgpu.js"
import {Fn,highpModelViewMatrix,instanceColor,normalLocal,positionLocal,positionPrevious,referenceAttribute,subBuild,transformNormal} from "../../node_modules/three/build/three.tsl.js"

// Share the instance columns with distance-dependent positions.
export const placementMatrix=referenceAttribute('instanceMatrix','mat4')

// Both poses come from this frame's placement. Keep the declaration
// on the position node itself so custom deformations stay opt-in.
const ownHistory=new WeakSet()
export function placementHistory(node){
  ownHistory.add(node)
  return node
}
export const placesItself=node=>ownHistory.has(node)

// Three r187 normally saves a previous matrix per mesh, copies all
// slots after rendering and binds it again on the next frame. In a
// repacked list the position node replaces that entire calculation.
// Bind just the current matrix and tint using Three's own transform.
function placedPosition(builder){
  const {object,geometry}=builder
  if(!object.userData.viewInstance||!object.isInstancedMesh||!ownHistory.has(this.positionNode)||
     this.displacementMap||object.isBatchedMesh||object.isSkinnedMesh||Object.keys(geometry.morphAttributes).length)
    return NodeMaterial.prototype.setupPosition.call(this,builder)
  // Combine the stand and camera in JS before either translation
  // rounds to float32. The depth twin uses the same projection.
  if(object.plantOrigin)builder.context.modelViewMatrix=highpModelViewMatrix
  const matrix=placementMatrix
  positionLocal.assign(matrix.mul(positionLocal).xyz)
  if(builder.hasGeometryAttribute('normal'))normalLocal.assign(transformNormal(normalLocal,matrix))
  if(object.instanceColor)instanceColor.assign(referenceAttribute('instanceColor','vec3'))
  positionLocal.assign(subBuild(this.positionNode,'POSITION','vec3'))
  return positionLocal
}

export function usePlacementHistory(material){
  if(material.setupPosition===NodeMaterial.prototype.setupPosition&&ownHistory.has(material.positionNode))
    material.setupPosition=placedPosition
}

// An indirect draw can put a completely different instance in each
// slot from frame to frame. For static placements the previous local
// vertex is the one we just placed, never the source vertex or last
// occupant. Three still applies camera and parent motion separately.
// Do not wrap skinning, wind or other time-dependent displacements.
export function staticPlacement(point){
  return placementHistory(Fn(builder=>{
    if(builder.needsPreviousData())positionPrevious.assign(point)
    return point
  })())
}
