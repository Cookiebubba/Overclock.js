import {BufferAttribute,BufferGeometry,Mesh} from "../../node_modules/three/build/three.webgpu.js"
import {actorMesh} from '../scene/motion.js'
import {tileMesh} from '../terrain/collision.js'
import {gridTerrain,gridAdvance} from './grid-terrain.js'
import {terrainFinish} from './terrain.js'

// Optional camera window for a procedural game. Use the engine's ordinary
// collision tile and exactly the same incremental edits as dressGround.
// Original heights remain independent of live changes when re-entering.
export function groundWorldSurface(world,{centre=[0,0],side=512,segments=1,
  bedColour=[.105,.077,.051],castShadow=true}={}){
  const power=n=>Number.isSafeInteger(n)&&n>0&&n<=2**25&&(n&(n-1))===0
  if(!power(side)||!power(segments)||segments>Math.min(side,512))
    throw RangeError('Use powers of two for ground side and segments')
  const {cell}=world,spacing=side/segments,half=side*cell/2
  const tile={origin:[-half,-half],cells:segments,cell:spacing*cell,border:0}
  const finish=terrainFinish(world,bedColour)
  const mesh=actorMesh(new Mesh(new BufferGeometry(),finish.material),{castShadow,frustumCulled:true})
  mesh.name='Ground terrain'
  // The window is streamed and re-triangulated here. Do not briefly hide
  // its first two triangles while the virtual renderer cooks a static copy.
  mesh.userData.noVirtual=true
  let surface,shown,building,x0,z0
  function release(tile){
    tile.surface.dispose()
    tile.surface.source.dispose()
  }
  function present(){
    if(shown&&shown!==building)release(shown)
    shown=building
    mesh.geometry=shown.geometry
    mesh.position.copy(shown.position)
  }
  function update(ms=Infinity){
    finish.update()
    const previous=building.geometry
    const changed=surface.update(ms)
    // The window owns this base tile. Release its draw bindings when the
    // first split replaces it, just like later buffer growth. The CPU
    // arrays stay available for restoration after the last mark melts.
    if(building.geometry!==previous&&previous===surface.source)previous.dispose()
    const swap=shown!==building&&!surface.pending()
    if(changed||swap)present()
    return changed||swap
  }
  function move(x,z,ms=Infinity){
    if(!Number.isFinite(x)||!Number.isFinite(z))throw RangeError('Invalid ground centre')
    const a=Math.round(x/cell-side/2),b=Math.round(z/cell-side/2)
    if(x0===a&&z0===b)return false
    x0=a;z0=b
    const heights=new Float32Array((segments+1)**2)
    for(let i=0;i<heights.length;i++)
      heights[i]=world.rest(x0+i%(segments+1)*spacing,z0+Math.floor(i/(segments+1))*spacing)
    const {positions,index}=tileMesh(tile,{heights,tx:0,tz:0,level:0})
    const geo=new BufferGeometry()
    geo.setAttribute('position',new BufferAttribute(positions,3))
    geo.setIndex(new BufferAttribute(index,1))
    geo.computeVertexNormals()
    // A streaming move may take several frames to reconstruct a busy tile.
    // Keep the last published tile under the eye until the replacement is
    // complete. A teleport beyond the old bounds needs its new base now.
    if(building&&building!==shown)release(building)
    if(!shown)mesh.geometry.dispose()
    const position=mesh.position.clone().set(x0*cell+half,0,z0*cell+half)
    building={geometry:geo,position,parent:mesh.parent,matrixAutoUpdate:mesh.matrixAutoUpdate,x0,z0}
    surface=building.surface=gridTerrain(building,geo,world,{cols:segments,rows:segments,x0,z0,spacing})
    if(!shown||Math.abs(shown.x0-a)>side/2||Math.abs(shown.z0-b)>side/2)present()
    update(ms)
    return true
  }
  move(...centre)
  const advance=gridAdvance(world,()=>surface.pending(),update)
  return {world,mesh,advance,update,move,get pending(){return surface.pending()},
    stats:()=>({triangles:mesh.geometry.index.count/3,
    vertices:mesh.geometry.attributes.position.count,ordinary:segments*segments*2}),
    dispose(){
      mesh.removeFromParent()
      if(shown!==building)release(building)
      release(shown)
      finish.dispose()
    }}
}
