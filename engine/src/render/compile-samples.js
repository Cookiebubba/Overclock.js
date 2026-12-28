// A streamed part of the scene can be completely empty at startup.
// Register detached, zero-triangle examples of its material and vertex
// layouts. Use the actual scene pass so lights, depth and MRT agree with
// the later draws. Keep the examples alive while their owner can stream.
const registered=new WeakMap()

export function compileSamples(owner,samples){
  if(registered.has(owner))throw Error('Duplicate compile samples')
  const layouts=[...samples]
  for(const mesh of layouts){
    const g=mesh.geometry
    if(!mesh.isMesh||mesh.parent||(g.index??g.attributes.position)?.count!==0)
      throw Error('Expected a detached mesh with no triangles')
    mesh.frustumCulled=false
  }
  registered.set(owner,layouts)
  return ()=>{if(registered.get(owner)===layouts)registered.delete(owner)}
}

// Three only creates a light's shadow override when the light renders.
// Include its casters in that first render too. No triangles are drawn.
export function attachSamples(scene,shadowsOnly=false){
  const pending=[]
  scene?.traverseVisible(object=>{
    const samples=registered.get(object)
    if(samples)for(const mesh of samples)if(!shadowsOnly||mesh.castShadow)pending.push(mesh)
  })
  const remove=()=>{for(const mesh of pending)mesh.removeFromParent()}
  try{
    if(pending.length)scene.add(...pending)
    return remove
  }catch(error){
    remove()
    throw error
  }
}

export async function withCompileSamples(scene,prepare){
  const remove=attachSamples(scene)
  try{return await prepare()}finally{remove()}
}
