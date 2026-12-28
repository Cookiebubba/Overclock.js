// Which tiles to draw, and at which level, for a viewpoint: the
// selection of CDLOD (Strugar, "Continuous Distance-Dependent Level of
// Detail for Rendering Heightmaps", 2009, cited from memory). Level L is
// used out to ranges[L] metres. A tile inside its own range but with
// part of its ground beyond the finer range draws those quarters itself,
// so the cover is exact and neighbouring tiles differ by one level at
// most when each range is at least twice the one before plus a tile
// diagonal. Pure arithmetic: the same call serves drawing, streaming
// and tests.
import {tilesAt} from './tile.js'

// Ranges that hold a level's samples near a constant size on screen:
// level 0 out to `near` metres, each level twice as far.
export const lodRanges=(terrain,near)=>Array.from({length:terrain.levels},(_,l)=>near*2**l)

// Morph window for a level: a vertex shader moves odd vertices onto the
// line between their even neighbours as distance runs from start to
// end, which is exactly the parent tile's surface (parentTile keeps
// every other sample), so a level change never pops.
export const morphRange=(ranges,level,zone=.3)=>{
  const end=ranges[level],start=level?ranges[level-1]:0
  return [end-(end-start)*zone,end]
}

// Distance from the viewpoint to a tile's box. The viewpoint is a point
// [x, y, z] or a box [x0, y0, z0, x1, y1, z1]: everywhere an eye can be,
// for a selection that is made once and kept (a bounded play area seen
// from inside, or a streaming ring around a group of players).
const boxDistance=(eye,x0,z0,size,low,high)=>{
  const box=eye.length>3,ex=box?eye[3]:eye[0],ey=box?eye[4]:eye[1],ez=box?eye[5]:eye[2]
  const dx=Math.max(x0-ex,0,eye[0]-x0-size),dz=Math.max(z0-ez,0,eye[2]-z0-size)
  const dy=Math.max(low-ey,0,eye[1]-high)
  return Math.hypot(dx,dy,dz)
}

// Returns [{level, tx, tz, quarters, distance}] sorted near to far.
// `quarters` is a bit mask of the quarters this tile draws (1 north-west
// at low x and z, 2 north-east, 4 south-west, 8 south-east; 15 is the
// whole tile). Options:
//   ranges   metres per level, see lodRanges
//   bounds   (level, tx, tz) => [low, high] heights, default the terrain's
//   visible  (x0, z0, size, low, high) => boolean, for frustum culling
export function selectTiles(terrain,eye,{ranges,bounds=null,visible=null}){
  const out=[],top=terrain.levels-1,{cells,cell,origin}=terrain
  const far=ranges[top]
  function visit(level,tx,tz){
    const size=cells*cell*2**level,x0=origin[0]+tx*size,z0=origin[1]+tz*size
    const [low,high]=bounds?.(level,tx,tz)??terrain.height
    const distance=boxDistance(eye,x0,z0,size,low,high)
    if(distance>ranges[level]&&level<top||distance>far)return false
    if(visible&&!visible(x0,z0,size,low,high))return true
    if(level===0||distance>ranges[level-1]){
      out.push({level,tx,tz,quarters:15,distance})
      return true
    }
    const [nx,nz]=tilesAt(terrain,level-1)
    let quarters=0
    for(let q=0;q<4;q++){
      const cx=tx*2+(q&1),cz=tz*2+(q>>1)
      // A quarter with no child tile at the rim of the terrain is empty.
      if(cx>=nx||cz>=nz)continue
      if(!visit(level-1,cx,cz))quarters|=1<<q
    }
    if(quarters)out.push({level,tx,tz,quarters,distance})
    return true
  }
  const [nx,nz]=tilesAt(terrain,top)
  for(let tz=0;tz<nz;tz++)for(let tx=0;tx<nx;tx++)visit(top,tx,tz)
  return out.sort((a,b)=>a.distance-b.distance)
}
