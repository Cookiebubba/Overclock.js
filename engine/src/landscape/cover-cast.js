// How many rows of corners a blade needs in a map of the sun. A blade is a
// curve, and n straight pieces leave it by up to BEND*height/(8*n*n). Once
// that is less than half a texel, more rows change nothing that the map can
// show. A map of 96 m at 4096 texels held 15 triangles of grass for every
// texel they covered.
// BEND: how fast the middle line of a usual blade turns, for a height of one.
const BEND=1.2

// Where the corners lie then. Straight pieces cut a curve short and so cover
// less, which a slightly wider blade makes up for: close by, and among the
// far cells, whose blades have two pieces from the start (cvProject). Set by
// counting the texels that the grass covers in the maps of four views.
const all=Object.freeze({knots:null,wider:[1,1]})
const shapes=[all,{knots:[0],wider:[1.8,1.45]},{knots:[0,.5],wider:[1.11,1]},{knots:[0,.35,.68],wider:[1.035,1]}].map(Object.freeze)

// For comparing: off, or always this many rows.
export const casting={on:true,rows:0}

// texel: metres. tallest: the tallest usual blade. rows: how many it has
// before the eye. The same answer is the same object.
export function castShape(texel,tallest,rows){
  if(!casting.on||!(texel>0))return all
  const n=casting.rows||Math.max(1,Math.ceil(Math.sqrt(BEND*tallest/(4*texel))))
  return n<rows&&shapes[n]||all
}
