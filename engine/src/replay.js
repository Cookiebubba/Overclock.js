// A reservation owns its meshes through multiple activations. The active
// lists remain the source of truth for admission, eviction and rendering.
// A pointer to an old reservation can never release a newer caller's object.
const empty=Object.freeze({})
let sequence=0
const token=()=>-(sequence=sequence%0xffffff+1)
function copy(target,value){
  return value.isVector3?target.copy(value):target.fromArray(value)
}

export function velocities(d){
  let seed=d.seed
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
  for(const v of d.velocities)v.set(random()-.5,random()-.35,random()-.5)
    .multiplyScalar(4).addScaledVector(d.axis,random()*3).multiplyScalar(d.scale*d.def.speed)
}
function sample(burst,patch,restart){
  const d=burst.userData
  if(patch.pos)copy(burst.position,patch.pos)
  if(patch.from===null)d.from=null
  else if(patch.from)d.from=copy(d.origin,patch.from)
  if(patch.dir)copy(d.axis,patch.dir).normalize()
  if(patch.color!==undefined)burst.material.color.set(patch.color)
  if(patch.life!==undefined)d.life=patch.life
  if(patch.scale!==undefined)d.scale=patch.scale
  if(restart||patch.seed!==undefined&&d.seed!==patch.seed)d.replayId=token()
  if(patch.seed!==undefined)d.seed=patch.seed
  if(patch.dir||patch.scale!==undefined||patch.seed!==undefined){
    // Regenerate in place for CPU fallback. Match the ordinary spawn order.
    velocities(d)
  }
}

// Registering a new slot does not consume the live budget. Holds no geometry
// pool beyond the preset limit. Destruction remains explicit and idempotent.
export function reservations(admit){
  const entries=new Map(),sizes=new Map()
  function create(object,group,limit,mark,lights=[],child){
    const d=object.userData
    const projector=d.projector
    let disposed=false
    const updateMark={pos:object.position,normal:undefined,color:undefined}
    function release(){
      if(disposed)return false
      const active=object.parent===group
      object.removeFromParent()
      projector?.mesh.removeFromParent()
      for(const light of lights)light.remove()
      child?.release()
      return active
    }
    function dispose(){
      if(disposed)return false
      release()
      disposed=true
      child?.dispose()
      projector?.dispose()
      object.material.dispose()
      object.dispose?.()
      entries.delete(object)
      sizes.set(group,sizes.get(group)-1)
      return true
    }
    const slot={object,release,dispose,get active(){return object.parent===group},
      seek(seconds,patch=empty){
        if(disposed)return false
        if(!Number.isFinite(seconds)||!patch||typeof patch!=='object')throw TypeError('Expected a finite effect age and optional patch')
        if(patch.seed!==undefined&&!Number.isFinite(patch.seed))throw TypeError('Expected a finite seed')
        const life=patch.life===undefined?d.life:patch.life
        if(typeof life!=='number'||!(life>0))throw RangeError('Expected positive life')
        if(seconds<0||seconds>=life){release();return false}
        const restart=!slot.active||seconds<d.time||seconds-d.time>=.2
        if(!slot.active){
          admit(group,limit)
          group.add(object)
          if(projector)projector.scene.add(projector.mesh)
        }
        if(mark){
          if(patch.seed!==undefined&&patch.rotation===undefined)d.rotation=patch.seed*2.399963229728653
          object.update(patch)
        }else{
          sample(object,patch,restart)
          for(let i=0;i<lights.length;i++){
            const light=lights[i],def=d.def.lights[i]
            const pos=def.at==='from'?d.from:object.position
            if(pos){
              light.pos.copy(pos)
              if(def.color===undefined)light.color.copy(object.material.color)
              light.life=def.life??d.life
              light.seek(seconds)
            }else light.remove()
          }
          if(child){
            if(patch.normal)updateMark.normal=patch.normal
            if(d.def.decal.color===undefined)updateMark.color=object.material.color
            child.seek(seconds,updateMark)
          }
        }
        d.time=seconds
        return true
      }
    }
    entries.set(object,slot)
    sizes.set(group,(sizes.get(group)??0)+1)
    if(sizes.get(group)>limit){
      dispose()
      throw RangeError('Effect reservation budget exceeded')
    }
    d.manualClock=true
    return slot
  }
  function* projectors(){
    for(const o of entries.keys())if(o.userData.projector)yield o.userData.projector.mesh
  }
  return {create,projectors,get:o=>entries.get(o),dispose(){for(const slot of entries.values())slot.dispose()}}
}
