// A rigid child of a moving group is moving in world space too. Once a
// mesh is baked, culled or merged at its initial transform, the renderer
// can no longer recover that motion by updating its local matrix.
export function movingObject(o){
  return !!(o.isSkinnedMesh||o.isBatchedMesh||o.morphTargetInfluences?.length||o.morphTexture)||markedMoving(o)
}
// Has the game said so, of the object or of a group that it is in?
export function markedMoving(o){
  for(let p=o;p;p=p.parent)if(p.userData?.movingShadow)return true
  return false
}

// Apply before admission to the static scene or the first shader build.
// Rigid parts follow the rig too. Its rest bounds may miss an extended
// limb, so only cull when the caller provides animation-safe bounds.
export function actorMesh(mesh,{castShadow=true,receiveShadow=true,frustumCulled=false,
  receiveDecals=mesh.userData.receiveDecals??false}={}){
  mesh.userData.receiveDecals=receiveDecals
  mesh.userData.movingShadow=true
  mesh.castShadow=castShadow
  mesh.receiveShadow=receiveShadow
  mesh.frustumCulled=frustumCulled
  return mesh
}
