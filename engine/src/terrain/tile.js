export const tileKey=(level,tx,tz)=>level+'/'+tx+'/'+tz

// Tiles a side at a level. `terrain.tiles` is [across x, across z] at
// level 0; a level halves it, rounding up, so the rim may hold parents
// with fewer than four children.
export const tilesAt=(terrain,level)=>[Math.ceil(terrain.tiles[0]/2**level),Math.ceil(terrain.tiles[1]/2**level)]

// Describe one tile of a terrain. `terrain` is the manifest:
// {origin:[x,z], cell, cells, border, levels, tiles:[x,z], height:[min,max], layers}.
export function tileFrame(terrain,level,tx,tz){
  const {cell,cells,border}=terrain,step=cell*2**level,n=cells+1+2*border
  // First lattice index of the tile, border included, in level steps.
  const i0=tx*cells-border,j0=tz*cells-border
  return {level,tx,tz,cells,border,n,step,i0,j0,
    x:i=>terrain.origin[0]+(i0+i)*step,z:j=>terrain.origin[1]+(j0+j)*step,
    x0:terrain.origin[0]+tx*cells*step,z0:terrain.origin[1]+tz*cells*step,size:cells*step}
}

const MAGIC=0x314e5254 // 'TRN1'
const HEADER=32
// Layout, little endian:
//   u32 magic, u8 level, u8 border, u16 cells, i32 tx, i32 tz,
//   u32 splat bytes, u32 placement count, u32 reserved x2
//   u16 heights[n*n]             n = cells + 1 + 2 * border. Each
//     sample is stored as its difference from the plane through its
//     left, upper and upper-left neighbours (h - left - up + upleft,
//     modulo 65536, neighbours outside the tile counting as 0). On
//     smooth ground that is a few steps either way, so the high bytes
//     are nearly all 0 or 255 and the page codec (shuffle16-deflate,
//     tools/engine/pack-chunk.js) packs them to almost nothing
//   u8  splat[(cells+1)^2 * 4]   core samples only, optional. Four byte
//     layers named by the terrain's `layers`
//   placements, 8 bytes each: u16 x, u16 z (65535 spans the tile),
//     u8 kind, u8 size (0..255 of the kind's range), u8 yaw, u8 tone
// Heights use the terrain-wide range so shared samples match exactly.
export function encodeTile(terrain,tile){
  const {level,tx,tz,heights,splat=null,places=[]}=tile
  const {cells,border}=terrain,n=cells+1+2*border,core=cells+1
  if(heights.length!==n*n)throw RangeError('Expected '+n*n+' heights')
  if(splat&&splat.length!==core*core*4)throw RangeError('Expected '+core*core*4+' splat bytes')
  const [low,high]=terrain.height,scale=65535/(high-low)
  const bytes=new Uint8Array(HEADER+n*n*2+(splat?.length??0)+places.length*8),view=new DataView(bytes.buffer)
  view.setUint32(0,MAGIC,true);view.setUint8(4,level);view.setUint8(5,border);view.setUint16(6,cells,true)
  view.setInt32(8,tx,true);view.setInt32(12,tz,true)
  view.setUint32(16,splat?.length??0,true);view.setUint32(20,places.length,true)
  let o=HEADER
  const steps=new Int32Array(n*n)
  for(let i=0;i<n*n;i++)steps[i]=Math.round(Math.min(65535,Math.max(0,(heights[i]-low)*scale)))
  for(let j=0,i=0;j<n;j++)for(let k=0;k<n;k++,i++,o+=2){
    const left=k?steps[i-1]:0,up=j?steps[i-n]:0,corner=j&&k?steps[i-n-1]:0
    view.setUint16(o,(steps[i]-left-up+corner)&65535,true)
  }
  if(splat){bytes.set(splat,o);o+=splat.length}
  for(const p of places){
    view.setUint16(o,Math.round(p.u*65535),true);view.setUint16(o+2,Math.round(p.v*65535),true)
    bytes[o+4]=p.kind;bytes[o+5]=p.size;bytes[o+6]=p.yaw;bytes[o+7]=p.tone
    o+=8
  }
  return bytes
}

