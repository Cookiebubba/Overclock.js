// Procedural fill: keep a coarse authored height map for the big shapes
// and synthesise the relief it cannot hold, tile by tile, at cook time
// or at startup. Everything a sample receives is a function of its world
// position and of the coarse map there, never of its neighbours in the
// tile, so two tiles agree exactly wherever they overlap.
import {smooth,carve,benches,gullies,relief} from '../landform.js'
import {lattice,ridged} from './noise.js'

// Cubic weights along one axis of a rectilinear survey with uneven knot
// spacing. For each of `count` positions from `first` in steps of `step`
// returns four knot indices, four weights for the value and four for the
// derivative. Catmull-Rom tangents over the uneven knots keep the
// surface and its gradient continuous where a dense survey meets a
// coarse one. Positions outside the survey take its edge.
export function axis(K,first,step,count){
  const last=K.length-1,index=new Int32Array(count*4),w=new Float64Array(count*4),d=new Float64Array(count*4)
  let i=0
  for(let k=0;k<count;k++){
    const x=Math.min(K[last],Math.max(K[0],first+k*step))
    while(i<last-1&&K[i+1]<=x)i++
    while(i>0&&K[i]>x)i--
    const a=Math.max(i-1,0),c=i+1,e=Math.min(i+2,last),span=K[c]-K[i],t=(x-K[i])/span
    const h00=(2*t-3)*t*t+1,h10=((t-2)*t+1)*t,h01=(3-2*t)*t*t,h11=(t-1)*t*t
    const g00=6*t*(t-1)/span,g10=((3*t-4)*t+1)/span,g01=-g00,g11=(3*t-2)*t/span
    const p=span/(K[c]-K[a]),q=span/(K[e]-K[i]),o=k*4
    index[o]=a;index[o+1]=i;index[o+2]=c;index[o+3]=e
    w[o]=-h10*p;w[o+1]=h00-h11*q;w[o+2]=h01+h10*p;w[o+3]=h11*q
    d[o]=-g10*p;d[o+1]=g00-g11*q;d[o+2]=g01+g10*p;d[o+3]=g11*q
  }
  return {index,w,d}
}

// Sample a coarse rectilinear field {X, Z, values} (row-major,
// values[j*X.length+i]) on a tile frame. Returns the value and, when
// asked, its analytic gradient in metres per metre.
export function resample({X,Z},values,frame,gradient=true){
  const {n,step}=frame,nx=X.length
  const ax=axis(X,frame.x(0),step,n),az=axis(Z,frame.z(0),step,n)
  const h=new Float32Array(n*n),hx=gradient?new Float32Array(n*n):null,hz=gradient?new Float32Array(n*n):null
  const row=new Float64Array(4),slope=new Float64Array(4)
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const oi=i*4,oj=j*4
    for(let r=0;r<4;r++){
      const base=az.index[oj+r]*nx
      let v=0,g=0
      for(let c=0;c<4;c++){
        const s=values[base+ax.index[oi+c]]
        v+=ax.w[oi+c]*s
        g+=ax.d[oi+c]*s
      }
      row[r]=v;slope[r]=g
    }
    const o=j*n+i
    h[o]=az.w[oj]*row[0]+az.w[oj+1]*row[1]+az.w[oj+2]*row[2]+az.w[oj+3]*row[3]
    if(!gradient)continue
    hx[o]=az.w[oj]*slope[0]+az.w[oj+1]*slope[1]+az.w[oj+2]*slope[2]+az.w[oj+3]*slope[3]
    hz[o]=az.d[oj]*row[0]+az.d[oj+1]*row[1]+az.d[oj+2]*row[2]+az.d[oj+3]*row[3]
  }
  return {h,hx,hz}
}

// Steps with a ledge at every `band` metres and a face between: the
// level moves towards the nearest ledge by up to strength * band *
// sharp / 2. `sharp` (0 to 1) is the share of each band that lies flat;
// the face between steepens by 1.5 / (1 - sharp). Continuous in h.
export const ledges=(h,band,strength,phase=0,sharp=.5)=>{
  const u=(h+phase)/band,f=u-Math.floor(u)
  return strength*band*(smooth(sharp*.5,1-sharp*.5,f)-f)
}

