// Streaming collision for terrain tiles. Collision reads the same
// level 0 samples the finest mesh draws, split along the same diagonal,
// so a foot meets the ground it sees. Tiles come and go with streaming:
// a query over ground that is not resident returns NaN, and the caller
// decides whether to wait, hold the actor, or fall back to a coarser
// answer. Nothing here allocates per query.
import {tileKey,tileFrame} from './tile.js'

// Every cell is split from its low-x high-z corner to its high-x low-z
// corner. `surfaceAt` is the one definition of that surface: the mesh
// builder (tileMesh) emits the same two triangles.
export function surfaceAt(h00,h10,h01,h11,fx,fz){
  return fx+fz<=1?h00+(h10-h00)*fx+(h01-h00)*fz:h11+(h01-h11)*(1-fx)+(h10-h11)*(1-fz)
}

export function heightField(terrain){
  const {cell,cells,border,origin}=terrain,n=cells+1+2*border,size=cells*cell
  const tiles=new Map()
  let last=null,lastX=NaN,lastZ=NaN
  const find=(tx,tz)=>{
    if(tx===lastX&&tz===lastZ)return last
    lastX=tx;lastZ=tz
    return last=tiles.get(tileKey(0,tx,tz))??null
  }
  // Height at a point, NaN where no tile is resident.
  function height(x,z){
    const u=(x-origin[0])/size,v=(z-origin[1])/size
    let tx=Math.floor(u),tz=Math.floor(v),tile=find(tx,tz)
    if(!tile)return NaN
    const a=(u-tx)*cells,b=(v-tz)*cells
    const i=Math.min(cells-1,Math.floor(a)),j=Math.min(cells-1,Math.floor(b))
    const o=(j+border)*n+i+border,h=tile.heights
    return surfaceAt(h[o],h[o+1],h[o+n],h[o+n+1],a-i,b-j)
  }
  // Unit normal of the triangle under a point into `out`, or null.
  function normal(x,z,out=[0,1,0]){
    const u=(x-origin[0])/size,v=(z-origin[1])/size
    const tx=Math.floor(u),tz=Math.floor(v),tile=find(tx,tz)
    if(!tile)return null
    const a=(u-tx)*cells,b=(v-tz)*cells
    const i=Math.min(cells-1,Math.floor(a)),j=Math.min(cells-1,Math.floor(b))
    const o=(j+border)*n+i+border,h=tile.heights,low=a-i+b-j<=1
    const gx=(low?h[o+1]-h[o]:h[o+n+1]-h[o+n])/cell,gz=(low?h[o+n]-h[o]:h[o+n+1]-h[o+1])/cell
    const k=1/Math.hypot(gx,1,gz)
    out[0]=-gx*k;out[1]=k;out[2]=-gz*k
    return out
  }
  // Rise over run under a point: compare with a walkable limit, for
  // example 1 for 45 degrees. NaN where nothing is resident.
  const grade=(x,z)=>{
    const m=normal(x,z,scratch)
    return m?Math.hypot(m[0],m[2])/m[1]:NaN
  }
  const scratch=[0,1,0]
  // First hit of a ray with the resident ground within `reach` metres:
  // the distance along the ray, Infinity for a miss, NaN if the ray
  // leaves resident ground before it hits. Marches half a cell at a
  // time, then bisects, so thin crests below half a cell can be missed.
  function ray(from,dir,reach){
    const run=Math.hypot(dir[0],dir[2]),step=run>1e-6?cell*.5/run:reach
    let t0=0,above=from[1]-height(from[0],from[2])
    if(Number.isNaN(above))return NaN
    if(above<0)return 0
    for(let t=Math.min(step,reach);;t=Math.min(t+step,reach)){
      const d=from[1]+dir[1]*t-height(from[0]+dir[0]*t,from[2]+dir[2]*t)
      if(Number.isNaN(d))return NaN
      if(d<=0){
        let lo=t0,hi=t
        for(let k=0;k<12;k++){
          const mid=(lo+hi)*.5
          if(from[1]+dir[1]*mid-height(from[0]+dir[0]*mid,from[2]+dir[2]*mid)>0)lo=mid
          else hi=mid
        }
        return hi
      }
      if(t>=reach)return Infinity
      t0=t
    }
  }
  return {height,normal,grade,ray,
    add(tile){
      if(tile.level!==0)throw RangeError('Collision reads level 0 tiles')
      if(tile.heights.length!==n*n)throw RangeError('Tile does not match its terrain')
      tiles.set(tileKey(0,tile.tx,tile.tz),tile);lastX=NaN
    },
    remove(tx,tz){tiles.delete(tileKey(0,tx,tz));lastX=NaN},
    has:(x,z)=>tiles.has(tileKey(0,Math.floor((x-origin[0])/size),Math.floor((z-origin[1])/size))),
    get size(){return tiles.size}}
}

