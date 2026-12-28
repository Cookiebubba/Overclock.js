import {bladeSettings,bladeMaterial} from './grass-material.js'
import {PATCH_FLOATS} from './pyramid.js'
import {coverDraw} from './cover-draw.js'
import {coverShape} from './cover-outline.js'
import {castShape} from './cover-cast.js'
import {COVER_FLOATS,shootCode,siteCode,shapeCode} from './cover-wgsl.js'
import * as T from "../../node_modules/three/build/three.webgpu.js"
import {windFlow,windNoise,FLUTTER} from '../render/wind.js'
import {streamedDepth} from '../render/merged-draw.js'
import {detailRadius} from '../render/detail.js'
import {previousFrame} from '../render/per-render.js'
import {wgsl,wgslFn,positionPrevious,attribute,uniform,texture,vec3,vec4,int,Fn,float,smoothstep,varyingProperty,normalize,mix,transformNormalToView} from "../../node_modules/three/build/three.tsl.js"

// Ground cover: grass, flowers, ferns and tufts standing on a streamed
// landscape, laid out by the landscape's own data. Nothing is placed by
// hand and nothing is stored: a blade is a point of a lattice over the
// world, and everything about it (where it stands in its lattice cell,
// height, lean, kind, colour) comes from a hash of the point's whole
// numbers, the ground's height tiles, the control page (which material
// lies there, and so which rule of cover) and the ground's far colour.
// The same blade is the same on every machine and in every frame.
//
// Level of detail. Lattice g has a point every spacing * 2^g metres and
// holds every other point of lattice g - 1, so a blade lives on all
// lattices up to the coarsest that has its point. How a blade looks
// depends only on what it is and how far it is from the eye: with
// distance the blades of the finer lattices sink into the ground one
// lattice after the other while those that stay grow wider, so that
// density falls by four and width doubles from one band to the next and
// nothing pops, whatever is drawn. What is drawn is only a matter of
// cost: square cells of blades chosen each frame like the ground's
// patches (a cell of lattice g wherever the eye is at least
// near * 2^(g-1) away), each inside one patch of the ground, whose two
// height tiles and morph it reads so that a blade stands on the ground
// as drawn. One instanced draw a lattice.
//
// A rule of cover, by ground material name:
//   density  0..1: the share of lattice points with a blade
//   height   [shortest, tallest] metres
//   width    metres, of a blade near the eye
//   bend     0..1: how far a blade leans under its own weight
//   tip      [r, g, b]: the tip's colour as a multiple of the ground's (the root is the ground's, darkened)
//   own      [r, g, b] and share 0..1: a colour of its own in place of the ground's
//   flowers  {share, colour: [r, g, b]}: this share of the blades are thin stems with a coloured head
//   patchy   0..1: how much the cover thins out in patches
//   growth   [poor, rich] height multipliers across patches
//   tuft     0..1: local variation in density, height and lean
//   dry      {colour: linear RGB of a mature tip, share: 0..1}
//   arch, sweep  0..1: curved leaves and shared direction of neighbouring shoots
//   thatch   0..1: fraction of bent, dry shoots close to the ground
//   tolerance 0..1: fraction of canopy shade a shoot can tolerate
//   clumpShade 0..1: shelter between shoots in a distant clump seen from above
export {COVER_FLOATS}
export const coverRule={density:1,height:[.2,.45],width:.016,bend:.5,tip:[1.55,1.5,.95],own:[.2,.3,.1],share:0,flowers:{share:0,colour:[1,.85,.2]},patchy:.5}

const fraction=x=>Number.isFinite(x)&&x>=0&&x<=1
const positive=x=>Number.isFinite(x)&&x>0
const natural=x=>Number.isFinite(x)&&x>=0
const colour=v=>v?.length===3&&Array.from(v).every(natural)

// The lattices and cells for a landscape. spacing is brought to the nearest size that divides the ground's smallest patch.
export function coverGrid(pyramid,{spacing=.0625,side=32,levels=6,cells=64}={}){
  if(!positive(spacing)||!Number.isInteger(levels)||levels<0||levels>31||
     !Number.isInteger(side)||side<2||side>128||side&(side-1))throw RangeError('Invalid cover lattice')
  const patch=cells*pyramid.cell,s0=patch/2**Math.round(Math.log2(patch/spacing)),grid=[]
  for(let g=0;g<levels;g++){
    const s=s0*2**g,size=Math.min(side*s,patch)
    if(size/s<2)break
    grid.push({s,size,n:size/s})
  }
  return {patch,s0,grid}
}

// Inverse of the held distance in cvSpot. As soon as the regular
// transition is outside the catch-up interval it is unchanged.
export const coverDistance=(d,near,detail)=>Math.max(d,detail+.5*(d-.55*near))

// No cell that selectCover puts into lattice g comes nearer to the eye than
// this. Those of the finest that hold curved blades have a slot of their own.
export const coverBegins=(g,near,curves=0,wander=0)=>Math.max(g?near*2**(g-1):0,curves?curves+wander:0)

// How much of the height of blades sinks into the ground (cvSpot, cvShrink)
// while the eye walks as far away from them as the first lattice reaches. For
// 99 of 100 blades it is less.
const SINKING=2.4

// The ground that is there nearer than `reach`, in squares as wide as the
// finest patch: their numbers, and how far each is from the eye.
export function groundWithin({origin:[ox,oz]},{patch:width},patches,count,[ex,,ez],reach){
  const out=new Map(),off=(v,e,size)=>Math.max(v-e,0,e-v-size)
  const from=(o,e)=>Math.floor((e-reach-o)/width),to=(o,e)=>Math.floor((e+reach-o)/width)
  for(let i=0;i<count;i++){
    const k=i*PATCH_FLOATS,x=patches[k],z=patches[k+1],size=patches[k+2]
    if(Math.hypot(off(x,ex,size),off(z,ez,size))>=reach)continue
    const u0=Math.round((x-ox)/width),v0=Math.round((z-oz)/width),n=Math.round(size/width)
    for(let v=Math.max(v0,from(oz,ez));v<=Math.min(v0+n-1,to(oz,ez));v++)for(let u=Math.max(u0,from(ox,ex));u<=Math.min(u0+n-1,to(ox,ex));u++){
      const far=Math.hypot(off(ox+u*width,ex,width),off(oz+v*width,ez,width))
      if(far<reach)out.set(u+v*2**26,far)
    }
  }
  return out
}

