import {Box3,MathUtils,Vector2,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {pageRegion} from './region.js'

// A small second stream. Both meshes use one distance to the original
// page, even where a projecting face moves towards the eye. Using the
// two mesh bounds separately could leave holes between their masks.
export function patchTransition({radius,fade,loader,morph=false,centreStep},size,extent,base){
  if(![radius,fade].every(n=>Number.isFinite(n)&&n>0))throw RangeError('Invalid patch transition')
  const outer=radius+fade
  function includePage(key,band){
    // Both levels start with the same buried heights. Only collapse
    // also guarantees that an empty outer page has no fine triangles.
    const page=base.get(key)
    if(!page)return true
    if(morph&&!page.data.length)return false
    return !band||page.low===undefined||page.low<=band[1]&&page.high>=band[0]
  }
  const source=typeof loader==='function'?loader(base):loader
  const region=pageRegion({size,extent,radius:outer+size*.5,workers:1,...source,centreStep,includePage})
  const pairs=new Map()
  let blending=0,full=0,warming=0,pendingInReach=0
  let replayed=0,rebuilt=0
  function cover(meshes,value){
    if(meshes)for(const m of meshes)m.userData.coverage=value
  }
  function update(eye,pages,add,remove){
    let changed=false
    region.update(eye.x,eye.z,eye.y)
    region.flush(({key,x,z,low=-Infinity,high=Infinity,data,removed})=>{
      const id=key+' fine'
      if(removed){
        remove(id)
        pairs.delete(key)
        cover(pages.get(key),1)
      }else{
        if(morph&&data.length){
          if(data[0].replayed)replayed++
          else rebuilt++
        }
        add(id,data,morph)
        const box=new Box3(new Vector3(x*size,low,z*size),new Vector3((x+1)*size,high,(z+1)*size))
        const weights=morph?new Vector2():null
        if(weights)for(const mesh of pages.get(id))mesh.userData.patchWeights=weights
        pairs.set(key,{id,box,weight:0,weights})
      }
      changed=true
    })
    // Sample before drawing, not when the worker eventually replies.
    // Use the outer stream's height intervals. An unknown page may
    // still matter. Only matching topologies can rule out empty pages.
    pendingInReach=region.pendingWithin(eye.x,eye.z,outer,(key,d)=>{
      const page=base.get(key)
      if(morph&&page&&!page.data.length)return false
      if(page?.low===undefined)return d<outer*outer
      const dy=Math.max(0,page.low-eye.y,eye.y-page.high)
      return d+dy*dy<outer*outer
    })
    blending=full=warming=0
    for(const [key,pair] of pairs){
      const coarse=pages.get(key),fine=pages.get(pair.id)
      if(!coarse){cover(fine,0);continue}
      if(!coarse.length&&!fine.length)continue
      const goal=1-MathUtils.smoothstep(pair.box.distanceToPoint(eye),radius,outer)
      // Limit increases to an eighth per update, even if the fine
      // worker is late. On retreat always finish before eviction.
      const weight=Math.min(goal,pair.weight+1/8)
      if(weight!==pair.weight)changed=true
      pair.weights?.set(weight,pair.weight)
      pair.weight=weight
      if(weight<goal)warming++
      if(weight===1)full++
      else if(weight>0)blending++
      // The moving mesh contains both endpoints. Exactly one mesh
      // draws while its vertices return to their original locations.
      cover(fine,morph?Number(weight>0):weight)
      cover(coarse,weight===0?1:morph||weight===1?0:-weight)
    }
    return changed
  }
  return {update,get settled(){return region.settled&&!warming},
    stats:()=>({...region.stats(),radius,fade,centreStep,morph,full,blending,warming,pendingInReach,
      ...morph&&{replayed,rebuilt}}),
    dispose(){pairs.clear();region.dispose()}}
}