// Level 0 tiles whose ground lies within `radius` of any of `points`
// ([x, z] or [x, y, z]): the collision ring to keep resident around
// players whatever the camera is looking at.
export function collisionRing(terrain,points,radius){
  const {cell,cells,origin,tiles:[nx,nz]}=terrain,size=cells*cell,seen=new Set(),out=[]
  for(const p of points){
    const x=p[0],z=p[p.length-1]
    const i0=Math.max(0,Math.floor((x-radius-origin[0])/size)),i1=Math.min(nx-1,Math.floor((x+radius-origin[0])/size))
    const j0=Math.max(0,Math.floor((z-radius-origin[1])/size)),j1=Math.min(nz-1,Math.floor((z+radius-origin[1])/size))
    for(let tz=j0;tz<=j1;tz++)for(let tx=i0;tx<=i1;tx++){
      const key=tileKey(0,tx,tz)
      if(seen.has(key))continue
      seen.add(key);out.push({level:0,tx,tz})
    }
  }
  return out
}

// Triangles for one tile at its own level, core samples only, in the
// collision split. Returns positions (x, y, z) and a Uint32 index.
// With `skirt` metres the rim is repeated that far below, which hides
// the gaps a level change can leave before the morph closes them.
export function tileMesh(terrain,tile,skirt=0){
  const frame=tileFrame(terrain,tile.level,tile.tx,tile.tz),{cells,border,n}=frame,core=cells+1
  const rim=skirt>0?4*cells:0,positions=new Float32Array((core*core+rim)*3)
  const index=new Uint32Array((cells*cells*2+rim*2)*3)
  for(let j=0;j<core;j++)for(let i=0;i<core;i++){
    const o=(j*core+i)*3
    positions[o]=frame.x(i+border);positions[o+1]=tile.heights[(j+border)*n+i+border];positions[o+2]=frame.z(j+border)
  }
  let k=0
  for(let j=0;j<cells;j++)for(let i=0;i<cells;i++){
    const a=j*core+i,b=a+1,c=a+core,d=c+1
    index[k++]=a;index[k++]=c;index[k++]=b
    index[k++]=b;index[k++]=c;index[k++]=d
  }
  if(rim){
    // Walk the rim clockwise from the north-west corner seen from above.
    const ring=[]
    for(let i=0;i<cells;i++)ring.push(i)
    for(let j=0;j<cells;j++)ring.push(j*core+cells)
    for(let i=cells;i>0;i--)ring.push(cells*core+i)
    for(let j=cells;j>0;j--)ring.push(j*core)
    for(let r=0;r<rim;r++){
      const s=ring[r]*3,o=(core*core+r)*3
      positions[o]=positions[s];positions[o+1]=positions[s+1]-skirt;positions[o+2]=positions[s+2]
    }
    for(let r=0;r<rim;r++){
      const a=ring[r],b=ring[(r+1)%rim],c=core*core+r,d=core*core+(r+1)%rim
      index[k++]=a;index[k++]=b;index[k++]=c
      index[k++]=b;index[k++]=d;index[k++]=c
    }
  }
  return {positions,index}
}