// Where the four edges of a view lie from its eye, and how much longer each is
// than what of the middle of the view it goes along with. null: they do not meet
// in the eye. planes: the four sides, left and right, then below and above.
export function viewEdges(planes){
  const [a,b,c,d]=[0,4,8,12].map(k=>planes.subarray(k,k+3)),dot=(u,v)=>u[0]*v[0]+u[1]*v[1]+u[2]*v[2]
  const edges=[[a,b],[b,a]].flatMap(([side,other])=>[c,d].map(end=>{
    const e=[side[1]*end[2]-side[2]*end[1],side[2]*end[0]-side[0]*end[2],side[0]*end[1]-side[1]*end[0]],l=Math.sign(dot(e,other))*Math.hypot(...e)
    return e.map(v=>v/l)
  })),middle=[0,1,2].map(i=>edges.reduce((n,e)=>n+e[i],0)),l=Math.hypot(...middle),longer=edges.map(e=>l/dot(e,middle))
  return longer.every(v=>v>0&&v<20)?{edges,longer}:null
}

// Chooses the cells to draw. patches: the ground's drawn patches (PATCH_FLOATS a patch, from selectPatches) and their
// lowest and highest ground (bounds: two floats a patch); bands: the ground's morph band by patch level ({x, y});
// out[g]: Float32Array for lattice g, COVER_FLOATS a cell:
//   x0, z0, spacing, lattice
//   A: atlas x, atlas y, tile x0, tile z0;  B: the same for the patch's parent tile
//   A step, B step, A base (m), B base (m)
//   A quantum, B quantum, the patch's morph band (from, to)
//   the cell's first point in whole steps of the finest lattice (x, z), points along the cell, reference radius
//   height increments per grid step on the two source tiles (m)
// Returns the number of cells of each lattice in counts. tall, pad: how far blades reach above the ground and beyond
// their cell, for culling. under {reach, key}: key becomes another one when other patches lie within reach.
export function selectCover(pyramid,lattice,view,patches,count,bounds,bands,out,counts,{near=8,levels=lattice.grid.length,cells=64,tall=2,pad=2,roll=0,budget,detail=0,wander=0,curves=0,barren=null,under=null}={}){
  const {origin,cell,levels:tiles}=pyramid,{grid,patch,s0}=lattice,G=Math.min(levels,grid.length),[ex,ey,ez]=view.eye,planes=view.planes
  counts.fill(0)
  if(budget){budget.coverMissing=0;budget.coverBare=0}
  if(under)under.key=0
  if(!G||!count)return 0
  // A second draw can refine the curves of the closest blades. Split
  // only lattice zero and allow its roots to wander across cell edges.
  const boundary=curves?curves+wander:0
  const thresholds=detail>.55*near||boundary>near?grid.map((_,g)=>{
    const d=near*2**g
    return Math.max(boundary,d<2*detail-.55*near+wander?coverDistance(d,near,detail)+wander:d)
  }):null
  const reach=thresholds?.[G-1]??near*2**(G-1),quantum=step=>tiles[Math.round(Math.log2(step/cell))].quantum
  let total=0
  const visit=(g,x0,z0,i)=>{
    const size=grid[g].size,x1=x0+size,z1=z0+size,y0=bounds[i*2],y1=bounds[i*2+1]+tall
    const dx=Math.max(x0-ex,0,ex-x1),dy=Math.max(y0-ey,0,ey-y1),dz=Math.max(z0-ez,0,ez-z1),dist=Math.sqrt(dx*dx+dy*dy+dz*dz)
    if(dist>=reach)return
    // Only a cell that can contain a folded blade needs vertical
    // clearance for a rolled edge. Root distances stay unchanged.
    const margin=dist<boundary?roll:0
    if(planes)for(let k=0;k<24;k+=4){
      const a=planes[k],b=planes[k+1],c=planes[k+2]
      if(a*(a>0?x1+pad:x0-pad)+b*(b>0?y1+margin:y0-margin)+c*(c>0?z1+pad:z0-pad)+planes[k+3]<0)return
    }
    if(g>0&&dist<(thresholds?.[g-1]??near*2**(g-1))){
      const half=grid[g-1].size
      if(half===size)return visit(g-1,x0,z0,i)
      visit(g-1,x0,z0,i);visit(g-1,x0+half,z0,i);visit(g-1,x0,z0+half,i);visit(g-1,x0+half,z0+half,i)
      return
    }
    if(barren?.test(patches,i*PATCH_FLOATS,x0,z0,size,wander)){
      if(budget)budget.coverBare++
      return
    }
    const slot=!g&&dist<boundary?grid.length:g
    const o=out[slot],n=counts[slot]
    if((n+1)*COVER_FLOATS>o.length){if(budget)budget.coverMissing++;return}
    const k=n*COVER_FLOATS,p=i*PATCH_FLOATS,band=bands[patches[p+3]]
    o[k]=x0;o[k+1]=z0;o[k+2]=grid[g].s;o[k+3]=g
    for(let j=4;j<16;j++)o[k+j]=patches[p+j]
    o[k+16]=quantum(patches[p+12]);o[k+17]=quantum(patches[p+13]);o[k+18]=band.x;o[k+19]=band.y
    o[k+20]=Math.round((x0-origin[0])/s0);o[k+21]=Math.round((z0-origin[1])/s0);o[k+22]=grid[g].n;o[k+23]=detail
    for(let j=0;j<4;j++)o[k+24+j]=patches[p+16+j]
    counts[slot]=n+1;total++
  }
  const top=G-1,size=grid[top].size
  const i0=Math.floor((ex-reach-origin[0])/size),i1=Math.floor((ex+reach-origin[0])/size),j0=Math.floor((ez-reach-origin[1])/size),j1=Math.floor((ez+reach-origin[1])/size)
  // Index only the patches in reach. Patch widths are powers of
  // two times the finest width, so all cover centres in the same
  // finest patch share their entire search.
  const layers=[],lines=[]
  // Form the centre in world coordinates before subtracting the
  // origin, as in the patch lookup even on a shifted, fractional grid.
  const centre=(o,i)=>Math.floor((o+i*size+size/2-o)/patch)
  const left=centre(origin[0],i0),right=centre(origin[0],i1)
  const lo=centre(origin[1],j0),hi=centre(origin[1],j1)
  for(let i=0;i<count;i++){
    const k=i*PATCH_FLOATS,p=patches[k+3],width=patches[k+2],span=2**p
    const x=Math.round((patches[k]-origin[0])/width),z=Math.round((patches[k+1]-origin[1])/width)
    if(x*span>right||(x+1)*span<=left||z*span>hi||(z+1)*span<=lo)continue
    // (In whatever order.)
    if(under&&Math.hypot(Math.max(patches[k]-ex,0,ex-patches[k]-width),Math.max(patches[k+1]-ez,0,ez-patches[k+1]-width))<under.reach)
      under.key=under.key+Math.imul(Math.imul(x,73856093)^Math.imul(z,19349663)^p+1,0x9e3779b1)|0
    const layer=layers[p]??={span,rows:new Map(),line:null}
    let row=layer.rows.get(z)
    if(!row){row=new Map();layer.rows.set(z,row)}
    row.set(x,i)
  }
  // Search only occupied rows, fine to coarse. Independent integer
  // axes prevent aliases even on very wide landscapes.
  let priorZ
  for(let j=j0;j<=j1;j++){
    const z0=origin[1]+j*size,z=centre(origin[1],j)
    if(priorZ!==z){
      priorZ=z
      lines.length=0
      for(const layer of layers)if(layer){
        layer.line=layer.rows.get(Math.floor(z/layer.span))
        if(layer.line)lines.push(layer)
      }
    }
    if(!lines.length)continue
    let priorX,index
    for(let i=i0;i<=i1;i++){
      const x=centre(origin[0],i)
      if(priorX!==x){
        priorX=x
        for(const layer of lines){
          index=layer.line.get(Math.floor(x/layer.span))
          if(index!==undefined)break
        }
      }
      if(index!==undefined)visit(top,origin[0]+i*size,z0,index)
    }
  }
  return total
}

