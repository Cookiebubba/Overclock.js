import { materialColor,materialEmissive,normalView,positionViewDirection,positionGeometry,sin,uniform,vec3 } from "../node_modules/three/build/three.tsl.js"
import { Vector4 } from "../node_modules/three/build/three.webgpu.js"
import { MathUtils } from "../node_modules/three/build/three.webgpu.js"

// Standard GLTF materials can share the town's per-pixel spell field.
// Substitute only for the duration of a world draw. Leave arbitrary node
// graphs, unlit materials and the caller's actual material objects intact.
export function actorLighting(renderer,lights,styles,settings) {
  const cache=new Map(),swaps=[]
  let epoch=0
  function adapt(source) {
    if(!source?.isMeshStandardMaterial || source.isNodeMaterial) return source
    let entry=cache.get(source)
    if(!entry || entry.version!==source.version) {
      entry?.material.dispose()
      const material=renderer.library.fromMaterial(source)
      if(!material) return source
      // r180's shallow adapter copies the source UUID and event dictionary.
      delete material._listeners
      material.uuid=MathUtils.generateUUID()
      const rim=normalView.dot(positionViewDirection).abs().oneMinus().pow(3.5)
      const local=materialColor.rgb.mul(lights.irradiance()).add(vec3(.041,.115,.186).mul(rim))
      material.emissiveNode=materialEmissive.add(local)
      if(styles){
        const params=object=>settings.actorEffects?styles.get(object,source):styles.empty
        const control=uniform(new Vector4()).onObjectUpdate(({object})=>params(object).control)
        const tint=uniform(new Vector4()).onObjectUpdate(({object})=>params(object).color)
        const cell=positionGeometry.mul(57).floor()
        const salt=sin(cell.dot(vec3(17.171,37.095,47.547))).mul(14275.197).fract()
        material.maskNode=salt.greaterThanEqual(control.z)
        material.emissiveNode=materialEmissive.mul(control.x).add(local)
          .add(tint.rgb.mul(tint.w.add(rim.mul(control.y))))
      }
      entry={material,version:source.version}
      cache.set(source,entry)
    }
    entry.epoch=epoch
    // GLTF animation can target numeric factors without bumping the version.
    for(const key of ['opacity','roughness','metalness','emissiveIntensity']) entry.material[key]=source[key]
    return entry.material
  }
  function apply(group,enabled){
    epoch++
    // A hidden squad can be revealed on any frame. Keep its cached lighting
    // adapters alive until the caller actually detaches the meshes.
    // r187 seeds previous bones from the first rendered pose of each
    // skeleton. An early copy here would capture the zero-filled bind
    // buffer before world matrices and the first pose have been updated.
    if(enabled)group.traverse(o=>{
      if(!o.isMesh)return
      const source=o.material
      const material=Array.isArray(source)?source.map(adapt):adapt(source)
      if(source===material) return
      swaps.push(o,source)
      o.material=material
    })
    for(const [source,entry] of cache) if(epoch!==entry.epoch) {
      entry.material.dispose()
      cache.delete(source)
    }
  }
  function restore(){
    for(let i=0;i<swaps.length;i+=2)swaps[i].material=swaps[i+1]
    swaps.length=0
  }
  function dispose(){
    restore()
    for(const entry of cache.values()) entry.material.dispose()
    cache.clear()
  }
  return {apply,restore,dispose}
}
