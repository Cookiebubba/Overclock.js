import {lineUp} from '../render/three-adapter.js'

export function handOver(build,{compile=null,dispose=null,onReady=null,now=()=>performance.now()}={}){
  const start=now()
  let pending=null
  const state={phase:'cooking',progress:{done:0,total:0,triangles:0,of:0},cookMs:0,compileMs:0,readyMs:0,built:null,error:null,
    get share(){return state.phase==='ready'?1:state.progress.of?state.progress.triangles/state.progress.of:0},
    take(){const b=pending;pending=null;return b},
    cancel(){
      if(state.phase==='ready'||state.phase==='failed'||state.phase==='cancelled')return false
      state.phase='cancelled'
      return true
    }}
  const dropped=built=>{if(state.phase!=='cancelled')return false;if(built!=null)dispose?.(built);return true}
  state.ready=(async()=>{
    const built=await build(p=>{if(state.phase==='cooking')Object.assign(state.progress,p)})
    state.cookMs=now()-start
    if(dropped(built))return null
    if(compile&&built!=null){
      state.phase='compiling'
      const t=now()
      await compile(built)
      state.compileMs=now()-t
      if(dropped(built))return null
    }
    state.built=pending=built
    state.readyMs=now()-start
    state.phase='ready'
    onReady?.(built,state)
    return built
  })().catch(error=>{
    state.phase='failed'
    state.error=error
    throw error
  })
  // A host that only polls `phase` must not get an unhandled rejection.
  state.ready.catch(()=>{})
  return state
}

// Compile the pipelines of cluster objects that are not in the scene yet,
// with the scene's lights and fog: `group` is what a dagFrom* builder
// returned as .group, `scene` the scene it will be added to.
export async function compileGroup(renderer,group,camera,scene){
  if(!group)return
  lineUp(renderer)
  return renderer.compileAsync(group,camera,scene)
}