// Direct path for small stands and devices without indirect support.
const blade=wgslFn(`
fn cvBlade(atlas: texture_2d<f32>, pages: texture_2d<f32>, control: texture_2d<f32>, rules: texture_2d<f32>, occupied: texture_2d<f32>, area: vec4<f32>, g: vec3<f32>,
  c0: vec4<f32>, c1: vec4<f32>, c2: vec4<f32>, c3: vec4<f32>, c4: vec4<f32>, c5: vec4<f32>, c6: vec4<f32>,
  eye: vec3<f32>, lod: vec4<f32>, wind: vec4<f32>, air: vec4<f32>, dims: vec4<f32>, more: vec4<f32>, region: vec4<f32>, folded: bool, profile: vec4<f32>, keel: f32, wear: vec4<f32>, distant: f32, lastBand: f32) -> mat4x4<f32> {
  let s = cvSite(atlas,pages,control,rules,occupied,area,g,c0,c1,c2,c3,c4,c5,c6,eye,lod,wind,air,dims,more,region,eye,lod,wind,air);
  return cvProject(s,eye,g.y,false,folded,profile,keel,wear,distant,lastBand);
}
`,[windNoise,wgsl(shootCode+siteCode+shapeCode)])

// Eight rows per ground type. Dimensions, tip, base, flower, ground,
// mature colours, growth and shape. Exclusion discs follow in the first column.
export const habitats=Object.freeze(['meadow','forest','high','shore'])

export function coverRules(names,rules,set=null,insets=[]){
  // Clump shading can share the optional tussock row after the
  // exclusion discs. Other rules need no extra texture reads.
  const clumps=names.some(name=>rules[name]?.tussock!==undefined||rules[name]?.clumpShade>0)
  const rowsCount=8+insets.length+(clumps?1:0)
  if(rowsCount>8192)throw RangeError('Too many cover exclusions')
  const data=new Float32Array(names.length*4*rowsCount)
  for(const [k,name] of names.entries()){
    const given=rules[name],r={...coverRule,...given,flowers:{...coverRule.flowers,...given?.flowers}},mean=set?.materials.find(m=>m.name===name)?.mean??r.own
    const dry=r.dry?.colour??r.own,share=r.dry?.share??0
    const growth=r.growth??[0,0],tuft=r.tuft??0,litter=r.litter??0
    const {arch=0,sweep=0,thatch=0,tolerance=0,clumpShade=0}=r
    if(![r.density,r.share,r.flowers.share,r.patchy,share,tuft,litter,arch,sweep,thatch,tolerance,clumpShade].every(fraction)||
       r.growth!=null&&(!Array.isArray(growth)||growth.length!==2||!natural(growth[0])||!positive(growth[1])||growth[0]>growth[1])||
       ![r.tip,r.own,r.flowers.colour,mean,dry].every(colour)||!positive(r.width)||!natural(r.bend)||
       r.height?.length!==2||!natural(r.height[0])||!positive(r.height[1])||r.height[1]<r.height[0])
      throw RangeError('Invalid cover rule '+name)
    if(r.tussock!==undefined){
      const t=r.tussock
      if(!t||!Number.isFinite(t.spacing)||t.spacing<.05||t.spacing>2||
        !fraction(t.spread)||!fraction(t.gapHeight))throw RangeError('Invalid tussock rule '+name)
      data.set([t.spacing,t.spread,t.gapHeight,0],((rowsCount-1)*names.length+k)*4)
    }
    if(clumpShade)data[((rowsCount-1)*names.length+k)*4+3]=clumpShade
    const rows=[[given?r.density:0,r.height[0],r.height[1],r.width],[...r.tip,r.bend],
      [...r.own,r.share],[...r.flowers.colour,r.flowers.share],[...mean,r.patchy],[...dry,share],[...growth,tuft,litter],
      [arch,sweep,thatch,tolerance]]
    for(const [j,row] of rows.entries())data.set(row,(j*names.length+k)*4)
  }
  insets.forEach(({centre,radius},i)=>data.set([...centre,radius,0],(8+i)*names.length*4))
  const t=new T.DataTexture(data,names.length,rowsCount,T.RGBAFormat,T.FloatType)
  t.minFilter=t.magFilter=T.NearestFilter
  t.needsUpdate=true
  return t
}

