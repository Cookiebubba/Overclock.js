// The draws of a plant, stone or log population (src/plant-stand.js) made
// from virtual geometry: the same interface as plantViews, but no lists on
// the processor. Only the finest level of each model is used; the levels
// between it and nothing come from the cook.
//
// stand(): the ordinary draws of the same plants. They begin when an earlier
// visit has not left the clusters, or not soon enough, so that a scene need
// not wait for them, and give way in one frame when they are ready. Until then
// the clusters' plants take their places out of sight, some in each frame.
// Without it the scene waits. In a game that is being played their shaders are
// made beside the frames, and they come when these are there.
//
// ease: whether they shrink away before the end of their reach, or the share
// of it at which they begin to.
import {Group} from "../../node_modules/three/build/three.webgpu.js"
import {drawMaterial,staticPosition} from '../plant-views.js'

// LATER: so long after that moment they give back what they held, which is work
// for a frame of its own.
const MOMENT=5000,LATER=1000,waits=new WeakMap()
export function virtualViews(plans,{virtual:world,stand=null,first=false,wind,full=0,includeView=null,clipRadius=0,ease=true}){
  const set=world.setOf(includeView)
  // A rule that only makes them smaller far away (motion 0) needs no rows of
  // its own, and what follows it casts its shadow like what stands still.
  const position=wind?.position??staticPosition,moves=wind?.motion>0,sway=moves?wind.sway??{slack:wind.motion}:null,sways=moves?wind.sways:null
  const materials=new Map(),placed=new Map(),cast=plans.some(p=>p.cast)
  let ready=false,failed=null,wanted=null,count=0,revision=0,early=null,former=null,late=false,relieved=false,gone=false
  // Depth, colour and shadow all take the material's own node for wind and
  // for the hand-over to a distant picture.
  function materialOf(source,mask,sky=null){
    if(!materials.has(mask))materials.set(mask,new Map())
    const looks=materials.get(mask)
    if(!looks.has(sky))looks.set(sky,new Map())
    const variants=looks.get(sky)
    if(!variants.has(source)){
      const material=drawMaterial(source,position,mask)
      if(sky)material.skyBeyond=sky
      // What stands still needs no rule of its own for where it was.
      if(!wind)material.positionNode=null
      variants.set(source,material)
    }
    return variants.get(source)
  }
  const models=[]
  // Its owner may still finish a material after asking for the draws.
  const loading=Promise.resolve().then(()=>Promise.all(plans.map(async(plan,i)=>{
    const {asset,cast,receive}=plan
    const parts=asset.levels[0].map(part=>({geometry:part.geometry,material:materialOf(part.material,asset.visibilityNode,asset.skyBeyond),
      cast:cast&&part.cast!==false,receive:receive&&part.receive!==false,wind:moves,fill:part.crown?.coverage??asset.fill}))
    const made=await world.model(parts,{sway,sways,crowd:true,tinted:!!asset.tinted,own:asset.variation?['plantVariation']:[],first,later:!!stand&&missed,rank:lod.id+i/1e2})
    // Nobody waits for it any more.
    if(gone)world.removeModel(made)
    else models[i]=made
  }))).then(()=>gone?null:world.compiled?.(models)).then(outOfSight).then(hidden=>{
    if(gone)return
    ready=true
    for(const {asset} of plans)for(const {geometry} of asset.levels.flat())world.spend(geometry)
    const given=wanted,before=early
    wanted=early=null
    for(const handles of hidden)world.unveil(handles)
    if(given)replace(...given,undefined,hidden.length>0)
    if(!before)return
    before.lod.removeFromParent()
    former=before
    setTimeout(()=>{if(former)giveBack(former);former=null},LATER)
  }).catch(e=>{failed=e;if(!e.over)console.error(e)})
  // Thousands of plants in one frame would hold it up. While the ordinary draws
  // go on, a frame takes in some of them, one kind after another. What comes and
  // goes in the meantime is made good in the frame that shows them.
  async function outOfSight(){
    const all=[],kinds=early&&wanted?newcomers(wanted[0]):[],many=kinds.map(chunks=>chunks.reduce((n,[c])=>n+c.count,0)),sum=many.reduce((s,n)=>s+n,0)
    world.expect?.(sum)
    for(let i=0;!gone&&i<kinds.length;i++)if(many[i]){
      await world.inTurn?.(many[i])
      if(!gone)all.push(place(i,kinds[i],true))
    }
    world.expect?.(-sum)
    return all
  }
  // The chunks of the cells that are not there yet, by model, each with the list
  // that takes the handles of its cell.
  function newcomers(cells){
    const came=plans.map(()=>[])
    for(const cell of cells)if(!placed.has(cell)){
      const handles=[]
      placed.set(cell,handles)
      for(const chunk of cell)came[chunk.model].push([chunk,handles])
    }
    return came
  }
  // A population hands over all of its cells every time, each a list of
  // chunks (src/placed-plants.js). One that stayed is the same object, so only
  // what came and went is written. All that came for one model goes to the world
  // together: one call for each of 8,000 cells held a frame up by 65 ms.
  // arrange(cells): the same as the ordinary draws go through them. news: where
  // that can be seen (render/changes.js). moved: something has been shown already.
  function replace(cells,arrange,news,moved=false){
    if(!ready){
      wanted=[cells,arrange]
      if(early)draw()
      if(patient()===false)begin()
      return
    }
    const stay=new Set(cells)
    for(const [cell,handles] of placed)if(!stay.has(cell)){
      for(const handle of handles)world.remove(handle)
      placed.delete(cell)
      moved=true
    }
    count=0
    for(const cell of cells)for(const chunk of cell)count+=chunk.count
    const old=placed.size
    newcomers(cells).forEach((chunks,i)=>{if(chunks.length)place(i,chunks)})
    if(placed.size>old)moved=true
    revision++
    if(moved)world.changed(false,news)
  }
  // chunks: [chunk, the handles of its cell].
  function place(i,chunks,hidden=false){
    const {asset,cast,settings}=plans[i],counts=chunks.map(([c])=>c.count),n=counts.reduce((s,m)=>s+m,0)
    const matrices=new Float32Array(n*16),reaches=new Float32Array(n),tints=asset.tinted?new Float32Array(n*3).fill(1):null,variation=asset.variation?new Float32Array(n):null
    let k=0
    for(const [chunk] of chunks){
      matrices.set(chunk.matrices,k*16)
      for(let j=0;j<chunk.count;j++)reaches[k+j]=Math.max(chunk.reaches[j],full)
      if(tints&&chunk.tints)tints.set(chunk.tints,k*3)
      if(variation&&chunk.variation)variation.set(chunk.variation,k)
      k+=chunk.count
    }
    const handles=world.place(models[i],{layered:false,matrices,counts,reaches,tints,own:variation&&[variation],full,shadow:cast,slack:settings.motion,ease:!asset.visibilityNode&&!clipRadius&&ease,set,hidden})
    chunks.forEach(([,own],j)=>own.push(handles[j]))
    return handles
  }
  function draw(){
    const [cells,arrange]=wanted,{rows,pages,kept}=arrange(cells)
    early.replace(rows,pages)
    kept()
  }
  // Also when nothing grows near the start: a scene is loading, and the shaders
  // of what comes later are built before the first picture. Begun with the first
  // plant they would be built inside the frame that shows it.
  function missed(){
    late=true
    if(!early&&!ready)begin()
  }
  // One moment for all populations of a scene, which may ask in turn. False
  // when it is over and the ordinary draws can begin.
  function patient(){
    if(!stand||early||!late&&!waits.has(world))return null
    return !late&&performance.now()-waits.get(world)<MOMENT
  }
  // A plant that its own material lights has a long shader. Made in the frame
  // that needs it, it stops that frame for up to a second, and a kind that a
  // player walks up to brings several. Beside the frames none of them waits:
  // what comes a moment later was not there before either.
  function begin(){
    relieved=true
    const own=early=stand()
    if(wanted)draw()
    if(world.standins==='at once'||!world.played?.()){lod.add(own.lod);return}
    own.shaders=world.compile(own.lod,cast).then(()=>{
      own.shaders=null
      if(early!==own)return
      lod.add(own.lod)
      world.changed()
    })
  }
  // (Not while its shaders are being made.)
  function giveBack(own){
    if(own.shaders)own.shaders.then(()=>own.dispose());else own.dispose()
  }
  function settled(){
    if(failed&&!stand)throw failed
    if(ready||!wanted)return true
    if(early)return !early.shaders
    if(!waits.has(world))waits.set(world,performance.now())
    if(patient()!==false)return false
    begin()
    return !early.shaders
  }
  function selection(camera,...more){
    if(early)return early.selection(camera,...more)
    const counts=world.view(camera)?.counts
    return {virtual:true,selected:counts?.objects??0,levels:[],...counts}
  }
  const lod=new Group()
  lod.name='Plants drawn as virtual geometry'
  return {lod,replace,selection,shadows:()=>early?.shadows()??[],release:camera=>early?.release(camera),
    // clusters: they are what is drawn. relieved: something else was before.
    get settled(){return settled()},get clusters(){return ready},get relieved(){return ready&&relieved},loading,
    stats:()=>({early:!!early,models:models.length,count,revision,clusters:models.reduce((s,m)=>s+(m?.mesh.clusters??0),0),megabytes:+(models.reduce((s,m)=>s+(m?.mesh.bytes??0),0)/2**20).toFixed(1)}),
    dispose(){
      gone=true
      early?.lod.removeFromParent()
      for(const own of [early,former])if(own)giveBack(own)
      early=former=null
      for(const handles of placed.values())for(const handle of handles)world.remove(handle)
      for(const m of models)if(m)world.removeModel(m)
      world.noSet?.(set)
      for(const looks of materials.values())for(const variants of looks.values())for(const m of variants.values())m.dispose()
      materials.clear();placed.clear()
    }}
}
