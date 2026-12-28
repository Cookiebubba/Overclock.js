// Which faces of a thing cast its shadow (shadowside=front, shadowside=both).
//
// Three draws a shadow map from the faces a single-sided material does not
// show. r180 took those that it shows. With the hidden faces the shadow
// begins at the far side of a wall, and the offset that keeps a map from
// shading its own surface then opens a slit: sunlight along the edges of
// closed rooms, a bright gap between a box and its shadow. With the shown
// faces the whole thickness of the wall lies behind the map.
//
// front: the shown faces alone. Rooms built of single planes that face
// inwards let the sun in then, because their walls show nothing outside.
// both: the shown and the hidden ones. Whatever is there casts.
//
// A material that names a side of its own keeps it.
import {DoubleSide,FrontSide} from "../../node_modules/three/build/three.webgpu.js"

const SIDES={front:FrontSide,both:DoubleSide},installed=new WeakMap()
// From now on single-sided materials cast so. Gives back a function that
// ends it.
export function castFrom(renderer,side='front'){
  if(!Object.hasOwn(SIDES,side))throw RangeError('Things cast from front or both')
  if(installed.has(renderer))throw Error('This renderer already has a rule for the side that casts')
  const draw=renderer.renderObject,own=Object.hasOwn(renderer,'renderObject'),lent=SIDES[side]
  function renderObject(object,scene,camera,geometry,material){
    if(!scene.overrideMaterial?.isShadowPassMaterial||material.side!==FrontSide||material.shadowSide!==null)return draw.apply(this,arguments)
    // Three reads it while it draws this one object. No version counts it.
    material.shadowSide=lent
    try{return draw.apply(this,arguments)}
    finally{material.shadowSide=null}
  }
  function restore(){
    if(installed.get(renderer)!==restore)return
    if(renderer.renderObject===renderObject){
      if(own)renderer.renderObject=draw
      else delete renderer.renderObject
    }
    installed.delete(renderer)
  }
  renderer.renderObject=renderObject
  installed.set(renderer,restore)
  return restore
}
