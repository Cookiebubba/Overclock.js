import {levelDue,levelOrigin} from './field-levels.js'

// A moving level reuses its overlapping probes and can sample old
// edge light on a bounce. Once no level overlaps, that edge can be
// kilometres away. Test the actual snapped cubes including a possible
// lag between levels. A step returns at the first level still in place.
export function leavesField({size,origin},centre){
  for(let l=0;l<origin.length;l++){
    const p=origin[l]
    if(!levelDue(centre,p,{size}))return false
    const next=levelOrigin(centre,l,{size,voxel:origin[0][3]})
    if(!centre.some((_,a)=>Math.abs(Math.round((next[a]-p[a])/p[3]))>=size))return false
  }
  return origin.length>0
}

// Horizontal distance to the outermost corner as a viewer walks.
// levelDue tolerates 3/4 of an eight-voxel step. Leave an extra
// voxel for splats and pad further for objects outside the field
// whose crown, bounds or distance band can still reach inside.
export function fieldRadius({fieldSize,fieldLevels,fieldVoxel},padding=0){
  const step=fieldVoxel*2**(fieldLevels-1)
  return Math.ceil(Math.SQRT2*(fieldSize/2+6+1)*step+padding)
}
