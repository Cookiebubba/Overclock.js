import {materialEmissive,normalWorldGeometry,positionWorld,cameraPosition,sin,texture,vec2,vec3} from "../node_modules/three/build/three.tsl.js"

// Preserve tracery, lettering and pigment in the authored emissive map.
// An occupied domestic room is a separate material mode.
export function backlightBindings(manifest){
  const values=manifest.backlitMaterials
  if(values===undefined)return new Map()
  if(!values||typeof values!=='object'||Array.isArray(values))throw TypeError('Expected backlitMaterials dictionary')
  const result=new Map()
  for(const [name,gain] of Object.entries(values)){
    if(!name.trim())throw TypeError('Expected an exact material name')
    if(!Number.isFinite(gain)||gain<0||gain>120)throw RangeError('Invalid backlight multiplier')
    if(Object.hasOwn(manifest.windowMaterials??{},name))throw Error('Two glazing models for '+name)
    result.set(name,gain)
  }
  return result
}

export function backlight(gain,{controls,noise,clock},emission=materialEmissive){
  const p=positionWorld
  // A slowly varying interior light field in metres. A change of mesh
  // tier cannot move it. Sample explicit mips so coarse UV islands and
  // the camera angle never change the mean brightness.
  const at=vec2(p.x.mul(.83).add(p.z),p.y)
  const pools=texture(noise,at.mul(.073)).level(3).rg
  const wick=clock.mul(3.1).add(pools.y.mul(24))
  const pulse=sin(wick).mul(.024).add(sin(wick.mul(2.31)).mul(.019)).add(1)
  const n=normalWorldGeometry.normalize()
  const view=cameraPosition.sub(p).normalize()
  const transmittance=view.dot(n).abs().pow(.36).mul(.75).add(.25)
  const lamp=pools.x.mul(1.43).add(.29).mul(pulse)
    .mul(controls.lanterns).mul(controls.twilight)
  // Diffuse skylight entering the room from its other openings. It has
  // neither the wick's time variation nor its amber colour temperature.
  const sky=controls.daylightGlass.mul(controls.twilight.oneMinus())
    .mul(controls.sun.mul(.185).add(.10))
  const incident=vec3(1,.77,.53).mul(lamp).add(vec3(.79,.89,1).mul(sky))
  const power=controls.windowInteriors.mul(gain).mul(transmittance)
  // Add radiance through the stained regions only. Black leading remains
  // opaque. The authored material still contributes in both cases.
  return emission.mul(incident.mul(power).add(1))
}

// The pane pass uses a MeshBasicNodeMaterial with its own fragment
// output. Capture the original glTF emissive channels before conversion.
export function paintedLight(source,gain,kit){
  const e=source.emissive
  const flux=vec3(e.r,e.g,e.b).mul(source.emissiveIntensity)
  const pigment=source.emissiveMap?flux.mul(texture(source.emissiveMap).rgb):flux
  return backlight(gain,kit,pigment)
}
