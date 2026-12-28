// Integrate the forward lobe over a depth slice at two Gauss points.
// Use the finite source size and the footprint of a froxel to soften the
// angular peak. A point light centred on the view ray stays finite as
// the slice centre crosses it. The diffuse term has its own energy budget.
export function phaseLobe(delta,dir,length,width,spread,falloff){
  const along=dir.dot(delta).toVar()
  const across=delta.cross(dir).toVar()
  const perpendicular=across.dot(across).toVar()
  const radius2=spread.mul(.025).add(width.mul(width).mul(.139)).add(.0075)
  const sample=t=>{
    const x=along.add(length.mul(t)).toVar()
    const r2=perpendicular.add(x.mul(x)).toVar()
    const mu=x.div(r2.add(radius2).sqrt()).clamp(-1,1)
    // Henyey-Greenstein, g = .78. Only the excess over isotropic
    // illumination belongs to the narrow forward component.
    const base=mu.mul(-1.56).add(1.6084).toVar()
    const phase=base.mul(base.sqrt()).reciprocal().mul(.3916).sub(1).max(0)
    const edge=r2.mul(falloff).oneMinus().max(0)
    return phase.mul(edge.mul(edge)).div(r2.add(spread).add(.21))
  }
  return sample(-.288675135).add(sample(.288675135)).mul(.5)
}
