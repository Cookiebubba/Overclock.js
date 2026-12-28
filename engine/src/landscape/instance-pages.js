import {Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {plantPopulation} from '../plant-stand.js'
import {pageRegion} from './region.js'

// A group of nearby, randomly addressable pages using the same models.
// Placement data arrives on a worker. Publish whole cells together, with
// a spare ring outside the draw distance to cover an ordinary walk.
export function instancePages(models,{size,reach,fieldReach=0,extent,load,dispose,loadBatch,
  initialBatch,streamBatch,waits,rows,publish,...options}){
  const focus=new Vector3()
  // What can shrink away does so in the spare ring, from where it would be
  // dropped otherwise. Within its reach it would leave the far edge of a
  // field of stones bare. (Scene checker.)
  const objects=plantPopulation(models,{...options,focus,track:true,ease:reach/(reach+size)})
  // A shadow or bounce can come from outside the drawing radius.
  // Keep those placements resident without promoting visible detail.
  const radius=Math.max(reach,objects.full,objects.field?fieldReach:0)+size
  const region=pageRegion({size,radius,extent,workers:1,load,dispose,loadBatch,initialBatch,streamBatch,waits})
  const cells=new Map()
  let dirty=false,age=0
  const end=objects.shrinks?reach+size:reach
  // Returns what that changes (render/changes.js).
  function update(eye){
    const moved=!focus.equals(eye)
    focus.copy(eye)
    region.update(eye.x,eye.z)
    region.flush(p=>{
      if(p.removed){
        if(cells.delete(p.key))dirty=true
      }else if(p.data.length){
        cells.set(p.key,objects.prepare(rows(p,end)))
        dirty=true
      }
    })
    const walked=moved&&'walked'
    if(!dirty||!region.settled&&++age<12)return walked
    const news=objects.replace(cells.values())
    publish?.(region.resident)
    dirty=false
    age=0
    return news.length?news:walked
  }
  return {object:objects.group,field:objects.field,update,full:objects.full,
    get settled(){return !dirty&&region.settled&&objects.settled},
    stats:()=>({...region.stats(),...objects.stats(),radius,occupied:cells.size,
      pendingInReach:region.pendingWithin(focus.x,focus.z,Math.max(reach,objects.full)),
      eye:objects.selection(options.camera),sun:objects.selection(options.sun.shadow.camera),
      ...(options.taper?{taper:options.taper}:{}),
      ...(options.wind||options.taper?{shadows:objects.shadows(),shadowSlack:options.shadowSlack??0}:{})}),
    dispose(){objects.dispose();cells.clear();region.dispose()}}
}
