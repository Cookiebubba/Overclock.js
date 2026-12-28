// Three r180 sets the shadow override's alphaTest on every draw. Passing
// through zero bumps Material.version for every user of the same light.
// Keep one masked sibling per light so opaque casters retain their version.
const installed=new WeakMap()
export function separateShadowMaterials(renderer){
  if(installed.has(renderer))return installed.get(renderer)
  const draw=renderer.renderObject,own=Object.hasOwn(renderer,'renderObject')
  const siblings=new WeakMap(),held=new Set()
  function renderObject(object,scene,camera,geometry,material){
    const base=scene.overrideMaterial
    if(!base?.isShadowPassMaterial||!material.allowOverride||!(material.alphaTest>0))
      return draw.apply(this,arguments)
    let masked=siblings.get(base)
    if(!masked){
      masked=base.clone()
      masked.isShadowPassMaterial=true
      masked.name=base.name+'/masked'
      siblings.set(base,masked)
      held.add(masked)
    }
    // Preserve the light-specific depth expression, including point lights.
    // Three still sets the current side, alpha, color and position overrides.
    masked.depthNode=base.depthNode
    masked.positionNode=base.positionNode
    masked.colorNode=base.colorNode
    scene.overrideMaterial=masked
    try{return draw.apply(this,arguments)}
    finally{scene.overrideMaterial=base}
  }
  function dispose(){
    if(installed.get(renderer)!==dispose)return
    if(renderer.renderObject===renderObject){
      if(own)renderer.renderObject=draw
      else delete renderer.renderObject
    }
    installed.delete(renderer)
    for(const material of held)material.dispose()
    held.clear()
  }
  renderer.renderObject=renderObject
  installed.set(renderer,dispose)
  return dispose
}
