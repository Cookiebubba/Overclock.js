import {Frustum,Matrix4} from "../../node_modules/three/build/three.webgpu.js"

// A caster may opt into surviving a static page refresh. Its owner must
// issue a new registration on any change to the drawn depth (including
// shader inputs). Stability has to hold on every reuse. The optional
// cost test only decides whether to start a layer.
const blocks=new WeakMap()
export function registerShadowBlock(camera,mesh,stable,worthSaving){
  let entries=blocks.get(camera)
  if(!entries)blocks.set(camera,entries=new Map())
  const entry={stable,worthSaving}
  entries.set(mesh,entry)
  return ()=>{
    if(entries.get(mesh)!==entry)return
    entries.delete(mesh)
    if(!entries.size)blocks.delete(camera)
  }
}

function included(mesh,scene,camera,moving){
  if(!mesh.castShadow||!mesh.material.visible||!mesh.layers.test(camera.layers)||moving(mesh))return false
  for(let p=mesh;p;p=p.parent){
    if(!p.visible||p.isClippingGroup)return false
    if(p===scene)return true
  }
  return false
}

// Keep only depth, in the existing saved texture. A removed or newly
// fading block invalidates the entire layer. Newly stable blocks can
// wait for the next fill and draw as usual in the meantime.
export function shadowLayer(camera,scene,moving,previous){
  const entries=blocks.get(camera)
  if(!entries?.size)return
  const {matrixWorld,projectionMatrix}=camera
  if(previous&&previous.view.equals(matrixWorld)&&previous.projection.equals(projectionMatrix)&&
     previous.scene===scene&&previous.items.every(({mesh,entry,world,version})=>
       entries.get(mesh)===entry&&mesh.matrixWorld.equals(world)&&mesh.material.version===version&&
       included(mesh,scene,camera,moving)&&entry.stable()))return previous
  const clip=new Matrix4().multiplyMatrices(projectionMatrix,camera.matrixWorldInverse)
  const frustum=new Frustum().setFromProjectionMatrix(clip,camera.coordinateSystem,camera.reversedDepth)
  const items=[]
  for(const [mesh,entry] of entries){
    if(!included(mesh,scene,camera,moving)||mesh.frustumCulled&&!frustum.intersectsObject(mesh)||!entry.stable())continue
    items.push({mesh,entry,world:mesh.matrixWorld.clone(),version:mesh.material.version})
  }
  // Once a fill pays for a traversal, include the other stable blocks
  // too. Even a block outside the map can have many vertices to submit.
  if(!items.some(({entry})=>!entry.worthSaving||entry.worthSaving()))return
  return {scene,items,view:matrixWorld.clone(),projection:projectionMatrix.clone(),
    meshes:new Set(items.map(i=>i.mesh))}
}
