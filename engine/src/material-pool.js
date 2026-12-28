// One map, one lighting rig. Reuse TSL expression trees, not materials.
// Per-draw scalar, colour and normal-scale references follow the GLB material
// in the current render object. The textures captured in the graph must match
// by *pooled identity* (including transforms, channels and sampler state).
export function masonryPool(stats){
  const entries=new Map()
  const textures=['map','roughnessMap','metalnessMap','normalMap']
  return (material,recipe,height,steps)=>{
    const key=JSON.stringify([recipe,steps,height?.uuid,material.clearcoat,material.clearcoatRoughness,
      ...textures.map(k=>material[k]?.uuid)])
    const fields=entries.get(key)
    if(fields){
      Object.assign(material,fields)
      stats.reusedKitGraphs=(stats.reusedKitGraphs??0)+1
      return true
    }
    // Capture only the shader outputs before LOD masks and scene overrides
    // run. Material colours, alpha modes, emissive terms and names stay local.
    return ()=>{
      const nodes=Object.fromEntries(Object.entries(material).filter(([k,v])=>k.endsWith('Node')&&v?.isNode))
      entries.set(key,nodes)
      stats.kitGraphs=(stats.kitGraphs??0)+1
    }
  }
}
