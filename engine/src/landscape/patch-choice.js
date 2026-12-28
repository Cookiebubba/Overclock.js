// Which patches of a landscape are drawn for an eye, and from which tiles
// (pyramid.js). Plain data and arithmetic: no GPU, no fetch.
import {skyline} from './terrain-horizon.js'

// How far out each level of patch is drawn: D[p] is the distance inside
// which a patch of level p is split into four of level p - 1. This is
// where the resolution of a landscape is chosen:
//   range   metres of distance per metre of cell (a cell of c metres is
//           split inside range * c): the screen-space dial
//   finest  no cell and no height sample smaller than this, in metres
//   bands   [[distance, cell], ...]: beyond a distance, no cell smaller
//           than a size (a game's own caps for a distance band)
//   detail  metres kept at level zero for a reference (before the
//           first morph, with a cell of room for the last triangle)
// Each level is then pushed out far enough beyond the one below for a
// patch to finish morphing before its neighbour is a level coarser.
export const MORPH_END=.95,MORPH_ROOM=.8,NEIGHBOUR=1.5
export function splitDistances(pyramid,{range,cells=64,finest=0,bands=[],detail=0}){
  const {cell,tile,rootLevel}=pyramid,top=rootLevel+Math.log2(tile/cells),D=new Float64Array(top+2)
  for(let p=1;p<=top;p++){
    const child=cell*2**(p-1)
    let d=child<finest?0:range*child*2
    for(const [from,size] of bands)if(child<size)d=Math.min(d,from)
    if(p===1&&detail>0)d=Math.max(d,(detail+Math.SQRT2*cell)/.7,NEIGHBOUR*cells*cell/MORPH_ROOM)
    if(D[p-1]>0)d=Math.max(d,(D[p-1]+NEIGHBOUR*cells*child)/MORPH_ROOM)
    D[p]=d
  }
  D[top+1]=1e12
  return D
}
// Where a patch of level p starts and ends its morph to level p + 1.
export const morphBand=(pyramid,D,p,cells=64)=>[Math.max(.7*D[p+1],D[p]+NEIGHBOUR*cells*pyramid.cell*2**p),MORPH_END*D[p+1]]

export const PATCH_FLOATS=20
// Return the selected patch containing this ground point, with a
// consistent owner on a shared edge. Its source can be coarser than
// its mesh until the terrain worker catches up.
export function patchAt(patches,x,z){
  for(let i=0;i<patches.length;i+=PATCH_FLOATS){
    const u=x-patches[i],v=z-patches[i+1],size=patches[i+2]
    if(u>=0&&v>=0&&u<size&&v<size)return i
  }
  return -1
}

// The six planes of a view-projection matrix (column-major, WebGPU
// depth 0..1), normalised, for selectPatches.
export function frustumPlanes(m,out=new Float64Array(24)){
  const row=i=>[m[i],m[i+4],m[i+8],m[i+12]],r0=row(0),r1=row(1),r2=row(2),r3=row(3)
  const set=(k,a)=>{const l=Math.hypot(a[0],a[1],a[2])||1;for(let i=0;i<4;i++)out[k*4+i]=a[i]/l}
  set(0,r3.map((v,i)=>v+r0[i]));set(1,r3.map((v,i)=>v-r0[i]))
  set(2,r3.map((v,i)=>v+r1[i]));set(3,r3.map((v,i)=>v-r1[i]))
  set(4,r2);set(5,r3.map((v,i)=>v-r2[i]))
  return out
}

