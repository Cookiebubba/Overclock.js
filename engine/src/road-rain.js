import * as T from "../node_modules/three/build/three.webgpu.js"
import {materialAO,materialColor,materialEmissive,materialNormal,materialRoughness,materialMetalness,
  normalViewGeometry,cameraWorldMatrix,cameraViewMatrix,faceDirection,smoothstep,float,vec3,vec4,mix} from "../node_modules/three/build/three.tsl.js"
import {weather} from './weather.js'
import {wetFilm} from './wet-film.js'
import {wetOverride} from './silt.js'

// Placed geometry on a surveyed road can be an ordinary exported PBR mesh.
// Leave named kit surfaces, foliage, glass and metalwork to their authors.
export function roadLayer(piece,map){
  if(piece.roadRain!==undefined){
    if(typeof piece.roadRain!=='boolean')throw TypeError('Expected boolean roadRain')
    return piece.roadRain
  }
  return piece.layer==='roads'&&!!map.ground?.paths?.length
}

export function rainOnRoads(programs,own){
  const {controls,lights,noise,wavelet,road,silt}=programs.kit
  const cache=new WeakMap(),graphs=new Map()
  function wet(source){
    if(cache.has(source))return cache.get(source)
    if(!source.isMeshStandardNodeMaterial||source.isMeshPhysicalNodeMaterial||source.userData.engine||
      source.transparent||source.alphaTest||source.metalness===1&&!source.metalnessMap)return source
    const m=own(new T.MeshPhysicalNodeMaterial())
    T.MeshStandardMaterial.prototype.copy.call(m,source)
    m.userData.roadRain=true
    // r180 keys node graphs by identity. Bind the current material's maps
    // and parameters through accessors and share the graph across tiers.
    const key=!!m.aoMap
    if(!graphs.has(key))graphs.set(key,graph(key))
    Object.assign(m,graphs.get(key))
    cache.set(source,m)
    return m
  }
  function graph(ao){
    const active=controls.roadRain.mul(controls.wetness).mul(controls.snowfall.oneMinus())
    const state={...controls,wetness:active,weathering:float(0),exposureMask:wetOverride(silt,controls)}
    const face=normalViewGeometry.mul(faceDirection)
    const up=cameraWorldMatrix.mul(vec4(face,0)).y
    const pavement=smoothstep(.62,.95,up)
    // The occlusion texture supplies cavities only. Preserve the original
    // normal map's coordinate set, tangent handedness and full resolution.
    const joint=ao?materialAO.oneMinus().clamp():float(0)
    const detail=vec4(.5,.5,joint.mul(-.44).add(.54),materialRoughness)
    const rain=weather(noise,state,vec4(vec3(1),joint.oneMinus()),detail,pavement,
      materialMetalness,joint,float(1),0,road)
    const sheet=rain.pool.mul(.93)
    const ripple=cameraViewMatrix.mul(vec4(wavelet,0)).xyz.mul(.41).mul(sheet)
    const top=mix(materialNormal,face,sheet).add(ripple).normalize()
    const coat=rain.wet.mul(controls.wetCoat).mul(materialMetalness.oneMinus())
    // A soaked crown is a rough dielectric. Only connected pools and
    // mortar pockets should return a crisp reflection at grazing angles.
    const spec=rain.spec.mul(controls.wetCoat).mul(mix(.23,1,rain.pool))
    const rough=rain.rough.add(rain.pool.oneMinus().mul(.076)).min(.56)
    const film=wetFilm({top,face,specular:spec,rough,pool:rain.pool,
      metal:materialMetalness,active:active.mul(controls.wetOptics).mul(controls.wetCoat)})
    const normal=cameraWorldMatrix.mul(vec4(mix(face,film.normal,active),0)).xyz.normalize()
    const color=materialColor.rgb.mul(mix(vec3(1),rain.shade,active))
    const lamp=lights.surface(programs.occlusion,spec,color,normal,coat,film.rough)
    return {
      colorNode:color.mul(programs.occlusion),
      emissiveNode:materialEmissive.add(color.mul(programs.indirect)).add(lamp),
      roughnessNode:mix(materialRoughness,rough,rain.wet),
      clearcoatNode:coat,clearcoatNormalNode:film.normal,clearcoatRoughnessNode:film.rough,
      reflectorNode:film.encode(vec4(top,spec.greaterThan(.12).select(rough.negate(),float(0))))
    }
  }
  return o=>{
    if(!o.geometry.attributes.uv||o.isSkinnedMesh||o.isInstancedMesh)return
    o.material=Array.isArray(o.material)?o.material.map(wet):wet(o.material)
  }
}
