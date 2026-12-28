import {mix,smoothstep,vec2,vec3,vec4} from "../../node_modules/three/build/three.tsl.js"
import {tilePattern} from '../render/layer-sample.js'

// Each projection keeps its own axes. A filtered normal map can retain
// a non-zero lateral mean even when the stones are smaller than a pixel.
// Remove that mean in the frame of the scan before combining the slopes.
export function stoneGrading({size,grading}){
  if(grading==null)return null
  const {coarse,from=4,full=20,relief=1,bias=[0,0],grit=null}=grading
  if(![size,coarse,from,full,relief].every(Number.isFinite)||
    size<=0||coarse<=size||from<0||full<=from||relief<0||relief>4||
    !Array.isArray(bias)||bias.length!==2||!Number.isFinite(bias[0])||
    !Number.isFinite(bias[1])||Math.hypot(...bias)>=1)throw RangeError('Invalid stone grading')
  if(grit!=null&&(!Array.isArray(grit)||grit.length!==3||
    !Array.from(grit).every(v=>Number.isFinite(v)&&v>0)))throw RangeError('Invalid grit tint')
  const [x,y]=bias
  return {coarse,from,full,relief,grit,fineBias:[x,0,y],coarseBias:[-y,0,x]}
}

// Reuse the two samples of one scan. The smaller fragments stay at
// their original size underfoot. As the geometric cobbles run out,
// larger patches of crushed stone take over in the cuts. Both sets
// of texture coordinates stay fixed on the ground throughout the walk.
export function sedimentMaterial(layer,material){
  const grade=stoneGrading(layer)
  const X=vec3(1,0,0),Z=vec3(0,0,1)
  const scale=grade?layer.size/grade.coarse:.213
  const spacing=grade?grade.coarse*.82:6.9
  function corrected(b,bias){
    return grade?vec4(b.xyz.sub(vec3(...bias)).mul(grade.relief),b.w):b
  }
  return ({p,d,up,till,fine,speck,chalk,pat,scars,stones})=>{
    const cut=smoothstep(.54,.87,up).oneMinus()
    const field=cut.mul(.43).add(fine.x).sub(speck.y.mul(.31)).sub(chalk.mul(.37))
    const block=grade?smoothstep(-.37,.06,field).mul(smoothstep(grade.from,grade.full,d)):
      smoothstep(-.18,.42,field).mul(smoothstep(1.7,12,d).mul(.84).add(.16))
    const visible=till.greaterThan(0)
    const chips=material(layer,p.xz,X,Z,pat,grade?visible.and(block.lessThan(1)):visible)
    const chunks=material(layer,vec2(p.z,p.x.negate()).mul(scale),Z,X.negate(),
      tilePattern(p.xz,spacing),visible.and(block.greaterThan(0)))
    const a=corrected(chips.b,grade?.fineBias),b=corrected(chunks.b,grade?.coarseBias)
    const relief=mix(a,b,block).add(vec4(scars.xyz.mul(cut.mul(.68).add(.22)),0))
    const colour=mix(chips.c,chunks.c,block)
    if(!grade?.grit)return {c:colour,b:relief}
    // The ground already reads fine gravel under loose debris within
    // 16 m. Modulate the open chips with this grain inside arm's reach.
    const close=smoothstep(.68,4.5,d).oneMinus()
    const tint=stones.c.mul(vec3(...grade.grit)).clamp(.27,1.84)
    return {c:colour.mul(mix(vec3(1),tint,close)),
      b:relief.add(vec4(stones.b.xyz.mul(close),0))}
  }
}
