// The tile pyramid of a streamed landscape. What is drawn from it is
// chosen in patch-choice.js. Plain data and arithmetic: no GPU, no fetch.
//
// Two trees share the same squares. Height tiles hold the data
// (codec.js). Patches are what is drawn: a patch of level p is a grid
// of `cells` cells of cell * 2^p metres, so a tile of level L is one
// patch of level L + depth (depth = log2(tile / cells)), and smaller
// patches draw parts of a tile at up to one cell per node, or finer.
//
// A patch is split while its nearest point is closer than
// range * its cell size, so a cell stays about the same size on screen
// (CDLOD). Each drawn patch names two tiles: the finest resident one
// that holds it, and the one its parent patch would use; the vertex
// stage moves each vertex from the first to the second as the patch
// nears the distance where its parent takes over, so levels meet
// without a step.
import {patchHeights} from './patch-heights.js'
import {quantum} from './codec.js'
import {generator} from './generate.js'
export * from './patch-choice.js'

//
// A landscape may be generated (manifest.generate: a recipe for
// generate.js) with no files at all, or generated with a designed
// patch set into it (manifest.patch: {rect: [x0, z0, x1, z1], falloff}
// around the cooked levels): a tile wholly inside the patch is the
// cooked one, a tile outside it is generated, and a tile on its rim is
// both, mixed (PLACE_*). A made tile's base and bounds are learnt when
// it arrives.
export const PLACE_MADE=0,PLACE_MIXED=1,PLACE_COOKED=2
export function openPyramid(manifest,source){
  const {tile,cell,origin,rootLevel,finest,generate=null,patch=null}=manifest,levels={...manifest.levels}
  if(generate)for(let L=0;L<=rootLevel;L++)levels[L]??={quantum:quantum(L,cell),x0:0,z0:0,nx:0,nz:0,tiles:[]}
  const cooked=(L,x,z)=>{
    const l=levels[L]
    if(!l)return null
    const i=x-l.x0,j=z-l.z0
    return i>=0&&j>=0&&i<l.nx&&j<l.nz?l.tiles[j*l.nx+i]:null
  }
  const key=(L,x,z)=>(L*65536+z)*65536+x
  // A made tile reaches this many nodes past its edge (for its border and the gutter of its control page).
  const reach=Math.max(1,manifest.control?manifest.control.gutter*tile/manifest.control.texels+1:1)
  const place=(L,x,z)=>{
    if(!generate)return PLACE_COOKED
    if(!patch)return PLACE_MADE
    const step=cell*2**L,size=tile*step,pad=reach*step,x0=origin[0]+x*size-pad,z0=origin[1]+z*size-pad,x1=x0+size+2*pad,z1=z0+size+2*pad,[a,b,c,d]=patch.rect,f=patch.falloff
    if(x1<=a||x0>=c||z1<=b||z0>=d)return PLACE_MADE
    return x0>=a+f&&x1<=c-f&&z0>=b+f&&z1<=d-f?PLACE_COOKED:PLACE_MIXED
  }
  const maker=generate?generator(generate,source):null,made=new Map(),range=maker?.range??[0,0],unmade=[0,0,0,range[0],range[1]]
  // The lowest and highest generated ground of a square, near enough, without making its tiles: patches are chosen by
  // their distance, and a patch must not be taken for nearer than it is (a patch only eases into the next coarser level).
  const heights=maker?patchHeights(manifest,maker,key):null
  const entry=(L,x,z)=>{
    if(!generate)return cooked(L,x,z)
    if(L<0||L>rootLevel||x<0||z<0||x>>(rootLevel-L)||z>>(rootLevel-L))return null
    const where=place(L,x,z)
    if(where===PLACE_COOKED)return cooked(L,x,z)
    const c=where===PLACE_MIXED?cooked(L,x,z):unmade
    return c&&(made.get(key(L,x,z))??c)
  }
  // The tile's colour page, if the landscape was cooked with colour: [offset, length] in colour.levels[L].file.
  const colour=manifest.colour??null
  const colourEntry=(L,x,z)=>{
    const l=levels[L],c=colour?.levels[L]
    if(!l||!c)return null
    const i=x-l.x0,j=z-l.z0
    return i>=0&&j>=0&&i<l.nx&&j<l.nz?c.tiles[j*l.nx+i]:null
  }
  // The tile's control page (which ground materials lie where), likewise.
  const control=manifest.control??null
  const controlEntry=(L,x,z)=>{
    const l=levels[L],c=control?.levels?.[L]
    if(!l||!c)return null
    const i=x-l.x0,j=z-l.z0
    return i>=0&&j>=0&&i<l.nx&&j<l.nz?c.tiles[j*l.nx+i]:null
  }
  let revision=0
  return {manifest,tile,cell,origin,rootLevel,finest,levels,entry,colour,colourEntry,control,controlEntry,
    generate,patch,place,cooked,unmade,maker,span:heights?.span,knownSpan:heights?.known,noteSpan:heights?.note,spanStats:heights?.stats,
    get revision(){return revision},
    // A made tile has arrived: its base (in quanta) and its lowest and highest ground, quarters: of its four quarters
    // too (patch-heights.js).
    learn(L,x,z,base,min,max,slope,spans,quarters){
      const c=cooked(L,x,z)
      const record=[c?.[0]??0,c?.[1]??0,base,min,max]
      if(slope||quarters)record.push(slope)
      if(quarters)record.push(quarters)
      const id=key(L,x,z)
      made.set(id,record)
      revision++
      if(spans)heights?.save(id,spans)
    },
    key,
    step:L=>cell*2**L,
    size:L=>tile*cell*2**L,
    rootSize:tile*cell*2**rootLevel}
}
