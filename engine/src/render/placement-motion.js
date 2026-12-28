import {Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {Fn,uniform,smoothstep,positionLocal,positionPrevious,normalLocal,referenceAttribute} from "../../node_modules/three/build/three.tsl.js"
import {perRender,previousFrame} from './per-render.js'
import {placementHistory,placementMatrix} from './static-placement.js'

// Preserve the whole transition outside a full-detail request.
export function distanceTaper(from,reach,full=0){
  if(from===undefined)return null
  if(!Number.isFinite(from)||from<0||!Number.isFinite(reach)||from>=reach||!Number.isFinite(full)||full<0)
    throw RangeError('Invalid distance taper')
  const near=Math.max(from,full)
  return {near,far:near+(reach-from)}
}

// What the positions that are made here do, for whoever has to know without
// drawing them where something is (virtual/hidden-parts.js): {eye, taper: {near, far,
// pivot} or null, bend: what is said below or null}. Null for any other node.
const rules=new WeakMap()
export const motionOf=node=>rules.get(node)??null

// Contract a placed mesh about its own origin. Every pass uses the
// same observer, including the sun and mirrors. A rotating plant can
// use the same position history as a fixed stone. The previous vertex
// belongs to this object even if another object used its slot before.
// rotation(root,p,before,shadow): before: as it was a frame ago. shadow: it is
// for a shadow map, which may be looked at for a while (shadow-rest.js).
// bend: the same in numbers, if it is that of a stem in the wind (bendStem in
// wind.js): {wind, air, height, response, motion}, the first two as uniforms.
export function placementMotion(eye,taper,rotation=null,bend=null){
  if(taper&&(!eye?.isVector3||!Number.isFinite(taper.near)||!Number.isFinite(taper.far)||
      taper.near<0||taper.near>=taper.far))throw RangeError('Invalid plant taper')
  if(!taper&&!rotation)throw RangeError('Expected taper or rotation')
  const {near,far,pivot=0}=taper??{}
  if(!Number.isFinite(pivot)||!Number.isFinite(Math.fround(pivot))||rotation&&pivot)
    throw RangeError('Invalid placement pivot')
  const focus=taper&&perRender(eye)
  const last=taper&&previousFrame(eye,v=>v.copy(eye))
  const base=rotation?referenceAttribute('plantBase','vec3'):placementMatrix[3].xyz
  const zero=new Vector3()
  const offset=uniform(zero).onObjectUpdate(({object})=>object.plantOrigin??zero)
  const position=Fn(builder=>{
    // Work in world space even for draws relative to a local origin.
    // Those of virtual geometry share theirs (hooks.js there).
    const root=base.add(builder.object.userData.virtual?.stand?.at??offset).toVar()
    const amount=viewer=>smoothstep(near,far,root.distance(viewer))
    if(!rotation){
      // Tilt and scale the anchor along the object's own Y axis.
      // Leave the incident position unchanged before the transition.
      const anchor=pivot?base.add(placementMatrix[1].xyz.mul(pivot)):base
      const delta=anchor.sub(positionLocal).toVar()
      if(builder.needsPreviousData())positionPrevious.assign(positionLocal.add(delta.mul(amount(last))))
      return positionLocal.add(delta.mul(amount(focus)))
    }
    const p=positionLocal.sub(base).toVar()
    const at=viewer=>taper?p.mul(amount(viewer).oneMinus()):p
    if(builder.needsPreviousData())positionPrevious.assign(base.add(rotation(root,p,true).mul(at(last))))
    const now=rotation(root,p,false,!!builder.material?.isShadowPassMaterial).toVar()
    if(builder.hasGeometryAttribute('normal'))normalLocal.assign(now.mul(normalLocal))
    return base.add(now.mul(at(focus)))
  })()
  if(!rotation||bend)rules.set(position,{eye,taper:taper&&{near,far,pivot},bend:rotation&&bend})
  return placementHistory(position)
}