// Each blade has one tip. Close grass can add a centre to each row.
// rows: how many, or where they are.
function cellGeometry(n,rows,leaves,refine=false,keel=false,tips=0,collapsed=false){
  const base=Array.isArray(rows)?rows:rows===2?[0,.6]:rows===3?[0,.4,.75]:Array.from({length:rows},(_,r)=>r/rows)
  // Negative row codes tag the two extra pairs of vertices per segment.
  // Keep each original pair unchanged including the nonuniform 3-row blade.
  // At full distance fade every positive row below the first
  // knot has the same position and shading in cvProject. Keep the
  // first such row. In particular, retain the exact encoded 0.6
  // row, which can round just above the knot on a later leaf.
  const steps=collapsed?base.filter((t,i)=>i<2||t>=.6):refine?base.flatMap((t,i)=>{
    const stride=((base[i+1]??1)-t)/3
    return [t,t+stride,t+2*stride]
  }):base
  rows=steps.length
  // Code 6+t is a new centre column. It has the same float precision
  // as 4+t on the right, where it disappears at the end of refinement.
  const offsets=refine&&keel?[0,6,4]:[0,4],columns=offsets.length
  const vertices=n*n*(leaves*(rows*columns+1)+tips*3)
  const position=new Float32Array(vertices*3)
  const index=new (vertices>65535?Uint32Array:Uint16Array)(n*n*(leaves*(rows*2-1)*(columns-1)+tips)*3)
  let v=0,k=0
  for(let j=0;j<n;j++)for(let i=0;i<n;i++)for(let leaf=0;leaf<leaves;leaf++){
    const first=v/3
    for(let r=0;r<rows;r++)for(const offset of offsets){
      const code=leaf*8+steps[r]+offset
      position[v++]=i;position[v++]=refine&&r%3?-code:code;position[v++]=j
    }
    position[v++]=i;position[v++]=leaf*8+3;position[v++]=j
    for(let r=0;r<rows-1;r++)for(let q=0;q<columns-1;q++){
      const a=first+r*columns+q,b=a+columns
      index[k++]=a;index[k++]=a+1;index[k++]=b+1
      index[k++]=a;index[k++]=b+1;index[k++]=b
    }
    const end=first+rows*columns
    for(let q=0;q<columns-1;q++){
      const a=end-columns+q
      index[k++]=a;index[k++]=a+1;index[k++]=end
    }
  }
  // The first six leaf numbers are reserved for the original blades.
  // Each additional tip costs one triangle and stays at the root until
  // the nearest layers begin to thin.
  if(tips)for(let j=0;j<n;j++)for(let i=0;i<n;i++)for(let leaf=6;leaf<6+tips;leaf++){
    for(const code of [0,4,3]){
      index[k++]=v/3
      position[v++]=i;position[v++]=leaf*8+code;position[v++]=j
    }
  }
  const geometry=new T.InstancedBufferGeometry()
  geometry.setAttribute('position',new T.BufferAttribute(position,3))
  geometry.setIndex(new T.BufferAttribute(index,1))
  return geometry
}