// Chooses the patches to draw. view: {eye:[x,y,z], planes (six planes
// as a, b, c, d with a point inside when ax + by + cz + d >= 0, or
// null), range (metres of distance per metre of cell) or split (from
// splitDistances)}. coarsen: levels by which the tiles read are coarser
// than four nodes a cell; minTile: the finest tile level read. stream answers
// slot(L, x, z) (the tile's place in the atlas, or -1) and takes
// want(L, x, z, distance). Writes PATCH_FLOATS floats a patch into out:
//   x0, z0, size, level,
//   A: atlas x, atlas y, tile x0, tile z0,
//   B: the same for the parent's tile,
//   A step, B step, A base (m), B base (m)
//   A and B height increments per grid step in X and Z (m)
// and returns the number of patches. heights: if given, takes each
// patch's estimated low and high ground (two floats a patch). extents
// instead takes the conservative range from BOTH resolved tiles for
// clipping the grid actually drawn while data streams. includeRadius
// keeps nearby ground behind the eye. retain(x0,y0,z0,x1,y1,z1) can
// also keep a patch for a second view, e.g. sunlight. occlusionBeyond
// can reject hidden ground outside both radii on a continuous surface
// viewed from above with perspective (terrain-horizon.js). unseen: if
// given with it, takes a byte a patch, 1 where the eye cannot see any of
// a patch that is chosen all the same: it may still throw a shadow, but
// a view from this eye need not draw it. If provided, budget records
// patches coarsened or dropped because out was too small.
//
// Of generated ground it takes 81 heights to know how low and high it
// lies in a square, for every square once: half a millisecond, and a
// zoom or a jump looks at dozens or hundreds of new ones in a frame.
// ask(places, give), if there is one, has that done elsewhere: places is
// x0, z0 and size of each new square, and give(bounds, first) takes the
// lowest and highest ground of those from the first on, all at once or
// in parts, whenever they are there. Until then a square counts as
// reaching from the lowest to the highest ground of the one it is a
// quarter of. So it may be drawn where it could have been left out, or
// too fine for a moment, but never too coarse and never missing.
// budget.boundsAwaited: how many squares looked at in this choice still wait.
//
// The squares looked at, the ground in them and the tiles they were drawn
// from last are remembered from one choice to the next (chooser). An eye
// that has moved a little then costs a walk over rows of numbers.
export function selectPatches(pyramid,view,stream,out,{cells=64,...options}={}){
  let sizes=choosers.get(pyramid)
  if(!sizes)choosers.set(pyramid,sizes=new Map())
  let choose=sizes.get(cells)
  if(!choose)sizes.set(cells,choose=chooser(pyramid,cells))
  return choose(view,stream,out,options)
}
const choosers=new WeakMap()

// What a square is in the present choice, if it is not one of the patches: split into its four, or not drawn at all.
const SPLIT=-1,OUT=-2
// Its lowest and highest ground are asked for.
const WAITS=3
// How many squares are remembered. An eye that has crossed that much country starts again.
const MOST=65536
// A tile in the table: atlas x and y, x0, z0, step, base, the lowest ground of all of it and of its four quarters, the
// highest likewise, height a step in x and in z, level.
const TILE=19,LOW=6,HIGH=11
const grown=(rows,length)=>{const more=new rows.constructor(length);more.set(rows);return more}