// Build the pointwise detail for a recipe:
//   height   [from, to]     metres over which the detail fades in
//   steep    [from, to]     slope over which crags reach full strength
//   crown    [from, to]     metres over which crags reach full strength
//            whatever the slope, so a gentle summit breaks into crests
//            instead of standing as a dome (optional)
//   gullies  [[cell, depth, seed], ...]  fall-line channels, see carve()
//   ridges   [[cell, amplitude], ...]    ridged crests, see ridged()
//   rough    share of the crests kept on gentle ground
//   strata   {band, strength, dip:[x,z], warp:[cell, metres], patch:[cell, bias], sharp}
//            resistant beds standing as steps on steep ground. A second
//            set 2.6 bands thick keeps the steps from reading as evenly
//            spaced contour lines, and `patch` leaves whole faces
//            massive: beds show where a slow noise plus bias is positive.
//            With `sharp` the beds are ledges and faces (see ledges)
//            instead of a gentle wave
// Returns (x, z, height, d/dx, d/dz, weight) => new height. Weight 0
// returns the coarse height untouched.
export function sculptor(recipe){
  const {height,steep,rough=.3,strata=null,seed=1,crown=null}=recipe
  const channels=recipe.gullies??[],fields=channels.map(([,,s])=>gullies(s))
  const crest=recipe.ridges?.length?ridged(seed,recipe.ridges):null
  const warp=strata?lattice(seed+101):null,outcrop=strata?.patch?lattice(seed+211):null
  const g=[0,0],r=[0,0,0]
  return (x,z,h,hx,hz,weight)=>{
    const amount=weight*smooth(height[0],height[1],h)
    if(!(amount>0))return h
    g[0]=hx;g[1]=hz
    const cut=channels.length?carve(x,z,g,channels,fields):0
    const pitch=smooth(steep[0],steep[1],Math.hypot(g[0],g[1]))
    const bare=crown?Math.max(pitch,smooth(crown[0],crown[1],h)):pitch
    let crag=0
    if(crest)crag=crest(x,z,r)[0]*(rough+(1-rough)*bare)
    let step=0
    if(strata){
      const [cell,metres]=strata.warp
      const bed=x*strata.dip[0]+z*strata.dip[1]+metres*warp(x/cell,z/cell,r)[0]
      let show=strata.strength*bare
      if(outcrop)show*=smooth(-.2,.3,outcrop(x/strata.patch[0],z/strata.patch[0],r)[0]+strata.patch[1])
      const level=h-cut+crag
      step=strata.sharp?ledges(level,strata.band,show*.62,bed,strata.sharp)+ledges(level,strata.band*2.618,show*.38,bed*.71,strata.sharp):
        benches(level,strata.band,show*.62,bed)+benches(level,strata.band*2.618,show*.38,bed*.71)
    }
    return h+amount*(crag+step-cut)
  }
}

// Heights for one tile, border included: the coarse map resampled, then
// sculpted where `weight` (a coarse field in 0..1, or null for 1) allows.
export function fillTile(coarse,frame,recipe,sculpt=sculptor(recipe)){
  const {n}=frame,base=resample(coarse,coarse.H,frame)
  const weight=coarse.W?resample(coarse,coarse.W,frame,false).h:null
  const heights=new Float32Array(n*n)
  for(let j=0;j<n;j++){
    const z=frame.z(j)
    for(let i=0;i<n;i++){
      const o=j*n+i,w=weight?Math.min(1,Math.max(0,weight[o])):1
      heights[o]=sculpt(frame.x(i),z,base.h[o],base.hx[o],base.hz[o],w)
    }
  }
  return {heights,weight}
}

// What the surface is like at each sample of a tile, border included.
// Core samples are exact when the border is at least 8 samples: the
// widest stencil is the scree search, three steps of two samples uphill
// plus the gradient there.
//   gx, gz   gradient across one sample either side, for normals
//   slope    rise over run across two samples either side
//   hollow   positive in gullies and bowls, negative on spurs
//   scree    0..1 where debris from a steeper face uphill would rest
export function describe(frame,heights,options={}){
  const {n,step}=frame
  const X=Float64Array.from({length:n},(_,i)=>frame.x(i)),Z=Float64Array.from({length:n},(_,j)=>frame.z(j))
  const {slope,hollow,scree}=relief(X,Z,heights,{span:2*step,reach:3,...options})
  const gx=new Float32Array(n*n),gz=new Float32Array(n*n),k=.5/step
  for(let j=1;j<n-1;j++)for(let i=1;i<n-1;i++){
    const o=j*n+i
    gx[o]=(heights[o+1]-heights[o-1])*k
    gz[o]=(heights[o+n]-heights[o-n])*k
  }
  return {gx,gz,slope,hollow,scree}
}

