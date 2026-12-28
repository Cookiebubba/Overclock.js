// Tile residency: which terrain tiles are in memory, which are loading
// and which to drop. One instance serves drawing and collision, so a
// tile needed by both is fetched once. The loader is injected: at run
// time it reads cooked pages (loadTile in load.js) inside the engine's
// streaming budgets; in tests it is a stub.
import {tileKey} from './tile.js'
import {selectTiles} from './quadtree.js'
import {collisionRing} from './collision.js'

// Options:
//   load(level, tx, tz)  => Promise of a decoded tile
//   ranges               metres per level for the quadtree
//   concurrency          loads in flight, default 4
//   keep                 resident tiles to hold beyond those wanted, so
//                        turning round does not refetch, default 16
//   collision            metres of level 0 ground to hold round actors
//   onLoad(tile), onDrop(tile)  for meshes, collision and GPU memory
export function terrainStream(terrain,{load,ranges,concurrency=4,keep=16,collision=0,onLoad=null,onDrop=null,bounds=null}){
  const resident=new Map(),loading=new Map(),failed=new Map()
  let wanted=new Map(),stamp=0
  const want=(level,tx,tz,distance)=>{
    const key=tileKey(level,tx,tz),old=wanted.get(key)
    if(!old||distance<old.distance)wanted.set(key,{level,tx,tz,distance})
    return key
  }
  function start(){
    const queue=[...wanted].filter(([key])=>!resident.has(key)&&!loading.has(key)&&(failed.get(key)??0)<3)
      .sort((a,b)=>a[1].distance-b[1].distance)
    for(const [key,{level,tx,tz}] of queue){
      if(loading.size>=concurrency)break
      loading.set(key,load(level,tx,tz).then(tile=>{
        loading.delete(key)
        resident.set(key,{tile,used:stamp})
        onLoad?.(tile)
      },()=>{
        // A missing page must not stall the queue behind it.
        loading.delete(key);failed.set(key,(failed.get(key)??0)+1)
      }))
    }
  }
  function evict(){
    const spare=[...resident].filter(([key])=>!wanted.has(key)).sort((a,b)=>a[1].used-b[1].used)
    while(spare.length>keep){
      const [key,{tile}]=spare.shift()
      resident.delete(key)
      onDrop?.(tile)
    }
  }
  // Call once a frame, or whenever a viewpoint has moved a few metres.
  // `eye` is the camera; `actors` are points whose ground must collide.
  // Returns what to draw now: each selected tile if it is resident, or
  // else its nearest resident ancestor, once, so a hole never opens
  // while a page is in flight. `ready` is false until nothing is missing.
  function update(eye,actors=[]){
    stamp++
    wanted=new Map()
    const selected=selectTiles(terrain,eye,{ranges,bounds})
    for(const {level,tx,tz,distance} of selected)want(level,tx,tz,distance)
    // Collision outranks drawing at the same distance: an actor must
    // never outrun its ground.
    if(collision)for(const {tx,tz} of collisionRing(terrain,actors,collision))want(0,tx,tz,-1)
    const draw=[],seen=new Set()
    let ready=true
    for(const entry of selected){
      let {level,tx,tz,quarters}=entry,key=tileKey(level,tx,tz)
      while(!resident.has(key)&&level<terrain.levels-1){
        ready=false
        level++;tx>>=1;tz>>=1;quarters=15
        key=tileKey(level,tx,tz)
      }
      const held=resident.get(key)
      if(!held){ready=false;continue}
      held.used=stamp
      if(seen.has(key))continue
      seen.add(key)
      draw.push({level,tx,tz,quarters,tile:held.tile,distance:entry.distance})
    }
    for(const key of wanted.keys()){
      const held=resident.get(key)
      if(held)held.used=stamp
    }
    start();evict()
    return {draw,ready:ready&&[...wanted.keys()].every(key=>resident.has(key))}
  }
  return {update,
    // Resolves when every load now in flight has settled.
    settled:()=>Promise.all([...loading.values()]),
    get:(level,tx,tz)=>resident.get(tileKey(level,tx,tz))?.tile??null,
    stats:()=>({resident:resident.size,loading:loading.size,wanted:wanted.size})}
}
