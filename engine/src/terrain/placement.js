// Placement from masks: trees, boulders and ground cover as points
// scattered where a tile's material weights allow, at cook time or at
// startup. The points go into the tile (8 bytes each, see tile.js) and
// are drawn with the engine's instancing.
//
// Seams and repeatability. Candidates sit on a world lattice of
// `spacing` metres, one jittered point per lattice cell, hashed from the
// cell's world index. A tile owns the candidates inside its half-open
// core square, so a point on a shared edge belongs to exactly one tile,
// and cooking a tile alone gives the points it has in a full cook.
// A jittered lattice keeps points at least a fraction of the spacing
// apart without a relaxation pass (compare the dart throwing it stands
// in for: Cook, "Stochastic Sampling in Computer Graphics", 1986).
import {surfaceAt} from './collision.js'

const hash=(i,j,seed)=>{
  let h=Math.imul(i,374761393)^Math.imul(j,668265263)^Math.imul(seed,2246822519)
  h=Math.imul(h^(h>>>13),1274126177)
  return (h^(h>>>16))>>>0
}

// `kinds` is [{kind, spacing, density, size:[from,to], jitter=.8,
//   limit:[from,to], seed}] where
//   kind     byte written to the placement
//   density  (weights, x, z, height) => 0..1 chance a candidate stands;
//            weights is the splat at the point as four numbers 0..1
//   size     metres; denser ground grows the larger sizes
//   limit    optional slope range (rise over run) over which the chance
//            falls to zero
// Returns [{u, v, kind, size, yaw, tone, x, y, z, metres}]: the first
// six are the stored record, the rest are for immediate use.
export function scatter(frame,heights,splat,kinds){
  const {cells,border,n,step,x0,z0,size}=frame,core=cells+1,out=[],w=[0,0,0,0]
  for(const rule of kinds){
    const {kind,spacing,density,jitter=.8,limit=null,seed=1}=rule,[small,large]=rule.size
    const i0=Math.floor(x0/spacing)-1,i1=Math.floor((x0+size)/spacing)+1
    const j0=Math.floor(z0/spacing)-1,j1=Math.floor((z0+size)/spacing)+1
    for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
      const h=hash(i,j,seed),g=hash(i,j,seed+7919)
      const x=(i+.5+((h&65535)/65536-.5)*jitter)*spacing,z=(j+.5+((h>>>16)/65536-.5)*jitter)*spacing
      const a=(x-x0)/step,b=(z-z0)/step
      if(a<0||b<0||a>=cells||b>=cells)continue
      const ci=Math.floor(a),cj=Math.floor(b),fx=a-ci,fz=b-cj
      const o=(cj+border)*n+ci+border
      const h00=heights[o],h10=heights[o+1],h01=heights[o+n],h11=heights[o+n+1]
      if(limit){
        const grade=Math.hypot(h10-h00+h11-h01,h01-h00+h11-h10)*.5/step
        if(grade>=limit[1])continue
        w[0]=1-Math.max(0,(grade-limit[0])/(limit[1]-limit[0]))
      }else w[0]=1
      const keep=w[0],p=(cj*core+ci)*4,q=p+core*4
      for(let k=0;k<4;k++)w[k]=((splat[p+k]*(1-fx)+splat[p+4+k]*fx)*(1-fz)+(splat[q+k]*(1-fx)+splat[q+4+k]*fx)*fz)/255
      const y=surfaceAt(h00,h10,h01,h11,fx,fz),chance=keep*density(w,x,z,y)
      const roll=(g&65535)/65536
      if(!(roll<chance))continue
      // The further under the threshold, the better the site: larger.
      const vigour=1-roll/chance,byte=Math.round(255*vigour)
      out.push({u:a/cells,v:b/cells,kind,size:byte,yaw:(g>>>16)&255,tone:(g>>>24)&255,
        x,y,z,metres:small+(large-small)*byte/255})
    }
  }
  return out
}

// World position and size of a stored placement, for a loader.
export function placed(frame,heights,place,[small,large]){
  const {cells,border,n,x0,z0,size}=frame
  const a=Math.min(place.u*cells,cells-1e-6),b=Math.min(place.v*cells,cells-1e-6),ci=Math.floor(a),cj=Math.floor(b)
  const o=(cj+border)*n+ci+border
  return {x:x0+place.u*size,z:z0+place.v*size,y:surfaceAt(heights[o],heights[o+1],heights[o+n],heights[o+n+1],a-ci,b-cj),
    metres:small+(large-small)*place.size/255,yaw:place.yaw/256*2*Math.PI,tone:place.tone/255}
}
