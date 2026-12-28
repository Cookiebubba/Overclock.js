import {movingObject} from './scene/motion.js'
import * as T from "../node_modules/three/build/three.webgpu.js"
import {vec3,vec4,materialColor,materialEmissive,normalWorldGeometry,faceDirection,smoothstep,
  mix,texture,uv,cameraPosition,positionWorld} from "../node_modules/three/build/three.tsl.js"
import {layered} from './relief.js'

// A reflection miss needs low-frequency, diffuse scene radiance. Do not
// shade six more fully specular views, run their shadow passes or pick up
// reflections of moving actors. This pass shares only map textures and
// transforms, never the original meshes or their visibility state.
export function probeLight({field,occlusion,tint,layer,lantern,bounce,controls,maps,noise}){
  const dusk=controls.twilight
  const normal=normalWorldGeometry.mul(faceDirection)
  const sky=mix(vec3(.516,.64,.808),vec3(.131,.203,.356),dusk)
  const key=mix(vec3(1.13,.934,.718),vec3(.225,.33,.49),dusk)
  const direct=normal.dot(vec3(-.56,.6,.57).normalize()).max(0).mul(controls.sun)
  const light=sky.mul(normal.y.mul(.46).add(.72)).mul(occlusion)
    .add(key.mul(direct).mul(field?.g??1)).add(bounce)
  const dist=positionWorld.sub(cameraPosition).length()
  const fog=smoothstep(4,85,dist).mul(controls.fog).mul(.75)
  const air=mix(vec3(.23,.31,.46),vec3(.023,.049,.093),dusk)
  const grain=maps?layered((maps.read?maps.read(0,uv()):texture(maps[0],uv())).depth(layer).level(3)).rgb.mul(1.03).add(.45):
    texture(noise,positionWorld.xz.mul(.17)).rgb.mul(.07).add(.965)
  const base=tint.mul(mix(vec3(1),grain,controls.surfaceMaps)).max(.001).pow(2.16)
  const packed=mix(base.mul(light).add(lantern),air,fog)
  const imported=vec4(mix(materialColor.rgb.mul(light).add(materialEmissive.rgb),air,fog).rgb,materialColor.a)
  return {packed,imported}
}

export function compactScene(town){
  const scene=new T.Scene(),surfaces=new Map()
  const {material,probe}=town.materials
  const shell=new T.MeshBasicNodeMaterial({side:T.DoubleSide,fog:false})
  shell.colorNode=probe.packed
  function convert(m){
    if(m===material)return shell
    if(surfaces.has(m))return surfaces.get(m)
    const basic=new T.MeshBasicNodeMaterial({fog:false,side:m.side,alphaTest:m.alphaTest,
      vertexColors:m.vertexColors,map:m.map??null,opacity:m.opacity})
    basic.visible=m.visible&&!m.transparent
    if(m.color)basic.color.copy(m.color)
    basic.emissive=m.emissive||new T.Color(0)
    basic.emissiveIntensity=m.emissiveIntensity??1
    basic.emissiveMap=m.emissiveMap??null
    basic.colorNode=probe.imported
    surfaces.set(m,basic)
    return basic
  }
  town.root.updateMatrixWorld()
  town.root.traverseVisible(o=>{
    if(!o.isMesh||o.userData.riverSurface||movingObject(o)||o.isInstancedMesh||o.geometry.isInstancedBufferGeometry||
      o.material!==material&&!o.userData.streamLOD&&!o.userData.terrain)return
    const proxy=new T.Mesh(o.geometry,Array.isArray(o.material)?o.material.map(convert):convert(o.material))
    proxy.matrixAutoUpdate=false
    proxy.matrix.copy(o.matrixWorld)
    proxy.matrixWorldNeedsUpdate=true
    scene.add(proxy)
  })
  return {scene,update(background,backgroundNode){
    scene.background=background
    scene.backgroundNode=backgroundNode
    return scene
  },dispose(){
    scene.clear()
    shell.dispose()
    for(const m of surfaces.values())m.dispose()
    surfaces.clear()
  }}
}
