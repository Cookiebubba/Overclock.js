import {Box3,Group} from "../../node_modules/three/build/three.webgpu.js"
import {clone} from "../../node_modules/three/examples/jsm/utils/SkeletonUtils.js"
import {fileType,loadModel} from '../model-loader.js'
import {actorMesh} from '../scene/motion.js'
import {characterMaterial} from './materials.js'


// The outer group stays in metres. Correct the axes and units above the
// animation root so tracks cannot undo the conversion. A caller can share
// an already loaded asset across many independent skeletons.
export async function characterBody(source,options={}){
  const {height,scale=1,yaw=0,up='Y',materials={},shadows}=options
  const owned=typeof source==='string'||source instanceof URL
  const format=fileType(owned?source:'object',options.format)
  const asset=owned?await loadModel(source,options):source
  const original=asset?.scene??asset
  if(!original?.isObject3D)throw TypeError('Expected a character URL, Object3D or loaded model')
  const model=owned?original:clone(original)
  const clips=asset.animations??model.animations
  const object=new Group(),body=new Group()
  object.name='Character'
  object.add(body)
  body.add(model)
  if(!['Y','X','Z'].includes(up))throw RangeError('Use X, Y or Z up')
  body.rotation.set(up==='Z'?-Math.PI/2:0,yaw,up==='X'?Math.PI/2:0,'YXZ')
  // r187 applies the USD and Collada units and Z-up transforms itself.
  // FBX stores centimetres per file unit on the imported group.
  const units=options.units??(format==='fbx'?(model.userData.unitScaleFactor??1)*.01:1)
  if(![units,scale,height??1].every(x=>Number.isFinite(x)&&x>0)||!Number.isFinite(yaw))
    throw RangeError('Expected positive dimensions and a finite yaw')
  body.scale.setScalar(units)
  object.updateMatrixWorld(true)
  const bounds=new Box3().setFromObject(body,true)
  const raw=bounds.max.y-bounds.min.y
  if(!(raw>0&&Number.isFinite(raw)))throw Error('No measurable character mesh')
  const factor=scale*(height==null?1:height/raw)
  body.scale.multiplyScalar(factor)
  body.position.y=-bounds.min.y*factor
  const geometry=new Set(),textures=new Set(),skeletons=new Set(),converted=[new Map(),new Map()]
  let skin,cooked=false
  function surface(m,attributes){
    const directional=!!(attributes.uv||attributes.tangent)
    const variants=converted[Number(directional)]
    if(!variants.has(m)){
      const recipe=Object.hasOwn(materials,m.name)?materials[m.name]:materials['*']
      const result=characterMaterial(m,recipe,directional)
      // The texture pool replaces maps on promotion. An already prepared
      // caller material must stay untouched when reused by a second body.
      const bind=options.skins&&m.userData.cookedTextures
      if(bind)cooked=true
      variants.set(m,bind&&result===m&&!owned?m.clone():result)
      if(owned)for(const key of Object.keys(m)){
        const value=Object.getOwnPropertyDescriptor(m,key).value
        if(value?.isTexture)textures.add(value)
      }
    }
    return variants.get(m)
  }
  model.traverse(mesh=>{
    if(!mesh.isMesh)return
    actorMesh(mesh,shadows)
    if(mesh.skeleton)skeletons.add(mesh.skeleton)
    if(owned)geometry.add(mesh.geometry)
    const convert=m=>surface(m,mesh.geometry.attributes)
    mesh.material=Array.isArray(mesh.material)?mesh.material.map(convert):convert(mesh.material)
  })
  object.updateMatrixWorld(true)
  let disposed=false
  function dispose(){
    if(disposed)return
    disposed=true
    object.removeFromParent()
    skin?.release()
    for(const variants of converted)for(const [source,m] of variants){
      if(source!==m)m.dispose()
    }
    if(owned)for(const source of new Set(converted.flatMap(m=>[...m.keys()])))source.dispose()
    for(const r of [geometry,textures,skeletons])for(const item of r)item.dispose()
  }
  if(cooked)try{skin=await options.skins.attach(object)}catch(error){dispose();throw error}
  return {object,body,model,clips,height:raw*factor,bounds:new Box3().setFromObject(body,true),dispose}
}
