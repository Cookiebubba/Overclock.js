// Every piece of a sun map is a render of its own: the tile that is brought
// up to date, the strip that is new, and what moves, for three maps six to
// nine times a frame. Three walks the whole scene for each of them, although
// most of what it meets there casts no shadow, or belongs to the other half.
// Here the scene is walked once for all of them, or not at all if it knows what
// in it can be drawn (scene/roll-call.js).
//
// still, moving: what of the scene can cast a shadow, in the order Three comes
// to it. Lights are in both, because Three finds the lights of a render on the
// same walk, and so is everything whose parts only it knows itself or which
// means something to what hangs below it: levels of detail, a group with an
// order or a clipping plane, a recorded bundle, a caster with children.
// taken(object): what somebody else draws, which is in neither.
import {rollOf} from '../scene/roll-call.js'
const lists=new WeakMap()

export function sortCasters(scene,moving,taken=null){
  const still=[],live=[]
  // Returns true for what is in both with all that hangs below it.
  const sort=(o,whole)=>{
    const casts=!o.isLight&&!whole&&o.castShadow
    if(casts&&!o.children.length){
      if(!taken?.(o))(moving(o)?live:still).push(o)
      return false
    }
    if(!casts&&!whole&&!o.isLight)return false
    still.push(o);live.push(o)
    return true
  }
  const visit=o=>{
    if(o.visible===false)return
    const whole=!!(o.isLOD||o.isBundleGroup||o.isClippingGroup||o.isGroup&&o.renderOrder!==0)
    if((whole||o.isLight||o.isMesh||o.isLine||o.isPoints||o.isSprite)&&sort(o,whole))return
    for(const c of o.children)visit(c)
  }
  if(scene.visible!==false){
    const roll=rollOf(scene)
    if(roll)roll.drawn(sort)
    else for(const o of scene.children)visit(o)
  }
  return {still,moving:live}
}

// render: the number of the render whose lights need the maps. What is
// visible may be something else in the next one. last: what the one before it
// has found will do.
export function shadowCasters(scene,moving,render,taken=null,last=false){
  const kept=lists.get(scene)
  const many=taken?.many??0
  if(last&&kept?.by===moving)return kept
  if(kept&&render!=null&&kept.render===render&&kept.by===moving&&kept.many===many)return kept
  const made={render,by:moving,many,...sortCasters(scene,moving,taken)}
  lists.set(scene,made)
  return made
}
