import {alpineRock} from './alpine.js'
import * as T from "../node_modules/three/build/three.webgpu.js"
import {materialNormal,materialColor,materialRoughness,materialEmissive,normalWorldGeometry,
  faceDirection,positionWorld,cameraViewMatrix,texture,vec2,vec3,vec4,mix,smoothstep} from "../node_modules/three/build/three.tsl.js"

// Only continuous tileable PBR layers can be reprojected. A UV atlas,
// alpha-cut canopy, carved landmark or custom engine graph retains its
// authored chart. A terrain piece may explicitly decline the conversion.
export function terrainLayer(piece){
  if(piece.triplanar!==undefined){
    if(typeof piece.triplanar!=='boolean')throw TypeError('Expected boolean triplanar')
    return piece.triplanar
  }
  return piece.layer==='terrain'
}

export function terrainMaterials(programs,own){
  const tiles=new WeakMap(),mountains=new WeakMap(),charts=new Map()
  const {noise,controls,lights}=programs.kit
  function stone(source,alpine){
    const cache=alpine?mountains:tiles
    if(cache.has(source))return cache.get(source)
    if(!source.isMeshStandardNodeMaterial||source.isMeshPhysicalNodeMaterial||
      source.userData.engine||source.transparent||source.alphaTest||!source.map||!source.normalMap||
      [source.map,source.normalMap,source.roughnessMap].some(t=>t&&
        (t.channel||t.wrapS!==T.RepeatWrapping||t.wrapT!==T.RepeatWrapping)))return source
    const m=own(new T.MeshStandardNodeMaterial())
    T.MeshStandardMaterial.prototype.copy.call(m,source)
    m.userData.triplanar=true
    if(alpine){
      m.userData.alpine=true
      m.vertexColors=false
    }
    cache.set(source,m)
    // Different GLBs own different materials, even when sharedImages and
    // texturePool resolve the same chart. A fresh TSL graph per tile forces
    // NodeBuilder to repeat its CPU analysis when the tile first appears.
    // Keep material uniforms separate. Key every constant and texture
    // captured directly below, within this map's lighting lifetime.
    const key=[alpine,m.map.id,m.normalMap.id,m.roughnessMap?.id,...m.color.toArray(),m.roughness].join('/')
    if(charts.has(key))return Object.assign(m,charts.get(key))
    const active=controls.triplanarTerrain.mul(controls.surfaceMaps)
    const p=positionWorld,n=normalWorldGeometry.mul(faceDirection)
    const w=n.abs().pow(4)
    const weights=w.div(w.x.add(w.y).add(w.z).max(.0001))
    // Use world metres so neighboring meshes and LODs agree. A slow
    // displacement warps the bedding planes without bending the geometry.
    const drift=texture(noise,p.xz.mul(.017).add(p.y.mul(vec2(.004,.009))))
    const grain=texture(noise,p.xz.mul(.039).sub(p.y.mul(.021)))
    const bed=p.y.add(drift.r.sub(.5).mul(2.3)).add(p.x.mul(.069)).sub(p.z.mul(.04))
    const u=vec2(p.z,bed.negate()).mul(.213)
    const v=p.xz.mul(.192)
    const t=vec2(p.x,bed.negate()).mul(.213)
    const tri=map=>texture(map,u).mul(weights.x).add(texture(map,v).mul(weights.y)).add(texture(map,t).mul(weights.z))
    const grainMask=smoothstep(.17,.83,drift.r.mul(.65).add(grain.b.mul(.35)))
    const tint=mix(vec3(.69,.66,.71),vec3(1.1,1.054,.94),grainMask)
    const dry=tri(m.map).rgb.mul(vec3(...m.color.toArray())).mul(tint)
    const cliff=smoothstep(.22,.94,n.y.abs()).oneMinus()
    const rain=controls.wetness.mul(cliff.mul(.37).add(.46)).mul(grainMask.mul(.54).add(.46))
    const color=mix(materialColor.rgb,dry.mul(rain.mul(.31).oneMinus()),active)
    const rough=m.roughnessMap?tri(m.roughnessMap).g.mul(m.roughness):materialRoughness
    const slope=st=>texture(m.normalMap,st).rg.mul(2).sub(1)
    const x=slope(u).mul(weights.x),y=slope(v).mul(weights.y),z=slope(t).mul(weights.z)
    // Transform each tangent perturbation back onto the geometric
    // tangent plane. Flat normal maps must reproduce the mesh normal.
    const d=vec3(y.x.add(z.x),x.y.add(z.y).negate(),x.x.add(y.y))
    const tilted=n.add(d.sub(n.mul(n.dot(d))).mul(.88).mul(controls.normalMaps)).normalize()
    const view=cameraViewMatrix.mul(vec4(tilted,0)).xyz
    m.normalNode=mix(materialNormal,view,active).normalize()
    const relief=alpine?alpineRock({p,n,noise,controls,color,active}):null
    m.colorNode=(relief?.albedo??color).mul(programs.occlusion)
    m.roughnessNode=mix(materialRoughness,rough.mul(rain.mul(.43).oneMinus()).clamp(.31,1),active)
    m.emissiveNode=materialEmissive.add(color.mul(lights.irradiance(programs.occlusion).add(programs.indirect)))
    if(relief)m.emissiveNode=m.emissiveNode.add(relief.sky)
    const {normalNode,colorNode,roughnessNode,emissiveNode}=m
    charts.set(key,{normalNode,colorNode,roughnessNode,emissiveNode})
    return m
  }
  return (mesh,mountain=false)=>{
    if(mesh.isSkinnedMesh||!mesh.geometry.attributes.uv)return
    const paint=m=>stone(m,!!(mountain&&m.vertexColors&&mesh.geometry.attributes.color?.itemSize===4))
    mesh.material=Array.isArray(mesh.material)?mesh.material.map(paint):paint(mesh.material)
  }
}
