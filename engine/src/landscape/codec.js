// Height pages of a streamed landscape.
//
// A landscape is a pyramid of square height tiles. Level L has cells
// of cell * 2^L metres; a tile is `tile` cells across and holds
// tile + 1 nodes a side (both edges, shared with its neighbours) plus
// a border of one node all round, so slopes on an edge are the same
// from either side. Heights are whole multiples of the level's quantum
// above the tile's base. Steep generated tiles can also add a slope.
// h = (base + u16 + sx*i + sz*j) * quantum for interior nodes 0..tile.
//
// A page is the residuals of a plane prediction (left + up - upleft),
// zigzagged, split into a low and a high byte plane, and deflated.

export const BORDER=1
// Level L stores heights in steps of this many metres: fine enough for
// a slope between neighbouring nodes, coarse enough for the range of a
// whole tile to fit sixteen bits.
export const quantum=(level,cell=1)=>.01*Math.min(cell*2**level,16)

// heights: Uint16Array (side * side). Returns the bytes to deflate.
export function packHeights(heights,side){
  const n=side*side,out=new Uint8Array(n*2)
  for(let j=0,k=0;j<side;j++)for(let i=0;i<side;i++,k++){
    const left=i?heights[k-1]:0,up=j?heights[k-side]:0,diag=i&&j?heights[k-side-1]:0
    const r=(heights[k]-(left+up-diag))<<16>>16,z=((r<<1)^(r>>15))&65535
    out[k]=z&255;out[n+k]=z>>8
  }
  return out
}
export function unpackHeights(bytes,side){
  const n=side*side,heights=new Uint16Array(n)
  if(bytes.length!==n*2)throw Error('Height page has the wrong size')
  for(let j=0,k=0;j<side;j++)for(let i=0;i<side;i++,k++){
    const z=bytes[k]|bytes[n+k]<<8,r=(z>>>1)^-(z&1)
    const left=i?heights[k-1]:0,up=j?heights[k-side]:0,diag=i&&j?heights[k-side-1]:0
    heights[k]=left+up-diag+r
  }
  return heights
}
export async function inflate(bytes){
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

// Most tiles need only a constant base. On an exceptionally steep
// face, fit a plane to the rounded samples and store the residuals in
// the same 16 bits. Use integer slopes in height units per grid step
// so the original nodes (including the border) are recovered exactly.
export function slopingTile(values,side,q){
  const centre=(side-1)*.5
  let xx=0,xh=0,zh=0
  for(let j=0,k=0;j<side;j++)for(let i=0;i<side;i++,k++){
    const h=Math.round(values[k]/q)
    xx+=(i-centre)*(i-centre)
    xh+=(i-centre)*h
    zh+=(j-centre)*h
  }
  const x=Math.round(xh/xx),z=Math.round(zh/xx)
  let base=Infinity,high=-Infinity
  for(let j=0,k=0;j<side;j++)for(let i=0;i<side;i++,k++){
    const h=Math.round(values[k]/q)-(i-BORDER)*x-(j-BORDER)*z
    values[k]=h
    base=Math.min(base,h)
    high=Math.max(high,h)
  }
  if(!Number.isSafeInteger(base)||high-base>65535)throw RangeError('Tile relief exceeds its height precision')
  return {base,slope:[x,z],heights:Uint16Array.from(values,h=>h-base)}
}

// What the renderer reads, from a decoded page: one RGBA8 texel per
// node without the border. R and G are the low and high byte of the
// stored height, B and A the x and z of the unit normal (y is up).
// step is the distance between nodes in metres, q the quantum.
export function bakeTile(heights,tile,step,q,[sx,sz]=[0,0]){
  const side=tile+1,full=side+2*BORDER,out=new Uint8Array(side*side*4),s=q/(2*step)
  for(let j=0,o=0;j<side;j++)for(let i=0;i<side;i++,o+=4){
    const k=(j+BORDER)*full+i+BORDER,h=heights[k]
    const dx=(heights[k+1]-heights[k-1]+2*sx)*s,dz=(heights[k+full]-heights[k-full]+2*sz)*s,inv=1/Math.sqrt(dx*dx+dz*dz+1)
    out[o]=h&255;out[o+1]=h>>8
    out[o+2]=Math.round((-dx*inv*.5+.5)*255);out[o+3]=Math.round((-dz*inv*.5+.5)*255)
  }
  return out
}

// How far the ground of this page lies from that of the next coarser level at
// most, in metres: there every other node is missing, and a straight line in
// its place. So much the ground moves when the page comes in while that one
// is still being drawn.
export function pageStep(heights,tile,q){
  const full=tile+1+2*BORDER
  let most=0
  for(let j=0;j<=tile;j+=2)for(let i=1;i<tile;i+=2){
    const x=(j+BORDER)*full+i+BORDER,z=(i+BORDER)*full+j+BORDER
    most=Math.max(most,Math.abs(2*heights[x]-heights[x-1]-heights[x+1]),Math.abs(2*heights[z]-heights[z-full]-heights[z+full]))
  }
  return most*q/2
}
