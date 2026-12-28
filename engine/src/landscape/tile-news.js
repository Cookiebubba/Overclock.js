import {Box3,MathUtils,Vector3} from "../../node_modules/three/build/three.webgpu.js"

// Where tiles that have just come change the ground that is drawn, as boxes
// (render/changes.js). tiles: [{L, x, z, step}], step is how far one moves the
// ground, in metres. morph(L): the distances {x, y} between which the patches
// that read tiles of that level pass over to the next coarser one.
//
// A tile that comes in time changes nothing yet, because its patches are then
// at the far end of that. Less than `least` metres do not count. After a jump
// or a fast turn the ground comes in steps of metres. What moves it by more
// than `leap` metres for every metre between there and the eye is two to three
// times what comes in on a walk.
export function tileNews(tiles,{pyramid,eye,morph,least=.01,leap=.01}){
  const boxes=[],from=new Vector3(...eye),[a,b]=pyramid.origin
  for(const {L,x,z,step} of tiles){
    if(step<least)continue
    const size=pyramid.size(L),[,,,low,high]=pyramid.entry(L,x,z),{x:near,y:far}=morph(L)
    const box=new Box3(new Vector3(a+x*size,low,b+z*size),new Vector3(a+(x+1)*size,high,b+(z+1)*size))
    const away=box.distanceToPoint(from),by=step*(1-MathUtils.smoothstep(away,near,far))
    if(by<least)continue
    if(by>leap*Math.max(away,1))box.leap=true
    boxes.push(box)
  }
  return boxes
}
