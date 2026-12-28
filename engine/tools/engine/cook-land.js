// Cooks height data into a streamed landscape: a pyramid of height
// tiles (src/landscape/codec.js), one pack file per level and a
// manifest that says where each tile is.
//
// The caller hands in layers of heights, finest first, each a lattice
// of nodes over a rectangle: {level, rect:[x0,z0,x1,z1], heights,
// taper}. A layer's nodes are cell * 2^level metres apart; rect is in
// metres and each rectangle lies inside the next; the last covers the
// whole root tile. Between layers every coarser level is the level
// below filtered ([1 2 1] each way), so no level aliases. Near its edge
// a layer eases into the next one over `taper` metres, and the last
// cells of every level lie exactly on the level above, so the ground is
// closed where fine data ends.
import {deflateRawSync} from 'node:zlib'
import {mkdirSync,openSync,writeSync,closeSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {BORDER,quantum,packHeights} from '../../src/landscape/codec.js'

const smooth=t=>t<=0?0:t>=1?1:t*t*(3-2*t)

// A lattice of one level over a rectangle, with bilinear reads.
function lattice(level,rect,cell,heights){
  const step=cell*2**level,nx=Math.round((rect[2]-rect[0])/step)+1,nz=Math.round((rect[3]-rect[1])/step)+1
  heights??=new Float32Array(nx*nz)
  if(heights.length!==nx*nz)throw Error(`Level ${level}: expected ${nx} x ${nz} heights`)
  const at=(x,z)=>{
    const u=Math.min(nx-1,Math.max(0,(x-rect[0])/step)),v=Math.min(nz-1,Math.max(0,(z-rect[1])/step))
    const i=Math.min(nx-2,Math.floor(u)),j=Math.min(nz-2,Math.floor(v)),a=u-i,b=v-j,k=j*nx+i
    return (heights[k]*(1-a)+heights[k+1]*a)*(1-b)+(heights[k+nx]*(1-a)+heights[k+nx+1]*a)*b
  }
  // Distance of node (i, j) from the edge of the rectangle, in metres.
  const inset=(i,j)=>Math.min(i,j,nx-1-i,nz-1-j)*step
  return {level,rect,step,nx,nz,heights,at,inset}
}
// The level above a lattice over the same rectangle.
function filtered(l,cell){
  const up=lattice(l.level+1,l.rect,cell),{nx,nz,heights:h}=l
  for(let j=0;j<up.nz;j++){
    const j1=2*j,j0=Math.max(0,j1-1),j2=Math.min(nz-1,j1+1)
    for(let i=0;i<up.nx;i++){
      const i1=2*i,i0=Math.max(0,i1-1),i2=Math.min(nx-1,i1+1)
      up.heights[j*up.nx+i]=(h[j0*nx+i0]+2*h[j0*nx+i1]+h[j0*nx+i2]+2*(h[j1*nx+i0]+2*h[j1*nx+i1]+h[j1*nx+i2])+h[j2*nx+i0]+2*h[j2*nx+i1]+h[j2*nx+i2])/16
    }
  }
  return up
}

export function cookLandscape({out,layers,cell=1,tile=256,edge=16,log=()=>{},meta={}}){
  const last=layers.at(-1),rootSize=last.rect[2]-last.rect[0]
  const rootLevel=Math.round(Math.log2(rootSize/(tile*cell)))
  if(tile*cell*2**rootLevel!==rootSize||last.rect[3]-last.rect[1]!==rootSize)throw Error('The last layer must cover one square root tile')
  for(const [k,l] of layers.entries()){
    const next=layers[k+1],span=tile*cell*2**((next?.level??rootLevel+1)-1)
    for(let a=0;a<4;a++)if((l.rect[a]-last.rect[a&1])%span)throw Error(`Layer ${k}: the rectangle must sit on the tiles of level ${Math.log2(span/tile/cell)}`)
  }
  // Raw levels, bottom up.
  const levels=[]
  let cur=null
  for(const [k,layer] of layers.entries()){
    let l=lattice(layer.level,layer.rect,cell,layer.heights)
    if(cur){
      // Inside the finer layer the filtered fine data replaces this one,
      // easing in from the finer rectangle's edge.
      const fine=filtered(cur,cell),band=layers[k-1].taper??0
      for(let j=0;j<fine.nz;j++)for(let i=0;i<fine.nx;i++){
        const w=band?smooth(fine.inset(i,j)/band):1
        if(!w)continue
        const I=Math.round((fine.rect[0]-l.rect[0])/l.step)+i,J=Math.round((fine.rect[1]-l.rect[1])/l.step)+j,o=J*l.nx+I
        l.heights[o]+=(fine.heights[j*fine.nx+i]-l.heights[o])*w
      }
    }
    const next=layers[k+1]
    if(next&&layer.taper){
      // Ease this layer's own data into the next layer's near its edge.
      const coarse=lattice(next.level,next.rect,cell,next.heights)
      for(let j=0;j<l.nz;j++)for(let i=0;i<l.nx;i++){
        const w=smooth(l.inset(i,j)/layer.taper)
        if(w<1){const o=j*l.nx+i,c=coarse.at(l.rect[0]+i*l.step,l.rect[1]+j*l.step);l.heights[o]=c+(l.heights[o]-c)*w}
      }
    }
    levels[l.level]=l
    for(let L=layer.level+1;L<(next?.level??rootLevel+1);L++){l=filtered(l,cell);levels[L]=l}
    cur=l
    log('levels to '+cur.level)
  }
  const finest=layers[0].level
  // Top down: the edge of each level lies on the level above.
  for(let L=rootLevel-1;L>=finest;L--){
    const l=levels[L],up=levels[L+1]
    if(l.rect.every((v,a)=>v===last.rect[a]))continue
    const band=edge*l.step
    for(let j=0;j<l.nz;j++)for(let i=0;i<l.nx;i++){
      const d=l.inset(i,j)
      if(d>=band)continue
      const o=j*l.nx+i,c=up.at(l.rect[0]+i*l.step,l.rect[1]+j*l.step)
      l.heights[o]=c+(l.heights[o]-c)*smooth(d/band)
    }
  }
  // Tiles.
  mkdirSync(out,{recursive:true})
  const side=tile+1+2*BORDER,manifest={version:1,cell,tile,border:BORDER,origin:[last.rect[0],last.rect[1]],rootLevel,finest,...meta,levels:{}}
  let bytes=0,count=0
  for(let L=finest;L<=rootLevel;L++){
    const l=levels[L],up=levels[L+1],q=quantum(L,cell),span=tile*l.step
    const x0=Math.round((l.rect[0]-last.rect[0])/span),z0=Math.round((l.rect[1]-last.rect[1])/span),nx=(l.nx-1)/tile,nz=(l.nz-1)/tile
    const file='h'+L+'.bin',fd=openSync(join(out,file),'w'),tiles=[],h=new Float64Array(side*side),u=new Uint16Array(side*side)
    let offset=0
    for(let tz=0;tz<nz;tz++)for(let tx=0;tx<nx;tx++){
      let min=Infinity,max=-Infinity
      for(let j=0;j<side;j++)for(let i=0;i<side;i++){
        const I=tx*tile+i-BORDER,J=tz*tile+j-BORDER
        const v=I>=0&&J>=0&&I<l.nx&&J<l.nz?l.heights[J*l.nx+I]:(up??l).at(l.rect[0]+I*l.step,l.rect[1]+J*l.step)
        h[j*side+i]=v;if(v<min)min=v;if(v>max)max=v
      }
      const base=Math.floor(min/q)
      if(Math.round(max/q)-base>65535)throw Error(`Level ${L} tile ${tx},${tz}: ${(max-min).toFixed(0)} m does not fit the quantum`)
      for(let k=0;k<u.length;k++)u[k]=Math.round(h[k]/q)-base
      const page=deflateRawSync(packHeights(u,side),{level:7})
      writeSync(fd,page)
      tiles.push([offset,page.length,base,Math.floor(min),Math.ceil(max)])
      offset+=page.length
    }
    closeSync(fd)
    manifest.levels[L]={file,quantum:q,x0,z0,nx,nz,tiles}
    bytes+=offset;count+=tiles.length
    log(`level ${L}: ${tiles.length} tiles, ${(offset/1048576).toFixed(1)} MB`)
  }
  writeFileSync(join(out,'land.json'),JSON.stringify(manifest))
  return {tiles:count,bytes,rootLevel,finest}
}
