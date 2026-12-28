// A narrow strip follows the channel grade. Widen across the lake on
// its level reach. The terrain's depth test cuts out bays and islands.
// Return metre coordinates so another renderer or a cook can use them.
export function waterway(ground,basin,z0,z1,step=2){
  if(!Number.isSafeInteger(basin)||![z0,z1,step].every(Number.isFinite)||
    z1<=z0||step<=0||Math.ceil((z1-z0)/step)>1e6)throw RangeError('Invalid water reach')
  const {lakeWidth,lakeLength}=ground.recipe.drainage
  const rows=Math.ceil((z1-z0)/step)
  const positions=new Float32Array((rows+1)*6),indices=new Uint32Array(rows*6)
  const margin=Math.max(.6,step*.58)
  const dx=Math.max(2,lakeWidth/192),offsets=[]
  // Build the sample line once, retaining the exact additive spacing
  // when the width is not an integer multiple of the step.
  if(basin===0&&lakeWidth)for(let x=-lakeWidth*.86;x<=lakeWidth*.86;x+=dx)offsets.push(x)
  for(let i=0;i<=rows;i++){
    const z=z0+(z1-z0)*i/rows
    const q=ground.watercourse(z,basin)
    // Cover the interpolation error of the channel centre as well as
    // the margins of the bed, including the coarser distant triangles.
    let left=q.x-q.radius-margin,right=q.x+q.radius+margin
    if(offsets.length&&Math.abs(z+.56*lakeLength)<=.62*lakeLength+step*2){
      // Find the outermost water on each row, including separated bays.
      // A large square under the dry valley can win the depth test from
      // several kilometres up. Never run the lake out under the plain.
      // Only the first and last hits can extend the strip. Search in
      // from the two ends so a dry island cannot hide a second bay.
      for(let a=0;a<offsets.length;a++){
        const x=offsets[a]
        if(ground.lakeDistance(q.centre+x,z,x)>margin)continue
        left=Math.min(left,q.centre+x-dx)
        let b=offsets.length-1
        while(b>a&&ground.lakeDistance(q.centre+offsets[b],z,offsets[b])>margin)b--
        right=Math.max(right,q.centre+offsets[b]+dx)
        break
      }
    }
    positions.set([left,q.level,z,right,q.level,z],i*6)
    const k=i*2
    if(i<rows)indices.set([k,k+2,k+1,k+1,k+2,k+3],i*6)
  }
  return {positions,indices}
}
