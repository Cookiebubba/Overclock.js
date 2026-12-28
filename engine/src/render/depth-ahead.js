import {renderId} from './three-adapter.js'

// How far one can see, told to whoever draws next.
//
// What is lit once a pixel is first drawn into pictures of its own: the ground
// (patch-light.js), the grass (cover-surface.js), then plants and stones
// (surface-light.js). Each has its own depth, because each light has to know which
// pixels are its own. Drawn without knowing of each other, the last works out in
// full what the others hide: moss and ledges that lie half under the ground and
// between the grass, whatever stands behind a hill.
//
//   mesh.renderOrder=HIDES                   // before all that may want to know
//   tellDepth(renderer,depthTexture)         // it has been drawn
//
//   const far=depthsSoFar(renderer,target)   // the textures, none if nobody drew
//
// They hold for the picture in which they were told and for no other, and only for a
// picture of the same size. (Lay them down with a triangle that writes its depth. A
// depth that has been copied from one texture to another is slower to draw against
// than none at all.)
//
// Whoever asks (ASKS) comes after those, and still before the ordinary things that
// have their depth drawn first (-1): distant trees, half of them behind something.
export const HIDES=-1.5,ASKS=-1.25

const told=new WeakMap()
export function tellDepth(renderer,texture){
  const picture=renderId(renderer),last=told.get(renderer)
  if(last?.picture===picture)last.textures.add(texture)
  else told.set(renderer,{picture,textures:new Set([texture])})
}
export function depthsSoFar(renderer,{width,height}){
  const last=told.get(renderer)
  return last?.picture===renderId(renderer)?[...last.textures].filter(({image})=>image.width===width&&image.height===height):[]
}
