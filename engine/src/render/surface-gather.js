// Cap the confidence in a screen-space lighting sample. A footprint
// spanning many small holes often describes a different surface.
// The volume fills the remainder where it covers the point. Keep the
// setting in material data so clones and instance batches carry it.
export function surfaceGather(material,screenWeight,{filter='load'}={}){
  if(!material?.isMaterial||!Number.isFinite(screenWeight)||screenWeight<0||screenWeight>1)
    throw RangeError('Expected a material and a screen lighting weight in 0..1')
  if(!['load','linear'].includes(filter))throw RangeError('Use a load or linear irradiance filter')
  material.userData.irradianceFilter=filter
  material.userData.irradianceScreenWeight=screenWeight
  material.needsUpdate=true
  return material
}