export function decodeTile(terrain,bytes){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  if(view.getUint32(0,true)!==MAGIC)throw Error('Not a terrain tile')
  const level=view.getUint8(4),border=view.getUint8(5),cells=view.getUint16(6,true)
  if(border!==terrain.border||cells!==terrain.cells)throw Error('Tile does not match its terrain')
  const tx=view.getInt32(8,true),tz=view.getInt32(12,true),splatBytes=view.getUint32(16,true),count=view.getUint32(20,true)
  const n=cells+1+2*border,[low,high]=terrain.height,scale=(high-low)/65535
  const heights=new Float32Array(n*n)
  let o=HEADER
  const steps=new Int32Array(n*n)
  for(let j=0,i=0;j<n;j++)for(let k=0;k<n;k++,i++,o+=2){
    const left=k?steps[i-1]:0,up=j?steps[i-n]:0,corner=j&&k?steps[i-n-1]:0
    steps[i]=(view.getUint16(o,true)+left+up-corner)&65535
    heights[i]=low+steps[i]*scale
  }
  const splat=splatBytes?bytes.slice(o,o+splatBytes):null
  o+=splatBytes
  const places=[]
  for(let i=0;i<count;i++,o+=8)places.push({u:view.getUint16(o,true)/65535,v:view.getUint16(o+2,true)/65535,
    kind:bytes[o+4],size:bytes[o+5],yaw:bytes[o+6],tone:bytes[o+7]})
  return {level,tx,tz,heights,splat,places}
}

// Round heights the way the file will, so a tile built in memory and a
// tile read from disk shade and collide identically.
export function quantise(terrain,heights){
  const [low,high]=terrain.height,scale=65535/(high-low)
  for(let i=0;i<heights.length;i++)heights[i]=low+Math.round(Math.min(65535,Math.max(0,(heights[i]-low)*scale)))/scale
  return heights
}

// The parent of four tiles keeps every other sample, so a parent vertex
// is exactly a child vertex: the level-of-detail morph has a fixed
// target and parent edges match their neighbours for the same reason
// child edges do. `children` is [nw, ne, sw, se] at level L; any may be
// null at the rim of the terrain, where the parent repeats its edge.
export function parentTile(terrain,children){
  const {cells,border}=terrain,n=cells+1+2*border,core=cells+1,first=children.find(Boolean)
  const level=first.level+1,tx=Math.floor(first.tx/2),tz=Math.floor(first.tz/2)
  const heights=new Float32Array(n*n).fill(NaN)
  const splat=first.splat?new Uint8Array(core*core*4):null
  for(let q=0;q<4;q++){
    const child=children[q]
    if(!child)continue
    const ox=(q&1)*cells,oz=(q>>1)*cells
    // Parent sample (i,j), border included, is child sample
    // (2*(i-border)-ox+border, ...) when that lies inside the child.
    for(let j=0;j<n;j++)for(let i=0;i<n;i++){
      const ci=2*(i-border)-ox+border,cj=2*(j-border)-oz+border
      if(ci<0||cj<0||ci>=n||cj>=n)continue
      heights[j*n+i]=child.heights[cj*n+ci]
    }
    if(splat)for(let j=0;j<core;j++)for(let i=0;i<core;i++){
      const ci=2*i-ox,cj=2*j-oz
      if(ci<0||cj<0||ci>=core||cj>=core)continue
      for(let k=0;k<4;k++)splat[(j*core+i)*4+k]=child.splat[(cj*core+ci)*4+k]
    }
  }
  // Fill what no child reached (the outer border and missing quadrants)
  // from the nearest filled sample along the row, then the column.
  for(let pass=0;pass<2;pass++)for(let j=0;j<n;j++)for(const dir of [1,-1]){
    let last=NaN
    for(let k=0;k<n;k++){
      const i=dir>0?k:n-1-k,o=pass?i*n+j:j*n+i
      if(Number.isNaN(heights[o]))heights[o]=last
      else last=heights[o]
    }
  }
  return {level,tx,tz,heights,splat,places:[]}
}
