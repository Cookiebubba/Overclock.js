// Triangles for a selection of terrain, built on the CPU. This is the
// drawing half the quadtree selection lacked: it turns what selectTiles
// returns into one indexed mesh per call, with skirts where two levels
// meet. There is no vertex-shader morph: the mesh is meant for a
// selection that is made once and kept (a bounded play area seen from
// inside) or rebuilt when streaming changes it. A caller that wants
// culling units calls it once per unit with that unit's rectangle.
// No renderer imports: the result is plain typed arrays.
import {tileFrame} from './tile.js'
import {surfaceAt} from './collision.js'

// Selection wants nodes smaller than the pages that cook and stream: a
// 256-cell page is too coarse a unit to change level by. This is the
// same lattice cut into nodes of `cells`, with `levels` levels; pass it
// to selectTiles. `cells` must divide the page size and be even.
export function nodeTerrain(terrain,cells,levels=terrain.levels){
  if(terrain.cells%cells||cells%2)throw Error('Node size must be even and divide the page size')
  const k=terrain.cells/cells
  return {...terrain,cells,levels,tiles:[terrain.tiles[0]*k,terrain.tiles[1]*k]}
}

// The squares a selection draws. Each is {level, i, j, cells}: first
// lattice index at that level (in level steps from the terrain origin)
// and cells a side. A node that hands some quarters to finer nodes
// draws the others as half-size squares.
export function patches(nodes,selection){
  const {cells}=nodes,half=cells/2,out=[]
  for(const {level,tx,tz,quarters} of selection){
    if(quarters===15){out.push({level,i:tx*cells,j:tz*cells,cells});continue}
    for(let q=0;q<4;q++)if(quarters>>q&1)out.push({level,i:tx*cells+(q&1)*half,j:tz*cells+(q>>1)*half,cells:half})
  }
  return out
}

// Level drawn over each square of `grain` level 0 cells, for finding
// what lies across a patch edge and what is drawn at a point.
function cover(squares,grain){
  const levels=new Map()
  for(const {level,i,j,cells} of squares){
    const scale=2**level,g0=i*scale/grain,h0=j*scale/grain,span=cells*scale/grain
    for(let h=0;h<span;h++)for(let g=0;g<span;g++)levels.set((h0+h)*65536+g0+g,level)
  }
  return levels
}
const grainOf=squares=>squares.reduce((g,{level,cells})=>Math.min(g,cells*2**level),Infinity)

