// A patch estimate samples a 9 by 9 grid. A coarser tile often
// evaluates exactly those points before a patch is split. Record their
// extrema in the worker, before rounding heights or mixing in a place.
export const spanCells=8
const maxBytes=2*1024*1024

function limits([floor,roof],lo,hi,slack,out,at){
  // Extend the sampled slope between nodes. The omitted octaves can
  // add up to 2.3 times their estimate at a crest and take away 0.4.
  const m=.15*(hi-lo)
  out[at]=Math.max(floor,lo-m-.6*slack)
  out[at+1]=Math.min(roof,hi+m+2.8*slack)
}

// The lowest and highest ground of squares, near enough: 81 heights of each, and what the waves that fall between them
// can add or take away. places: x0, z0 and size of each square. The page can leave this to the workers (landscape.js).
export function groundBounds({sample,range},places){
  const n=spanCells,out=new Float64Array(places.length/3*2)
  for(let s=0;s*3<places.length;s++){
    const x0=places[s*3],z0=places[s*3+1],step=places[s*3+2]/n
    let lo=Infinity,hi=-Infinity,slack=0
    for(let j=0;j<=n;j++)for(let i=0;i<=n;i++){
      const o=sample(x0+i*step,z0+j*step,step),h=o[0]
      if(h<lo)lo=h
      if(h>hi)hi=h
      if(o[3]>slack)slack=o[3]
    }
    limits(range,lo,hi,slack,out,s*2)
  }
  return out
}

export function tileSpans(tile){
  const n=spanCells,side=tile/n
  if(!Number.isInteger(side)||side<1||side*side*2*8>maxBytes)return null
  const data=new Float64Array(side*side*3)
  for(let k=0;k<data.length;k+=3){
    data[k]=Infinity
    data[k+1]=-Infinity
  }
  function include(x,z,sample){
    if(x<0||x>tile||z<0||z>tile)return
    // Shared edges belong to both squares, corners to all four.
    const x0=Math.max(0,Math.floor((x-1)/n)),x1=Math.min(side-1,Math.floor(x/n))
    const z0=Math.max(0,Math.floor((z-1)/n)),z1=Math.min(side-1,Math.floor(z/n))
    for(let j=z0;j<=z1;j++)for(let i=x0;i<=x1;i++){
      const k=(j*side+i)*3,h=sample[0]
      if(h<data[k])data[k]=h
      if(h>data[k+1])data[k+1]=h
      if(sample[3]>data[k+2])data[k+2]=sample[3]
    }
  }
  function finish(range){
    const out=new Float64Array(side*side*2)
    for(let k=0,i=0;k<data.length;k+=3,i+=2)limits(range,data[k],data[k+1],data[k+2],out,i)
    return out
  }
  return {include,finish}
}

// The lowest ground of the four quarters of a tile and then the highest, their shared nodes in both. heights: rows of
// tile + 1 nodes with a border on every side.
export function quarterBounds(heights,tile,border){
  if(tile%2)return null
  const wide=tile+1+2*border,half=tile/2,out=[Infinity,Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity,-Infinity]
  for(let q=0;q<4;q++){
    let lo=Infinity,hi=-Infinity
    const x=border+(q&1)*half,z=border+(q>>1)*half
    for(let j=z;j<=z+half;j++)for(let k=j*wide+x,end=k+half;k<=end;k++){
      const h=heights[k]
      if(h<lo)lo=h
      if(h>hi)hi=h
    }
    out[q]=lo;out[4+q]=hi
  }
  return out
}

// Keep a bounded number of coarse pages, independent of tile residency.
// A missing page just costs the original 81 height samples on first use.
export function patchHeights({tile,cell,origin,rootLevel},maker,key){
  const n=spanCells,side=tile/n
  const spans=new Map(),pages=new Map()
  const bytes=side*side*2*8,limit=Math.floor(maxBytes/bytes)
  let reused=0,sampled=0
  function save(id,data){
    if(!limit||!data||data.byteLength!==bytes)return
    pages.set(id,data)
    if(pages.size>limit)pages.delete(pages.keys().next().value)
  }
  function find(x0,z0,step){
    const L=Math.log2(step/cell)
    if(!Number.isInteger(L)||L<0||L>rootLevel||cell*2**L!==step)return
    const x=Math.round((x0-origin[0])/step),z=Math.round((z0-origin[1])/step)
    if(x%n||z%n)return
    const tx=Math.floor(x/tile),tz=Math.floor(z/tile)
    if(tx<0||tz<0||tx>=2**(rootLevel-L)||tz>=2**(rootLevel-L))return
    const id=key(L,tx,tz),data=pages.get(id)
    if(!data)return
    const a=origin[0]+tx*tile*step,b=origin[1]+tz*tile*step,i=x-tx*tile,j=z-tz*tile
    // On a fractional grid arithmetic grouped by tile and by patch
    // can round differently. Only reuse identical sample positions.
    for(let k=0;k<=n;k++)if(a+(i+k)*step!==x0+k*step||b+(j+k)*step!==z0+k*step)return
    // Coarse pages arrive first. Keep one while a zoom is still
    // splitting patches that use it, even if the tile was evicted.
    pages.delete(id)
    pages.set(id,data)
    const k=(j/n*side+i/n)*2
    return [0,0,0,data[k],data[k+1]]
  }
  // What is known of a square already: null, if it has to be worked out.
  function known(x0,z0,size,id){
    let s=spans.get(id)
    if(s||!pages.size)return s??null
    s=find(x0,z0,size/n)
    if(!s)return null
    reused++
    return put(id,s)
  }
  function put(id,s){
    if(spans.size>2e5)spans.clear()
    spans.set(id,s)
    return s
  }
  function span(x0,z0,size,id){
    const s=known(x0,z0,size,id)
    if(s)return s
    sampled++
    return put(id,[0,0,0,...groundBounds(maker,[x0,z0,size])])
  }
  // What somebody else has worked out (groundBounds).
  const note=(id,lo,hi)=>put(id,[0,0,0,lo,hi])
  return {save,span,known,note,stats:()=>({spanPages:pages.size,spanBytes:pages.size*bytes,spanReused:reused,spanSampled:sampled})}
}
