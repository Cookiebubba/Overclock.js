// An oval lip of bark grows over a dead branch. Keep the response
// local to the stem, even on a thin trunk with a limb on either side.
// Use the same contact points for tessellation, depth and staining.
export function stemKnots(knots,height,spacing){
  const active=[]
  if(!Array.isArray(knots))throw RangeError('Invalid stem knots')
  for(const {centre,radius} of knots){
    if(!Array.isArray(centre)||centre.length!==3||!Array.from(centre).every(Number.isFinite)||
      !Number.isFinite(radius)||radius<=0)throw RangeError('Invalid knot contact')
    const [x,y,z]=centre
    if(y<height+5*radius&&y>-.14-5*radius)active.push({x,y,z,radius})
  }
  if(!active.length)return null
  const widths=[],offsets=[],stains=[],gains=[]
  function vertex(x,y,z){
    let step=spacing,lip=0,stain=1,gain=1
    for(const k of active){
      const r=k.radius,dx=x-k.x,dy=y-k.y,dz=z-k.z
      if(Math.abs(dy)>5*r+3*spacing)continue
      const distance=Math.sqrt(dx*dx+.55*dy*dy+dz*dz)
      if(distance>3.4*r+spacing*2)continue
      // Spend vertices on the lip. The shaft covers the middle.
      const width=Math.max(.0026,.31*r)
      step=Math.min(step,width+Math.max(0,.93*r-distance,distance-1.87*r)*.41)
      const a=dx/r,b=dy/r,c=dz/r
      const d=distance/r+.087*Math.sin(a*3.1+c*2.5+b*2.7)
      const rise=Math.max(0,1-Math.abs(d-1.41)*.72)
      const crease=Math.max(0,1-Math.abs(d-1.06)*2.21)
      const bulge=rise*rise*(3-2*rise)
      const shade=Math.max(0,1-d*.31)
      lip+=r*(bulge*(.49+.09*Math.sin(c*5+b*2-a*3))-.36*crease)
      gain=Math.min(gain,Math.min(1,.18+d*.35))
      stain=Math.min(stain,1-shade*.45-crease*.41)
    }
    widths.push(step)
    offsets.push(lip)
    gains.push(gain)
    stains.push(stain)
  }
  return {vertex,widths,offsets,gains,stains}
}