// The cover of a landscape (made by landscape() from its `cover` option). atlas, pages, control: the landscape's atlases
// (pages and control may be null); side, cside, mside: the side of a tile in each.
// Dials: spacing (metres between blades nearest the eye), side (blades along a cell), near (first transition
// from 0.55 to 0.95 of this distance, each lattice beyond reaches twice as far), levels (lattices to draw),
// widen (how much wider a blade is from one band to the next), broad (how many times broader than its rule a blade
// is: fewer, broader blades for a weaker machine), maxCells (a lattice), translucency (0: none),
// blade: transmission filter, turn, fold, keel and veins, all 0..1.
// A positive keel adds a folded cross section inside the curve radius.
// A rule may set litter (0..1) to thin and narrow the grass under fallen leaves.
// Optional wear sets the amount of streaking and the colour of dry tips.
// trimShoots omits collapsed geometry from compact draws.
// bundle: how many shoots one instance of a view's draw is (bundleShape).
// castRows 'shown': in a map of the sun a blade has only as many rows of
// corners as its texels can show (cover-cast.js). 'all': as many as before the eye.
// reuseShoots keeps the compact lists when only wind time changes.
// reuseViews can also retain the conservative per-camera lists.
// cullBarren skips empty habitat before allocating cell slots.
// curveRadius triples the segments of very close blades inside this radius in metres.
// drawStrips: a compute shader draws all blades beyond curveRadius, where the
// card can and the view is an ordinary one (cover-raster.js). Needs shadePixels.
// distantLeaves keeps that many leaves per shoot on the far lattices.
// Leaves and segments per near shoot, number of nearest levels that
// cast shadows. Wind {direction: [x, z], strength, gusts 0..1, speed m/s, size m}.
export function groundCover({pyramid,atlas,pages,control,side,cside,mside,cells,set=null,barren=null},{rules={},spacing=.0625,side:along=32,near=16,projectedSpacing=null,levels=5,widen=1.7,broad=1,maxCells=768,translucency=.7,roughness=.8,blade:surface=null,wind={},skyView=null,mask=null,compact=false,reuseShoots=false,reuseViews=false,cullBarren=false,trimShoots=false,bundle=64,castRows='shown',shadePixels=false,cullShoots=false,cullHidden=false,drawStrips=false,cullReceivers=true,earlyDepth=false,irregularClumps=false,spreadShort=false,continuousFade=false,curveRadius=0,segments=3,leaves=1,distantLeaves=1,castLevels=0,fadeShadows=false}={}){
  if(!positive(near)||!positive(widen)||!positive(broad)||!Number.isSafeInteger(maxCells)||maxCells<1)
    throw RangeError('Invalid cover range, width or cell budget')
  if(projectedSpacing!=null&&(!positive(projectedSpacing.pixels)||!positive(projectedSpacing.maxNear)))
    throw RangeError('Invalid projected grass spacing')
  if(!Number.isInteger(leaves)||leaves<1||leaves>6||!Number.isInteger(segments)||segments<3||segments>12||!Number.isInteger(castLevels)||castLevels<0||castLevels>levels)
    throw RangeError('Invalid leaves, blade segments or shadow levels')
  if(!Number.isInteger(distantLeaves)||distantLeaves<1||distantLeaves>18)
    throw RangeError('Invalid count of distant leaves')
  if(typeof continuousFade!=='boolean')throw TypeError('Expected continuousFade to be true or false')
  if(typeof spreadShort!=='boolean')throw TypeError('Expected spreadShort to be true or false')
  if(typeof irregularClumps!=='boolean')throw TypeError('Expected irregularClumps to be true or false')
  if(!natural(curveRadius))throw RangeError('Invalid blade curve radius')
  if(typeof fadeShadows!=='boolean'||typeof compact!=='boolean'||typeof reuseShoots!=='boolean'||typeof reuseViews!=='boolean'||typeof cullBarren!=='boolean'||typeof trimShoots!=='boolean'||typeof shadePixels!=='boolean'||typeof cullShoots!=='boolean'||typeof cullHidden!=='boolean'||typeof drawStrips!=='boolean'||typeof cullReceivers!=='boolean'||typeof earlyDepth!=='boolean')throw RangeError('Invalid cover draw settings')
  const folded=surface!=null,settings=folded?bladeSettings(surface,translucency,roughness):null
  if(shadePixels&&!(compact&&cullShoots&&earlyDepth&&folded))
    throw RangeError('Grass pixel lighting needs compact blades, shoot selection and a depth pass')
  if(!Number.isInteger(bundle)||bundle<1||bundle>256)throw RangeError('Invalid number of shoots an instance')
  if(!['shown','all'].includes(castRows))throw RangeError('Expected castRows shown or all')
  if(cullHidden&&!shadePixels)throw RangeError('Hidden shoots are found in the depth of grass pixel lighting')
  if(drawStrips&&!shadePixels)throw RangeError('Grass without triangles needs grass pixel lighting')
  const keel=curveRadius?settings?.keel??0:0
  const wear=settings?.wear?vec4(...settings.wear.tip,settings.wear.amount):vec4(0)
  const fade=Math.min(.72,.48*curveRadius)
  const profile=uniform(new T.Vector4(settings?.sparseLight??0,segments,curveRadius,curveRadius+fade))
  const lattice=coverGrid(pyramid,{spacing,side:along,levels,cells}),G=lattice.grid.length
  if(G&&curveRadius>maxCells*lattice.grid[0].size)throw RangeError('Blade curve radius exceeds the cell budget')
  // A metre at distance d spans focal / d pixels on the view axis.
  // Set the first band where one lattice step fits the target.
  // All later steps double in size and end at twice the distance.
  let focal=0
  const {pixels,maxNear}=projectedSpacing??{}
  const firstBand=()=>projectedSpacing&&focal>0?
    Math.max(near,Math.min(maxNear,lattice.s0*focal/pixels)):near
  const grid=curveRadius&&G?[...lattice.grid,lattice.grid[0]]:lattice.grid
  const habitat=control&&pyramid.control.format==='habitat',recipe=habitat?pyramid.generate:null
  const skip=cullBarren&&habitat?barren:null
  const names=habitat?habitats:control?pyramid.control.materials:Object.keys(rules).slice(0,1)
  const table=coverRules(names,rules,set,recipe?.insets)
  // Largest rule, clump and flower multipliers, plus horizontal
  // reach from a gust, lattice jitter and the broadest distant strip.
  const last=Math.max(0,G-1),jitter=.9*lattice.s0*2**last+(habitat?.12:.24)
  // In the final band even the last roots shrink, but width can
  // still peak between its endpoints. Over fraction t the size
  // is at most exp(-t) for linear shrink, or 2^(-4t/3) for
  // the area rule (tangents of log(size) at zero).
  const shrinkBase=continuousFade&&last>0?2**(4/3):Math.E
  const widest=Math.max(1,widen)**last*Math.max(1,widen/shrinkBase)
  let tall=2,pad=2,roll=0
  // How far a blade of each lattice can reach from its root. Until the next
  // lattice takes over it has grown one band wider.
  const reaches=grid.map(()=>0)
  for(const name of names){
    const rule=rules[name]
    if(!rule)continue
    const flower=rule.flowers?.share>0
    const top=(rule.height??coverRule.height)[1]*(rule.growth?.[1]??(habitat?1.21:1))*1.4*(flower?1.15:1)
    const width=(rule.width??coverRule.width)*broad*(1+.415*(rule.tuft??0))
    const half=width*Math.max(.685*widest,flower?1.3**last:0)
    // Only the first band can roll an edge above or below the spine.
    if(keel)roll=Math.max(roll,width*.685*Math.max(1,widen))
    tall=Math.max(tall,top)
    pad=Math.max(pad,jitter+1.1*top+half)
    reaches.forEach((r,g)=>{
      const bands=Math.min(g,last)+1
      reaches[g]=Math.max(r,Math.hypot(1.1,1)*top+width*Math.max(.685*Math.max(1,widen)**bands,flower?1.3**bands:0))
    })
  }
  const uArea=uniform(mask?.area??new T.Vector4(0,0,0,0))
  const uRegion=uniform(recipe?new T.Vector4(recipe.datum+recipe.climate.treeLine,recipe.insets.length,recipe.seed&65535,recipe.seed>>>16):new T.Vector4(0,0,0,0))
  const uEye=uniform(new T.Vector3()),uLod=uniform(new T.Vector4(near,G,lattice.s0,widen))
  const clumps=table.image.height>8+(recipe?.insets.length??0)
  const tussocks=names.some(name=>rules[name]?.tussock!==undefined)
  const shade=Object.fromEntries(names.filter(name=>rules[name]?.clumpShade).map(name=>[name,rules[name].clumpShade]))
  const flags=(pages?1:0)+(control?2:0)+(pyramid.generate?4:0)+(habitat?8:0)
  const keepViews=reuseViews&&reuseShoots&&cullShoots&&compact
  const tallest=Math.max(0,...names.filter(name=>rules[name]&&rules[name].density!==0).map(name=>(rules[name].height??coverRule.height)[1]))
  const flow=windFlow(wind,flags+(keepViews?1024:0)+(recipe?.climate.alpine?16:0)+(clumps?32:0)+(irregularClumps?64:0)+(mask?.detail?128:0)+(spreadShort?256:0)+(continuousFade?512:0),{reach:tallest,flutter:FLUTTER.blade}),{sways}=flow
  const {wind:uWind,air:uAir}=flow
  const uDims=uniform(new T.Vector4(pyramid.tile,side,cside,mside)),uMore=uniform(new T.Vector4(pages?pyramid.colour.gutter:0,control?pyramid.control.gutter:0,control?pyramid.control.texels/pyramid.tile:0,broad))
  const vNormal=varyingProperty('vec4','cvNormal'),vColour=varyingProperty('vec4','cvColour'),vGround=varyingProperty('vec4','cvGround')
  const vFar=folded?varyingProperty('float','cvFar'):null
  const leaf={distantLeaves,normal:vNormal,colour:vColour,ground:vGround,far:vFar}
  const material=folded?bladeMaterial(settings,leaf):
    translucency>0?new T.MeshSSSNodeMaterial({roughness,metalness:0}):new T.MeshStandardNodeMaterial({roughness,metalness:0})
  material.name='ground cover'
  material.side=T.DoubleSide
  // Project the same blade one sample earlier. A cell can change its
  // instance slot every frame, so an old slot is never a motion source.
  const prior=u=>previousFrame(u.value,v=>v.copy(u.value))
  const before={eye:prior(uEye),lod:prior(uLod),...flow.before}
  // The stored shoot level has five bits. Leave every band available
  // for the camera, motion vectors and unrestricted shadows.
  const castTop=fadeShadows&&castLevels>0&&castLevels<G?castLevels-1:31
  const assign=m=>{
    vNormal.assign(m.element(int(1)));vColour.assign(m.element(int(2)));vGround.assign(m.element(int(3)))
    if(vFar)vFar.assign(m.element(int(0)).w)
    return m.element(int(0)).xyz
  }
  material.positionNode=Fn(builder=>{
    const c=k=>attribute('cv'+k,'vec4')
    const args={atlas:texture(atlas),pages:texture(pages??atlas),control:texture(control??atlas),rules:texture(table),
      occupied:texture(mask?.map??atlas),area:uArea,g:attribute('position','vec3'),
      c0:c(0),c1:c(1),c2:c(2),c3:c(3),c4:c(4),c5:c(5),c6:c(6),dims:uDims,more:uMore,region:uRegion,folded,profile,keel,wear,distant:distantLeaves}
    const shadow=builder.material.isShadowPassMaterial
    args.lastBand=shadow?castTop:31
    if(!shadow&&builder.needsPreviousData())positionPrevious.assign(blade({...args,...before}).element(int(0)).xyz)
    const now=blade({...args,eye:uEye,lod:uLod,wind:uWind,air:uAir}).toVar()
    return shadow?now.element(int(0)).xyz:assign(now)
  })()
  if(!folded){
    material.normalNode=transformNormalToView(normalize(mix(vGround.xyz,vNormal.xyz,.55)))
    const across=vGround.w.abs()
    const ridge=smoothstep(.18,.016,across).mul(.27)
    const rim=smoothstep(.69,.99,across).mul(.13)
    material.colorNode=vColour.rgb.mul(float(.94).add(ridge).add(rim))
  }
  // Three multiplies the shadow opacity by colorNode.a. The blades
  // are opaque. Do not pull every vein and rib into the shadow shader.
  const pigment=material.colorNode
  material.colorNode=Fn(builder=>builder.material.isShadowPassMaterial?vec4(1):vec4(pigment,1))()
  material.aoNode=skyView?vNormal.w.mul(skyView.pow(1.75)):vNormal.w
  if(!folded&&translucency>0){
    // Light from behind comes through, yellower: the tips more than the roots.
    material.thicknessColorNode=vColour.rgb.mul(vec3(1.15,1.25,.55)).mul(vColour.a.mul(translucency/Math.PI))
    material.thicknessDistortionNode=uniform(.3);material.thicknessAmbientNode=uniform(0);material.thicknessAttenuationNode=uniform(1)
    material.thicknessPowerNode=uniform(3);material.thicknessScaleNode=uniform(1)
  }
  const object=new T.Group(),meshes=[],out=[],buffers=[],counts=new Int32Array(grid.length)
  object.name='ground cover'
  const slotLevel=i=>i===G?0:i,wander=Math.SQRT2*jitter
  const tips=Math.max(0,distantLeaves-leaves)
  const leafCount=g=>g===0?leaves:Math.min(leaves,Math.max(g===1?2:1,distantLeaves))
  // knots: the rows of a map of the sun that needs fewer (cover-cast.js).
  const makeCell=(slot,n,knots=null)=>{
    const g=slotLevel(slot),rows=g<2?segments:2
    if(knots?.length<rows)return cellGeometry(n,knots,leafCount(g),false,false,tips)
    return cellGeometry(n,rows,leafCount(g),slot===G,keel>0,tips)
  }
  // What the two lists of a batch are made of for a shader that draws them
  // without triangles, as makeCell and `basic` below have it. The curved
  // blades have a keel and rows that slide.
  const stripsOf=slot=>{
    if(slot===G)return null
    const own={leaves:leafCount(slot),tips,rows:slot<2?segments:2}
    if(!trimShoots)return [own,null]
    return [own,!slot&&tips?{...own,tips:0}:slot===1&&segments>=4?own:null]
  }
  // How near to the eye a batch comes at the least: where its cells begin
  // (selectCover), less what a root may lie outside of its cell and a blade
  // may reach from its root.
  let shifted=0
  const apart=slot=>slot===G?0:Math.max(0,coverBegins(slot,uLod.value.x,profile.value.w,wander)-wander-reaches[slot]-shifted)
  // Compact draws instance one root at a time. Keep just that shape
  // for the batch metadata and the unculled triangle budget. Only a
  // direct draw needs all n*n copies and the per-cell attributes.
  const trianglesPerCell=[]
  function directCell(slot){
    const geometry=makeCell(slot,grid[slot].n)
    const buffer=new T.InstancedInterleavedBuffer(out[slot],COVER_FLOATS,1)
    // The selection marks the active cells. Reuse them for each
    // shadow and colour draw until the next selection.
    buffer.setUsage(T.StreamDrawUsage)
    buffers[slot]=buffer
    for(let k=0;k<COVER_FLOATS/4;k++)geometry.setAttribute('cv'+k,new T.InterleavedBufferAttribute(buffer,4,k*4))
    geometry.instanceCount=0
    return geometry
  }
  for(let slot=0;slot<grid.length;slot++){
    const g=slotLevel(slot)
    out.push(new Float32Array(maxCells*COVER_FLOATS))
    const geometry=compact?makeCell(slot,1):directCell(slot)
    geometry.instanceCount=0
    trianglesPerCell.push(geometry.index.count/3*(compact?grid[slot].n**2:1))
    const mesh=new T.Mesh(geometry,material)
    mesh.frustumCulled=false;mesh.receiveShadow=true;mesh.castShadow=g<castLevels;mesh.userData.movingShadow=g<castLevels;mesh.userData.sways=g<castLevels?sways:null;mesh.visible=false;mesh.raycast=()=>{}
    mesh.userData.leaves=leafCount(g)
    mesh.userData.tips=tips
    mesh.userData.coverOrder=slot===G?-1:g
    mesh.name=slot===G?'ground cover curves':'ground cover '+g
    object.add(mesh);meshes.push(mesh)
  }
  function expandCells(){
    if(buffers.length)return
    for(const [slot,mesh] of meshes.entries()){
      mesh.geometry.dispose()
      mesh.geometry=directCell(slot)
    }
  }
  let depth
  function directDepth(){
    if(earlyDepth&&!depth){
      depth=streamedDepth(material)
      for(const mesh of meshes)depth.attach(mesh)
    }
  }
  if(!compact)directDepth()
  const budget={coverMissing:0}
  let detail=0,cellsDrawn=0,blades=0,triangles=0,draw=null,fallback=null,host=null
  // Cells are chosen for one view, `pad` further to each side. A map of the sun
  // in which they stay serves another view (render/shadow-rest.js) as long as
  // that sees no ground on which the shadow of one that is not there could fall:
  // a root wanders out of its cell, it leans, and its shadow is as long as the
  // sun is low. And there may be no ground within reach that was not there. (A
  // patch in place of four is the same ground, a little other: that may wait.
  // Beyond the reach of then blades have hardly grown since: `eased`.)
  let seen=null,known=[]
  const under={reach:0,key:0},castReach=()=>uLod.value.x*2**(Math.min(castLevels,uLod.value.y)-1)
  sways.chosen=()=>seen
  sways.serves=(then,camera)=>{
    if(!then||!then.planes!==!seen.planes)return false
    const near=castReach()
    for(const [square,far] of seen.ground)if(far<near&&!then.ground.has(square))return false
    if(!seen.planes)return true
    const [,,,,,,,,x,y,z]=camera.matrixWorld.elements,[ex,ey,ez]=seen.eye
    const spare=Math.max(0,pad-.9*lattice.s0*2**(castLevels-1)-(habitat?.12:.24)-1.15*tallest*(.5+Math.hypot(x,z)/Math.max(1e-3,Math.abs(y))))
    const wide=Math.min(near,Math.hypot(camera.right-camera.left,camera.top-camera.bottom)/camera.zoom)
    const view=seen.view===undefined?seen.view=viewEdges(seen.planes):seen.view
    for(let k=0;k<16;k+=4){
      const [a,b,c,d]=then.planes.subarray(k,k+4),[l,m,n,o]=seen.planes.subarray(k,k+4)
      // How far what is seen now lies beyond the side of then: no further than
      // the side has turned, and no further than an edge goes. (A lens that
      // closes turns its sides, but inwards.)
      const beyond=Math.min((Math.hypot(a-l,b-m,c-n)*wide)+(l*ex+m*ey+n*ez+o)-(a*ex+b*ey+c*ez+d),
        view?view.edges.reduce((most,[x,y,z],i)=>Math.max(most,-(a*x+b*y+c*z)*wide*view.longer[i]),0)-(a*ex+b*ey+c*ez+d):Infinity)
      // `pad` lies along the ground, so a tilted side has less of it.
      if(beyond>spare*Math.hypot(a,c)+1e-9)return false
    }
    return true
  }
  // A refined cell is still a member of the finest lattice. Keep the
  // per-lattice totals comparable with an unrefined selection.
  const cellCounts=()=>{
    const totals=Array.from(counts.subarray(0,G))
    if(counts[G])totals[0]+=counts[G]
    return totals
  }
  return {object,material,lattice,records:out,counts,cellCounts,
    async prepare(renderer){
      host=renderer
      if(G&&names.some(name=>rules[name]&&rules[name].density!==0)){
        detail=detailRadius(renderer,'grass')
        if(detail>maxCells*lattice.grid[0].size)throw RangeError('Grass reference exceeds the length of a full row of cells')
      }
      if(curveRadius){
        profile.value.z=Math.max(curveRadius,detail)
        profile.value.w=profile.value.z+fade
      }
      if(!compact||draw||fallback)return
      draw=await coverDraw(renderer,{object,material,earlyDepth,reuseShoots,reuseViews:keepViews,cullShoots,cullReceivers,cullHidden,bundle,strips:drawStrips?G:0,stripsOf,apart,out,counts,grid,meshes,
        surface:shadePixels&&earlyDepth&&folded?{...leaf,settings,skyView}:null,
        geometry:(slot,knots)=>makeCell(slot,1,knots),castOf:texel=>castShape(castRows==='shown'?texel:0,tallest,segments),
        // Far lattices have a single row between root and tip (makeCell).
        shapeOf:slot=>coverShape(leafCount(slotLevel(slot)),tips,distantLeaves,slotLevel(slot)>1),
        basic:slot=>{
          if(!trimShoots)return null
          const g=slotLevel(slot)
          if(!g&&(tips||slot===G))return knots=>cellGeometry(1,knots??segments,leaves)
          // All these blades are two straight pieces, wherever the first
          // row above the root lies.
          if(g===1&&segments>=4)return knots=>cellGeometry(1,knots?.slice(0,2)??segments,leafCount(g),false,false,tips,!knots)
          return null
        },
        assign,castTop,folded,profile,keel,wear,distant:distantLeaves,atlas,pages,control,table,mask,uArea,uEye,uLod,uWind,uAir,uDims,uMore,uRegion})
      if(draw)for(const m of meshes)m.removeFromParent()
      else{fallback='Insufficient GPU limits for compaction';expandCells();directDepth()}
    },
    audit:(inspect,camera)=>draw?.audit(inspect,camera),
    release:camera=>draw?.release?.(camera),
    // After the ground's patches are chosen. bands: the ground's morph bands by patch level. time: seconds.
    // from: the eye the cells are chosen for, when it is not the view's (a test's: the picture must not depend on it).
    // Pass a new revision on each change to any input atlas. With no
    // revision, rebuild every time even if reuse was requested.
    update(view,patches,count,bounds,bands,time,from=null,revision){
      const {x:band}=uLod.value,way=Math.hypot(...uEye.value.toArray().map((v,i)=>v-view.eye[i]))
      uEye.value.set(view.eye[0],view.eye[1],view.eye[2]);flow.at(time)
      shifted=from?Math.hypot(...from.map((v,i)=>v-view.eye[i])):0
      if(from)view={...view,eye:from}
      focal=view.focal??0
      const first=firstBand()
      uLod.value.x=first;uLod.value.y=Math.min(levels,G)
      // Blades sink into the ground as the eye goes away from them, those of the
      // first lattice the fastest.
      sways.eased+=SINKING*(way/first+Math.abs(Math.log(first/band)))
      under.reach=castReach()
      cellsDrawn=selectCover(pyramid,lattice,view,patches,count,bounds,bands,out,counts,{near:first,levels,cells,budget,tall,pad,roll,detail:Math.max(detail,curveRadius),wander,curves:profile.value.w,barren:skip,under})
      seen={eye:view.eye.slice(),planes:view.planes?.slice(0,16)??null,ground:castLevels?groundWithin(pyramid,lattice,patches,count,view.eye,under.reach+lattice.patch):new Map()}
      if(detail){
        if(!levels||budget.coverMissing)throw RangeError('Grass reference incomplete. Enable cover, reduce the distance or raise maxCells')
        budget.grassDetail={distance:detail,spacing:lattice.s0,cells:cellCounts(),curveCells:counts[G]??0}
      }
      // A caller can also use the direct path before prepare().
      if(!draw)expandCells()
      blades=0;triangles=0
      for(let g=0;g<grid.length;g++){
        const n=counts[g],mesh=meshes[g]
        if(!draw){
          mesh.geometry.instanceCount=n;mesh.visible=n>0
          if(n){buffers[g].clearUpdateRanges();buffers[g].addUpdateRange(0,n*COVER_FLOATS);buffers[g].needsUpdate=true}
        }
        blades+=n*grid[g].n**2*(mesh.userData.leaves+tips);triangles+=n*trianglesPerCell[g]
      }
      // Also when no grass is in view: the ground reads the map too, and left
      // to Three all of it is sent for every change.
      if(host)mask?.upload?.(host)
      // Something else grows there, not the same a little further.
      const now=[revision,mask?.map.version,uLod.value.y,under.key]
      if(revision==null||now.some((v,i)=>v!==known[i]))sways.edition++
      known=now
      draw?.update(revision)
    },
    // Changes near, levels (up to those built) or the wind while running.
    quality(q){
      const {near:distance=near,levels:bands=levels}=q
      if(!positive(distance)||!Number.isInteger(bands)||bands<0||bands>31)throw RangeError('Invalid cover range')
      if(q.wind)flow.set(q.wind)
      near=distance;levels=bands
    },
    get reach(){
      const first=firstBand()
      return levels&&G ? coverDistance(.95*first*2**(Math.min(levels,G)-1),first,Math.max(detail,curveRadius)) : 0
    },
    stats:()=>({...budget,coverBarren:!!skip,coverNear:uLod.value.x,coverCastLevels:Math.min(castLevels,levels,G),coverFadeShadows:castTop<31&&levels>castLevels,coverPixels:pixels,coverMask:mask?.stats(),coverBlade:settings,coverKeel:keel,coverDistantLeaves:distantLeaves,coverTussocks:tussocks,coverClumpShade:shade,coverIrregular:irregularClumps,coverSpreadShort:spreadShort,coverContinuousFade:continuousFade,curveCells:counts[G]??0,coverCells:cellsDrawn,blades,coverTriangles:triangles,coverCompact:!!draw,coverDepth:!draw&&earlyDepth?object.children.reduce((n,m)=>n+(m.visible&&m.userData.depthTwin?1:0),0):0,coverFallback:fallback,...draw?.stats()}),
    dispose(){depth?.restore();draw?.dispose();for(const m of meshes)m.geometry.dispose();material.dispose();table.dispose()}
  }
}