function chooser(pyramid,cells){
  const {tile,cell,origin,rootLevel,entry,levels}=pyramid,depth=Math.log2(tile/cells),top=rootLevel+depth,side=tile+1
  const widths=Float64Array.from({length:top+1},(_,p)=>cells*cell*2**p),[ox,oz]=origin
  // The squares: level, place, the first of its four (0: not looked at yet), its lowest and highest ground (known:
  // 0 not worked out yet, 1 yes, 2 there is no ground, 3 asked for), what it is in this choice, and the finest tile it asks for
  // with the slot that tile was found in.
  let room=0,squares=0,level,px,pz,first,low,high,known,part,slot,asked
  // How often the list was begun anew: an answer about a square of the former one is of no use.
  let era=0
  function start(){
    room=4096;squares=1;era++
    level=new Uint8Array(room);px=new Int32Array(room);pz=new Int32Array(room);first=new Int32Array(room)
    low=new Float64Array(room);high=new Float64Array(room);known=new Uint8Array(room)
    part=new Int32Array(room);slot=new Int32Array(room);asked=new Float64Array(room)
    level[0]=top;slot[0]=-1
  }
  function four(i){
    const c=squares,p=level[i]-1,x=px[i]*2,z=pz[i]*2
    if(c+4>room){
      room*=2
      level=grown(level,room);px=grown(px,room);pz=grown(pz,room);first=grown(first,room)
      low=grown(low,room);high=grown(high,room);known=grown(known,room)
      part=grown(part,room);slot=grown(slot,room);asked=grown(asked,room)
    }
    for(let k=0;k<4;k++){level[c+k]=p;px[c+k]=x+(k&1);pz[c+k]=z+(k>>1);slot[c+k]=-1}
    squares+=4
    return first[i]=c
  }

  // The finest tile in the manifest that holds the patch, for bounds.
  // g: the bounds of the generated ground there, if somebody else has worked them out.
  function bounds(p,x,z,g){
    if(!pyramid.generate){
      for(let d=Math.max(p-depth,0);d<=rootLevel;d++){const s=d-p+depth,e=entry(d,x>>s,z>>s);if(e)return e}
      return null
    }
    const size=widths[p],x0=ox+x*size,z0=oz+z*size,r=pyramid.patch?.rect
    g??=pyramid.span(x0,z0,size,pyramid.key(p,x,z))
    if(!r||x0>=r[2]||x0+size<=r[0]||z0>=r[3]||z0+size<=r[1])return g
    let c=null
    for(let d=Math.max(p-depth,0);d<=rootLevel&&!c;d++){const s=d-p+depth;c=pyramid.cooked(d,x>>s,z>>s)}
    if(!c)return g
    const f=pyramid.patch.falloff
    return x0>=r[0]+f&&x0+size<=r[2]-f&&z0>=r[1]+f&&z0+size<=r[3]-f?c:[0,0,0,Math.min(c[3],g[3]),Math.max(c[4],g[4])]
  }
  function look(i,g){
    const e=bounds(level[i],px[i],pz[i],g)
    if(e){low[i]=e[3];high[i]=e[4]}
    return known[i]=e?1:2
  }
  // The same, but what would have to be worked out is asked for.
  let ask=null,news=[],waits=0
  function inquire(i){
    const p=level[i],size=widths[p],g=pyramid.knownSpan(ox+px[i]*size,oz+pz[i]*size,size,pyramid.key(p,px[i],pz[i]))
    if(g)return look(i,g)
    news.push(i)
    if(!i){
      // The root is not a part of anything. No ground is outside of what the recipe allows, or a designed place in it has.
      const [lo,hi]=pyramid.maker.range,c=pyramid.cooked(rootLevel,0,0)
      low[0]=Math.min(lo,c?.[3]??lo);high[0]=Math.max(hi,c?.[4]??hi)
    }
    return known[i]=WAITS
  }
  function send(){
    const mine=news,age=era,places=new Float64Array(mine.length*3)
    news=[]
    for(const [k,i] of mine.entries()){
      const size=widths[level[i]]
      places[k*3]=ox+px[i]*size;places[k*3+1]=oz+pz[i]*size;places[k*3+2]=size
    }
    ask(places,(bounds,at=0)=>{
      if(age===era)for(let k=0;k*2<bounds.length;k++){
        const i=mine[at+k]
        look(i,pyramid.noteSpan(pyramid.key(level[i],px[i],pz[i]),bounds[k*2],bounds[k*2+1]))
      }
    })
  }

  // The tiles in the table. A stream that shows which tile lies in which slot (held, stream.js) has its rows by
  // slot, and they stay as long as the tile does. With any other stream a row is written for every question.
  let rows=new Float64Array(0),own=0,revision=0
  let keys,entries,tiers,read
  function empty(slots){
    slot.fill(-1)
    keys=new Float64Array(slots).fill(-1);entries=new Array(slots).fill(null);tiers=new Uint8Array(slots);read=new Int32Array(slots)
  }
  function row(o,at,d,tx,tz,e){
    if((o+1)*TILE>rows.length)rows=grown(rows,Math.max((o+1)*TILE,rows.length*2))
    const k=o*TILE,size=tile*cell*2**d,q=levels[d].quantum,quarters=e[6]
    rows[k]=(at%cols)*side;rows[k+1]=Math.floor(at/cols)*side
    rows[k+2]=ox+tx*size;rows[k+3]=oz+tz*size
    rows[k+4]=cell*2**d;rows[k+5]=e[2]*q
    rows[k+LOW]=e[3]-q;rows[k+HIGH]=e[4]+q
    for(let j=0;j<4;j++){
      rows[k+LOW+1+j]=quarters?quarters[j]-q:rows[k+LOW]
      rows[k+HIGH+1+j]=quarters?quarters[4+j]+q:rows[k+HIGH]
    }
    rows[k+16]=(e[5]?.[0]??0)*q;rows[k+17]=(e[5]?.[1]??0)*q
    rows[k+18]=d
    return o
  }
  // Which of the five in LOW and HIGH holds for a square of ground in this tile.
  function within(o,p,x,z){
    const s=rows[o*TILE+18]-p+depth
    return s<1?0:1+(x>>(s-1)&1)+2*(z>>(s-1)&1)
  }
  function slotRow(at,d,tx,tz,key,e){
    if(keys[at]!==key||entries[at]!==e){row(at,at,d,tx,tz,e);keys[at]=key;entries[at]=e;tiers[at]=d}
    read[at]=revision
    return at
  }
  // The row of the finest tile there that holds a square, or -1. Asks for every finer one.
  // Both endpoints of a morph contribute to one gap per drawn patch.
  // A missing manifest entry is intentional. Count only tiles still loading.
  let gap=0
  function find(i,dist){
    const p=level[i],x=px[i],z=pz[i]
    let wanted=-1
    for(let d=finer(p);d<=rootLevel;d++){
      const s=d-p+depth,tx=x>>s,tz=z>>s,e=entry(d,tx,tz)
      if(!e)continue
      stream.want(d,tx,tz,dist)
      const at=stream.slot(d,tx,tz)
      if(at<0){if(wanted<0)wanted=d;gap=Math.max(gap,1);continue}
      if(wanted>=0&&d-wanted>=2)gap=2
      if(!held)return row(own++,at,d,tx,tz,e)
      const key=pyramid.key(d,tx,tz)
      if(wanted<0){slot[i]=at;asked[i]=key}
      return slotRow(at,d,tx,tz,key,e)
    }
    return -1
  }
  function tileOf(i,dist){
    const at=slot[i],key=asked[i]
    // Another tile may have lain in the slot in between, and left its row there.
    if(!held||at<0||held.keys[at]!==key||keys[at]!==key)return find(i,dist)
    held.last[at]=held.frame
    // Something has been learnt about some tile since this row was last compared.
    if(read[at]!==revision){
      const d=tiers[at],s=d-level[i]+depth,tx=px[i]>>s,tz=pz[i]>>s
      return slotRow(at,d,tx,tz,key,entry(d,tx,tz))
    }
    return at
  }

  // This choice.
  let stream,held=null,cols=1,coarsen=0,minTile=0,full=false,minLevel=0
  let ex=0,ey=0,ez=0,split,sides=0,radius=0,beyond=0,retain=null,budget=null,max=0,screened=false
  const planes=new Float64Array(24),sky=skyline()
  // The patches: square and the one above it, distance, whether only another view needs it or this eye cannot see it,
  // its two tiles and the lowest and highest ground they draw there.
  let n=0,square,above,away,kept,dark,gaps,a,b,lowest,highest,suggest
  function patches(most){
    square=new Int32Array(most);above=new Int32Array(most);away=new Float64Array(most)
    kept=new Uint8Array(most);dark=new Uint8Array(most);gaps=new Uint8Array(most)
    a=new Int32Array(most);b=new Int32Array(most);lowest=new Float64Array(most);highest=new Float64Array(most)
  }
  patches(0)
  const finer=p=>full&&p===0?0:Math.max(p-depth+coarsen,minTile)
  function keeps(x0,y0,z0,size,y1){
    const pad=2*size/cells
    return retain(x0,y0-pad,z0,x0+size,y1+pad,z0+size)
  }
  function resolve(k){
    gap=0
    const i=square[k],p=level[i],s=a[k]=tileOf(i,away[k])
    if(s<0)return false
    let t=p<top?tileOf(above[k],away[k]):-1
    if(t<0)t=s
    b[k]=t;gaps[k]=gap
    const u=s*TILE+within(s,p,px[i],pz[i]),v=t*TILE+within(t,p,px[i],pz[i])
    lowest[k]=Math.min(rows[u+LOW],rows[v+LOW]);highest[k]=Math.max(rows[u+HIGH],rows[v+HIGH])
    return true
  }

  function outside(x0,z0,x1,z1,y0,y1){
    for(let k=0;k<sides;k+=4){
      const a=planes[k],b=planes[k+1],c=planes[k+2]
      if(a*(a>0?x1:x0)+b*(b>0?y1:y0)+c*(c>0?z1:z0)+planes[k+3]<0)return true
    }
    return false
  }

  // Down the tree. The patches are numbered in its order.
  function visit(i,parent){
    let state=known[i]
    // (What is still asked for when nobody is there any more to ask is worked out here.)
    if(!state||state===WAITS&&!ask)state=ask?inquire(i):look(i)
    if(state===2){part[i]=OUT;return}
    if(state===WAITS){
      waits++
      if(i){low[i]=low[parent];high[i]=high[parent]}
    }
    const p=level[i],size=widths[p],x0=ox+px[i]*size,z0=oz+pz[i]*size,x1=x0+size,z1=z0+size,y0=low[i],y1=high[i]
    const dx=Math.max(x0-ex,0,ex-x1),dz=Math.max(z0-ez,0,ez-z1)
    let retained=false
    if(dx*dx+dz*dz>=radius&&outside(x0,z0,x1,z1,y0,y1)){
      if(!retain||!keeps(x0,y0,z0,size,y1)){
        // Offer the hidden node without descending the subtree.
        if(suggest){
          const L=finer(p),shift=L-p+depth
          if(L<=rootLevel)suggest(L,px[i]>>shift,pz[i]>>shift,x0+size/2,z0+size/2)
        }
        part[i]=OUT
        return
      }
      retained=true
    }
    const dy=Math.max(y0-ey,0,ey-y1),dist=Math.sqrt(dx*dx+dy*dy+dz*dz)
    if(p>minLevel&&dist<split[p]&&n+4<=max){
      part[i]=SPLIT
      const c=first[i]||four(i)
      visit(c,i);visit(c+1,i);visit(c+2,i);visit(c+3,i)
      return
    }
    part[i]=OUT
    if(n>=max){if(budget)budget.dropped++;return}
    if(budget&&p>minLevel&&dist<split[p])budget.coarsened++
    if(budget&&retained)budget.retained++
    square[n]=i;above[n]=parent;away[n]=dist;kept[n]=retained?1:0;dark[n]=0
    if(!screened&&!resolve(n))return
    part[i]=n++
  }

  // The same patches from the eye outwards: of two squares that one line of sight crosses the nearer always comes
  // first. What the ground drawn so far hides need not be drawn.
  let hidden=0
  function outwards(i){
    const k=part[i]
    if(k===OUT)return
    if(k>=0){screen(k,i);return}
    const c=first[i],size=widths[level[c]],near=(ex<ox+px[c+1]*size?0:1)+(ez<oz+pz[c+2]*size?0:2)
    outwards(c+near);outwards(c+(near^1));outwards(c+(near^2));outwards(c+(near^3))
  }
  function screen(k,i){
    const size=widths[level[i]],x0=ox+px[i]*size,z0=oz+pz[i]*size,y0=low[i],y1=high[i]
    const near=sky.place(x0-ex,z0-ez,size)
    // Leave two grid steps above the same upper envelope used by
    // frustum selection for sampling and height quantization.
    if(near>beyond&&!kept[k]&&sky.hides(y1+2*size/cells-ey)){
      if(!retain||!keeps(x0,y0,z0,size,y1)){hidden++;a[k]=-1;return}
      kept[k]=1
      if(budget)budget.retained++
    }
    // What is kept for another view, or stands beside this one, hides nothing in it. Neither does the patch under the eye.
    if(!resolve(k)||!near||kept[k]||near*near<radius&&outside(x0,z0,x0+size,z0+size,y0,y1))return
    // All that is drawn here lies below the skyline: it cannot be seen, and raises nothing.
    if(sky.hides(highest[k]-ey)){dark[k]=1;return}
    // Ground that stands in for a tile on its way may lie higher than that will.
    sky.raise((slot[i]===a[k]?lowest[k]:Math.min(y0,lowest[k]))-ey)
  }

  function choose(view,from,out,{minLevel:least=0,atlasCols=1,full:whole=false,coarsen:fewer=0,minTile:floor=0,heights=null,extents=null,unseen=null,fallback=null,suggest:offer=null,includeRadius=0,occlusionBeyond=0,retain:other=null,budget:counts=null,ask:asks=null}={}){
    if(!room||squares>MOST)start()
    max=Math.floor(out.length/PATCH_FLOATS)
    if(square.length<max)patches(max)
    // Rows by slot hold for one stream and one way to ask it.
    const holds=from.held??null
    if(!keys||holds!==held||atlasCols!==cols||fewer!==coarsen||floor!==minTile||whole!==full)empty(holds?.keys.length??0)
    stream=from;held=holds;cols=atlasCols;coarsen=fewer;minTile=floor;full=whole
    // Every level-zero vertex now reads its finest available source.
    // Its parent still uses the exact same tile as the adjacent patch.
    minLevel=whole?0:least
    retain=other;budget=counts;suggest=offer
    const track=budget&&'fallbackPatches' in budget
    if(track){budget.fallbackPatches=budget.fallback4x=0;budget.nearestFallback=null}
    ;[ex,ey,ez]=view.eye
    split=view.split??splitDistances(pyramid,{range:view.range,cells})
    radius=includeRadius*includeRadius
    // Planes that nothing lies outside of are left out.
    sides=0
    if(view.planes)for(let k=0;k<24;k+=4){
      const p=view.planes
      if(!p[k]&&!p[k+1]&&!p[k+2]&&p[k+3]>=0)continue
      for(let j=0;j<4;j++)planes[sides++]=p[k+j]
    }
    if(budget)budget.coarsened=budget.dropped=0
    if(budget&&'occluded' in budget)budget.occluded=0
    if(budget&&(retain||'retained' in budget))budget.retained=0
    if(budget&&full)budget.finestPatches=budget.sourcePatches=0
    revision=pyramid.revision??0
    ask=pyramid.generate?asks:null
    n=own=hidden=waits=0
    screened=occlusionBeyond>0
    visit(0,0)
    const planned=n
    if(screened){
      beyond=Math.max(includeRadius,occlusionBeyond)
      sky.clear()
      outwards(0)
      if(budget)budget.occluded=hidden
    }
    // Keep the original tree order in every draw and the cover pass.
    let masked=0
    n=0
    for(let k=0;k<planned;k++){
      if(a[k]<0)continue
      const i=square[k],p=level[i],size=widths[p],at=n*PATCH_FLOATS,s=a[k]*TILE,t=b[k]*TILE
      out[at]=ox+px[i]*size;out[at+1]=oz+pz[i]*size;out[at+2]=size;out[at+3]=p
      out[at+4]=rows[s];out[at+5]=rows[s+1];out[at+6]=rows[s+2];out[at+7]=rows[s+3]
      out[at+8]=rows[t];out[at+9]=rows[t+1];out[at+10]=rows[t+2];out[at+11]=rows[t+3]
      out[at+12]=rows[s+4];out[at+13]=rows[t+4];out[at+14]=rows[s+5];out[at+15]=rows[t+5]
      out[at+16]=rows[s+16];out[at+17]=rows[s+17];out[at+18]=rows[t+16];out[at+19]=rows[t+17]
      if(heights){heights[n*2]=low[i];heights[n*2+1]=high[i]}
      if(extents){extents[n*2]=lowest[k];extents[n*2+1]=highest[k]}
      if(unseen){unseen[n]=dark[k];masked+=dark[k]}
      if(fallback){fallback.gap[n]=gaps[k];fallback.distance[n]=away[k]}
      if(track&&gaps[k]){
        budget.fallbackPatches++
        if(gaps[k]===2)budget.fallback4x++
        budget.nearestFallback=Math.min(budget.nearestFallback??Infinity,away[k])
      }
      if(full&&budget&&p===0){
        budget.finestPatches++
        if(rows[s+4]===cell)budget.sourcePatches++
      }
      n++
    }
    if(budget&&unseen)budget.unseen=masked
    if(budget&&(ask||'boundsAwaited' in budget))budget.boundsAwaited=waits
    if(news.length)send()
    stream=retain=budget=split=ask=suggest=null
    return n
  }
  return choose
}