// Gradients are stored as a signed square root so gentle ground, where
// a step in the normal shows most, gets the fine steps. A shader
// decodes with t = 2c - 1, g = t * |t| * GRADIENT_RANGE.
export const GRADIENT_RANGE=4
const pack=v=>Math.round(127.5+127.5*Math.sign(v)*Math.sqrt(Math.min(1,Math.abs(v)/GRADIENT_RANGE)))

// Shading texels for the core samples of a tile, written into a larger
// RGBA8 image of `width` by `height` at (left, top) and clipped to it:
// gradient x, gradient z, hollow about 128, scree. Shared edge samples
// are written by both neighbours with the same bytes.
export function shadingTexels(frame,surface,image,width,height,left=0,top=0,hollowGain=2.4){
  const {n,border,cells}=frame,core=cells+1
  for(let j=0;j<core&&top+j<height;j++)for(let i=0;i<core&&left+i<width;i++){
    const o=(j+border)*n+i+border,p=((top+j)*width+left+i)*4
    image[p]=pack(surface.gx[o]);image[p+1]=pack(surface.gz[o])
    image[p+2]=hollowByte(surface.hollow[o],hollowGain)
    image[p+3]=screeByte(surface.scree[o])
  }
  return image
}

// The gradient channels alone, straight from heights: what a loader
// needs to shade a cooked tile without running describe(). Writes the
// same bytes shadingTexels does for the same heights.
export function gradientTexels(frame,heights,image,width,height,left=0,top=0){
  const {n,border,cells,step}=frame,core=cells+1,k=.5/step
  for(let j=0;j<core&&top+j<height;j++)for(let i=0;i<core&&left+i<width;i++){
    const o=(j+border)*n+i+border,p=((top+j)*width+left+i)*4
    image[p]=pack((heights[o+1]-heights[o-1])*k);image[p+1]=pack((heights[o+n]-heights[o-n])*k)
  }
  return image
}

// Hollow and scree as the bytes shadingTexels writes, for a splat layer.
export const hollowByte=(hollow,gain=2.4)=>Math.round(128+127*Math.max(-1,Math.min(1,hollow*gain)))
export const screeByte=scree=>Math.round(255*scree)

// Material weights for the core samples: rock, scree, snow, forest, one
// byte each. What is left over is open ground (meadow). Rules:
//   rock    [from, to]  slope over which bare rock takes over
//   snow    {line, drift, lee:[x,z], hold:[from,to], fade}
//           line in metres; drift lowers it in hollows (metres per unit
//           hollow); lee shifts it by aspect (metres per unit gradient);
//           hold is the slope range over which snow slides off
//   forest  {line:[from,to], slope:[from,to], patch:[cell, bias], seed, snow}
//           tree line fade in metres, slope limit, clearings, and the
//           share of a stand that lying snow removes (default all)
// `weight` (per sample, border included, or null) scales forest only:
// authored ground such as streets takes no trees.
export function classify(frame,heights,surface,rules,weight=null){
  const {n,border,cells}=frame,core=cells+1,splat=new Uint8Array(core*core*4)
  const {rock,snow,forest}=rules,patch=forest?lattice(forest.seed??7):null,r=[0,0,0]
  for(let j=0;j<core;j++)for(let i=0;i<core;i++){
    const o=(j+border)*n+i+border,p=(j*core+i)*4
    const h=heights[o],gx=surface.gx[o],gz=surface.gz[o],grade=Math.hypot(gx,gz)
    const stone=smooth(rock[0],rock[1],grade),debris=surface.scree[o]*(1-stone)
    let white=0
    if(snow){
      const level=h-snow.line+surface.hollow[o]*snow.drift-(gx*snow.lee[0]+gz*snow.lee[1])
      white=smooth(-snow.fade,snow.fade,level)*(1-smooth(snow.hold[0],snow.hold[1],grade))
    }
    let wood=0
    if(forest){
      const x=frame.x(i+border),z=frame.z(j+border),[cell,bias]=forest.patch
      const stand=smooth(-.15,.25,patch(x/cell,z/cell,r)[0]+.5*patch(x/cell*2.7,z/cell*2.7,r)[0]+bias)
      wood=stand*(1-smooth(forest.line[0],forest.line[1],h))*(1-smooth(forest.slope[0],forest.slope[1],surface.slope[o]))
        *(1-debris)*(1-white*(forest.snow??1))*(weight?Math.min(1,Math.max(0,weight[o])):1)
    }
    splat[p]=Math.round(255*stone*(1-white));splat[p+1]=Math.round(255*debris*(1-white))
    splat[p+2]=Math.round(255*white);splat[p+3]=Math.round(255*wood)
  }
  return splat
}