// One mesh for `squares` (see patches).
//   pages   the terrain the pages belong to (not the node terrain)
//   tileOf  (level, tx, tz) => {heights} with border, or null when the
//           page is not resident: its squares are left out
//   clip    [x0, z0, x1, z1]: vertices are moved onto it and cells left
//           with no area are dropped, so a rectangle of any size can be
//           cut out of the lattice without a gap
//   skirt   metres dropped from every edge that meets another level,
//           the clip or nothing. Edges between squares of one level
//           share their samples and need none
//   lift    (x, z, height) => height, applied last: a junction with
//           ground drawn some other way blends to it here
//   all     every square drawn, when `squares` is one culling unit of a
//           larger selection, so edges are judged against the whole
// Returns {position, normal, index, triangles, box:[min x,y,z,max x,y,z],
// quads, walls}. Cells are split as collision splits them (surfaceAt).
// Every cell and every skirt panel is two consecutive triangles.
// `quads` lists each square's cells as [index offset, across, down],
// row by row, and `walls` its skirt panels as [index offset, count]:
// what gridCells needs to lay the mesh out for cluster culling.
export function terrainMesh(pages,squares,tileOf,{clip=null,skirt=0,lift=null,all=squares}={}){
  const {cells:size,border,origin}=pages,position=[],normal=[],index=[],quads=[],walls=[]
  const grain=grainOf(all),levels=cover(all,grain)
  const box=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity]
  const [cx0,cz0,cx1,cz1]=clip??[-Infinity,-Infinity,Infinity,Infinity]
  for(const {level,i,j,cells} of squares){
    const tx=Math.floor(i/size),tz=Math.floor(j/size),tile=tileOf(level,tx,tz)
    if(!tile)continue
    const frame=tileFrame(pages,level,tx,tz),{n,step}=frame,H=tile.heights
    const xs=Float64Array.from({length:cells+1},(_,k)=>Math.min(cx1,Math.max(cx0,origin[0]+(i+k)*step)))
    const zs=Float64Array.from({length:cells+1},(_,k)=>Math.min(cz1,Math.max(cz0,origin[1]+(j+k)*step)))
    let ia=0,ib=cells,ja=0,jb=cells
    while(ia<ib&&!(xs[ia+1]>xs[ia]))ia++
    while(ib>ia&&!(xs[ib]>xs[ib-1]))ib--
    while(ja<jb&&!(zs[ja+1]>zs[ja]))ja++
    while(jb>ja&&!(zs[jb]>zs[jb-1]))jb--
    if(ia>=ib||ja>=jb)continue
    const first=position.length/3,wide=ib-ia+1,tall=jb-ja+1
    for(let b=ja;b<=jb;b++)for(let a=ia;a<=ib;a++){
      const x=xs[a],z=zs[b],u=(x-frame.x(0))/step,v=(z-frame.z(0))/step
      const p=Math.min(n-2,Math.floor(u)),q=Math.min(n-2,Math.floor(v)),o=q*n+p
      const h=surfaceAt(H[o],H[o+1],H[o+n],H[o+n+1],u-p,v-q)
      const y=lift?lift(x,z,h):h
      position.push(x,y,z)
      // Slope across the two samples either side: the border holds them.
      const e=Math.min(n-2,Math.max(1,Math.round(u))),f=Math.min(n-2,Math.max(1,Math.round(v))),c=f*n+e
      const gx=(H[c+1]-H[c-1])/(2*step),gz=(H[c+n]-H[c-n])/(2*step),l=1/Math.hypot(gx,1,gz)
      normal.push(-gx*l,l,-gz*l)
      if(y<box[1])box[1]=y
      if(y>box[4])box[4]=y
    }
    box[0]=Math.min(box[0],xs[ia]);box[3]=Math.max(box[3],xs[ib])
    box[2]=Math.min(box[2],zs[ja]);box[5]=Math.max(box[5],zs[jb])
    quads.push([index.length,wide-1,tall-1])
    for(let b=0;b<tall-1;b++)for(let a=0;a<wide-1;a++){
      const p=first+b*wide+a,q=p+1,r=p+wide,s=r+1
      index.push(p,r,q,q,r,s)
    }
    if(!(skirt>0))continue
    // An edge needs a skirt when the clip cut it or when any square
    // across it is missing or drawn at another level.
    const scale=2**level,g0=i*scale/grain,h0=j*scale/grain,span=cells*scale/grain
    const across=(g,h)=>levels.get(h*65536+g)!==level
    const open=(fixed,along)=>{
      for(let k=0;k<span;k++)if(along?across(g0+k,fixed):across(fixed,h0+k))return true
      return false
    }
    const x0=origin[0]+i*step,x1=x0+cells*step,z0=origin[1]+j*step,z1=z0+cells*step
    const rim=[]
    // Clockwise seen from above, so each wall faces outwards.
    if(z0<=cz0||open(h0-1,true))for(let a=0;a<wide-1;a++)rim.push(first+a,first+a+1)
    if(x1>=cx1||open(g0+span,false))for(let b=0;b<tall-1;b++)rim.push(first+b*wide+wide-1,first+(b+1)*wide+wide-1)
    if(z1>=cz1||open(h0+span,true))for(let a=wide-1;a>0;a--)rim.push(first+(tall-1)*wide+a,first+(tall-1)*wide+a-1)
    if(x0<=cx0||open(g0-1,false))for(let b=tall-1;b>0;b--)rim.push(first+b*wide,first+(b-1)*wide)
    if(rim.length)walls.push([index.length,rim.length/2])
    for(let k=0;k<rim.length;k+=2){
      const p=rim[k],q=rim[k+1],r=position.length/3
      for(const s of [p,q]){
        position.push(position[s*3],position[s*3+1]-skirt,position[s*3+2])
        if(position[s*3+1]-skirt<box[1])box[1]=position[s*3+1]-skirt
        normal.push(normal[s*3],normal[s*3+1],normal[s*3+2])
      }
      index.push(p,q,r,q,r+1,r)
    }
  }
  return {position:new Float32Array(position),normal:new Float32Array(normal),index:new Uint32Array(index),triangles:index.length/3,box,quads,walls}
}

