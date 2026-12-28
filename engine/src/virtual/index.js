// Virtual geometry: every object as fine as the screen can show, with no
// levels to make, no distances to set and no change that can be seen.
//
//   const geometry=await virtualGeometry({renderer,scene,camera})
//
// That is all a game needs. Its scene stays its own: it adds, moves, poses,
// hides, recolours and removes objects as before, now or at any later time,
// and they are drawn as clusters of triangles that follow the screen.
//
//   await geometry.ready     // if a loading screen should wait for it
//   geometry.report()        // what is drawn so, what is not, and why
//   geometry.dispose()       // back to Three's own drawing
//
// On an object: userData.noVirtual=true leaves it to Three, and
// userData.slack=<metres> says how far its material may move a vertex.
import {virtualObjects} from './objects.js'
import {virtualSceneGeometry} from './adopt.js'
export {virtualSceneGeometry}
export {cooked} from './cook.js'

// options: skip(object) and moving(object), true for what should be left
// alone and for what is known to move from the start; watch: false to take
// only what is there now; changed(), for a page that draws only when there is
// something new: another picture would show more than the last one; and those
// of virtualObjects, such as tau, the pixels a version may be off by, and
// budget, the most triangles a view.
const taken=new WeakMap()
export function virtualGeometry({renderer,scene,camera,skip,moving,watch,...options}){
  // Where the device cannot do it a game goes on as it is.
  const lacks=virtualLacks(renderer)
  if(lacks){
    console.warn('Virtual geometry needs '+NEEDS[lacks]+'. Three draws everything as it is.')
    return Promise.resolve({ready:Promise.resolve([]),cooking:0,world:null,report:()=>({taken:0,live:0,left:{[lacks]:{count:0,names:[]}},passes:[],problems:[]}),tidy(){},remove(){},dispose(){}})
  }
  // Asked for twice it is the same.
  const of=taken.get(renderer)??new WeakMap()
  taken.set(renderer,of)
  if(!of.has(scene))of.set(scene,(async()=>{
    // One that was opened before there was a scene takes this one.
    const early=worlds.get(renderer)?.find(w=>!w.scene)?.world
    if(!virtualOf(renderer,scene))early?.drawIn(scene)
    // What nobody else has opened goes with it. A world that was there before
    // stays: its owner may have placed more in it than this scene.
    const there=virtualOf(renderer,scene),world=there??await openVirtual(renderer,{scene,camera,...options}),all=virtualSceneGeometry(world,{renderer,scene,skip,moving,watch}),{dispose}=all
    let gone=false
    return Object.assign(all,{world,dispose(){if(gone)return;gone=true;of.delete(scene);dispose();if(!there)world.dispose()}})
  })().catch(e=>{of.delete(scene);throw e}))
  return of.get(scene)
}

// A step of the choice reads and writes eight lists, and whoever places a corner
// reads six. Every WebGPU has that but the lesser kind for older phones and cards
// (its "compatibility mode"), which Three takes where a browser has nothing
// better: there no list can be read where corners are placed.
const NEEDS={'no WebGPU':'WebGPU','no storage buffers for vertices':'a WebGPU whose vertices can read storage buffers'}
export function virtualLacks({backend}){
  if(!backend?.isWebGPUBackend)return 'no WebGPU'
  const {maxStorageBuffersPerShaderStage:any,maxStorageBuffersInVertexStage:corners=any}=backend.device.limits
  return any<8||corners<6?'no storage buffers for vertices':null
}

// The world of clusters alone, for what is no object of a scene: thousands
// of plants, stones or houses a game keeps as lists of places. From here on
// `virtualOf(renderer)` finds it, and the engine's own plant, stone and log
// populations draw through it without being told. A renderer that draws
// several scenes can have one for each. Without a scene it is seen nowhere,
// until `world.drawIn(scene)`.
//
//   const model=await world.model([{geometry,material}])
//   const placed=world.place(model,{matrices})   // sixteen floats each
const worlds=new WeakMap()
// That of a scene, or the first of a renderer.
export const virtualOf=(renderer,scene=null)=>worlds.get(renderer)?.find(w=>!scene||w.scene===scene)?.world??null
export async function openVirtual(renderer,{scene=null,...options}={}){
  const lacks=virtualLacks(renderer)
  if(lacks)throw Error('Virtual geometry needs '+NEEDS[lacks])
  const list=worlds.get(renderer)??[]
  worlds.set(renderer,list)
  if(list.some(w=>w.scene===scene))throw Error('This scene already has virtual geometry')
  const one={scene,world:null},leave=()=>{const at=list.indexOf(one);if(at>=0)list.splice(at,1)}
  list.push(one)
  try{one.world=await virtualObjects(renderer,{scene,...options})}catch(e){leave();throw e}
  const {world}=one,{dispose,drawIn}=world
  world.drawIn=where=>{one.scene=where;drawIn(where)}
  world.dispose=()=>{leave();dispose()}
  return world
}
