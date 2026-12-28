import {screenCoordinate,vec2} from "../../node_modules/three/build/three.tsl.js"
import {perRender} from './per-render.js'
import {lensTurn} from './history.js'

// Where one thing gives way to another, each pixel shows one of the two,
// in shares that change with the distance or the angle. Which one is decided
// by a pattern without clumps (interleaved gradient noise, Jimenez 2014).
//
// Standing still, that pattern can be found by whoever looks for it. While a
// view keeps a history of its last pictures, each of them therefore takes the
// next step of a sequence that fills the unit evenly, and the history shows
// their mean: a true fade, though one picture has only the one or the other
// in a pixel. A sun map or a view without a history stays at the first step.
//
// Both sides of one change take the same way, so that they fit together.
// Changes that have nothing to do with one another each take their own.
// (The pattern moved sideways is no other pattern, only another step of it.)
const LONG=.06711056,SHORT=.00583715
const WAYS=[[LONG,SHORT,.6180339887498949],[SHORT,LONG,.7548776662466927],[-LONG,SHORT,.5698402909980532]]
  .map(([x,y,by])=>({x,y,step:perRender(0).onRenderUpdate(({camera})=>lensTurn(camera)*by%1)}))
// A pair with its own coverage cycle supplies that offset in place of
// the lens turn. Both sides must use exactly the same offset.
export function stipple(way=0,offset){
  const {x,y,step}=WAYS[way]
  return screenCoordinate.xy.dot(vec2(x,y)).fract().mul(52.9829189).add(offset??step).fract()
}