// The index of a terrainMesh laid out as rows of `columns` cells, six
// indices a cell, so that every `edge` by `edge` block of that layout
// is one compact piece of ground: the form render/grid-clusters.js
// culls and compacts on the GPU. A mesh in this layout can be appended
// to another cell grid with the same `columns` and drawn in its draw
// call. Cells that pad a block or a row repeat one vertex of their
// block, so they have no area and do not widen its bounds.
export function gridCells({index,quads,walls},columns,edge=8){
  const across=Math.floor(columns/edge),blocks=[]
  if(!across)throw Error('Rows are narrower than a block')
  for(const [start,wide,tall] of quads)for(let b=0;b<tall;b+=edge)for(let a=0;a<wide;a+=edge){
    const cells=new Int32Array(edge*edge).fill(-1)
    for(let r=0;r<edge&&b+r<tall;r++)for(let c=0;c<edge&&a+c<wide;c++)cells[r*edge+c]=start+6*((b+r)*wide+a+c)
    blocks.push(cells)
  }
  for(const [start,count] of walls)for(let k=0;k<count;k+=edge*edge){
    const cells=new Int32Array(edge*edge).fill(-1)
    for(let c=0;c<edge*edge&&k+c<count;c++)cells[c]=start+6*(k+c)
    blocks.push(cells)
  }
  const rows=Math.ceil(blocks.length/across)*edge,out=new Uint32Array(rows*columns*6)
  // Whatever no block claims rests on the nearest block's first vertex.
  for(let j=0;j<rows;j++){
    const band=Math.floor(j/edge)*across
    for(let i=0;i<columns;i++){
      const block=blocks[Math.min(blocks.length-1,band+Math.min(across-1,Math.floor(i/edge)))]
      out.fill(index[block[0]],6*(j*columns+i),6*(j*columns+i)+6)
    }
  }
  blocks.forEach((cells,b)=>{
    const x=b%across*edge,y=Math.floor(b/across)*edge
    for(let k=0;k<cells.length;k++){
      if(cells[k]<0)continue
      const o=6*((y+Math.floor(k/edge))*columns+x+k%edge)
      for(let e=0;e<6;e++)out[o+e]=index[cells[k]+e]
    }
  })
  return {index:out,rows,blocks:blocks.length}
}

// Height of the drawn surface at a point: the level selected there,
// split as the mesh splits it. NaN where nothing is selected or the
// page is not resident. Things that must stand on what the eye sees
// (distant trees, far props) ask this; collision asks heightField.
export function drawnSurface(pages,squares,tileOf){
  const {cells:size,cell,origin}=pages,grain=grainOf(squares),levels=cover(squares,grain)
  return (x,z)=>{
    const u=(x-origin[0])/cell,v=(z-origin[1])/cell
    const level=levels.get(Math.floor(v/grain)*65536+Math.floor(u/grain))
    if(level===undefined)return NaN
    const scale=2**level,a=u/scale,b=v/scale,tx=Math.floor(a/size),tz=Math.floor(b/size),tile=tileOf(level,tx,tz)
    if(!tile)return NaN
    const {n,border}=tileFrame(pages,level,tx,tz),p=Math.floor(a)-tx*size+border,q=Math.floor(b)-tz*size+border,o=q*n+p,H=tile.heights
    return surfaceAt(H[o],H[o+1],H[o+n],H[o+n+1],a-Math.floor(a),b-Math.floor(b))
  }
}
