import {Fn,uniform,positionPrevious,positionGeometry} from "../node_modules/three/build/three.tsl.js"

// The default previous vertex in r180 is the rest pose. A procedural bend
// needs the same function evaluated at both game times, even with dt=0.
// Attach only to unskinned geometry owned by the engine.
export function deformation(clock,offset){
  const previous=uniform(clock.value),active=uniform(0)
  const position=Fn(builder=>{
    if(builder.renderer.getMRT()?.has('velocity')){
      positionPrevious.assign(positionGeometry.add(offset(previous).mul(active)))
    }
    return positionGeometry.add(offset(clock))
  })()
  return {position,previous,active,step(s){
    previous.value=clock.value
    active.value=+(s.edgeResolve&&s.motionVectors&&s.temporalAA)
  }}
}
