// Writers that put the liquid an engine already has into the one store
// (liquid-stack.js): a straight waterway between two banks (river.js), a
// surveyed course of sections (river-ribbon.js), what stands in the water
// (the waterline of shallows.js) and the liquid in a vessel or a basin
// (liquid.js). Once written, gameplay asks the store and the shared surface
// (liquid-surface.js) draws it, whatever wrote it.
//
// No GPU and no Three in here: it runs in Node and on a server.
import {liquidRegion,channel} from './liquid-stack.js'

// The channel of river.js's waterway(): banks at x = left and right, from
// z = start to end, its surface at `level`. It runs towards -z.
//   depth  metres in the middle        speed  metres a second in the middle
//   bed    (x,z) => ground height, when the real bed is known
export function waterwayRegion(way,{cell=.5,depth=1.2,speed=.67,kind=0,margin=1,bed=null,reach=0}={}){
  const {left,right,start,end,level}=way
  if(![left,right,start,end,level].every(Number.isFinite)||right<=left||end<=start)throw RangeError('Expected a waterway with banks, a range and a level')
  const pad=margin+reach
  const region=liquidRegion({origin:[left-pad,start-pad],cell,width:Math.ceil((right-left+2*pad)/cell),height:Math.ceil((end-start+2*pad)/cell),bed:level+1})
  const mid=(left+right)/2
  channel(region,{path:[[mid,end],[mid,start]],width:right-left,surface:level,depth,speed,kind,bed,reach})
  return region
}

// One region over surveyed courses: each a list of sections [x, y, z, w]
// down its middle line, y the height of the surface there. `width(section)`
// gives the metres from bank to bank (by default twice w, w being half the
// width as river-ribbon.js surveys it). Each course runs downhill, whichever
// way its sections are listed. `cells` bounds the size of the region: the
// cell grows past `cell` to keep under it. With a `bed`, the surveyed
// width is still dug to `depth` where the ground given stands above it
// (`dig`: false to leave it).
export function courseRegion(courses,{cell=.5,cells=600000,depth=1,speed=1,kind=0,bed=null,reach=0,dig=true,margin=2,width=s=>2*(s[3]??1.9)}={}){
  if(!Array.isArray(courses)||!courses.length)throw RangeError('Expected one course or more')
  let x0=Infinity,x1=-Infinity,z0=Infinity,z1=-Infinity,top=-Infinity
  for(const course of courses){
    if(!Array.isArray(course)||course.length<2)throw RangeError('Expected a course of two sections or more')
    for(const s of course){
      if(!Array.isArray(s)||s.length<3||!s.slice(0,3).every(Number.isFinite))throw RangeError('Expected sections of [x, y, z, w]')
      const half=width(s)/2+reach+margin
      x0=Math.min(x0,s[0]-half);x1=Math.max(x1,s[0]+half);z0=Math.min(z0,s[2]-half);z1=Math.max(z1,s[2]+half);top=Math.max(top,s[1])
    }
  }
  const size=Math.max(cell,Math.sqrt((x1-x0)*(z1-z0)/cells))
  const region=liquidRegion({origin:[x0,z0],cell:size,width:Math.ceil((x1-x0)/size),height:Math.ceil((z1-z0)/size),bed:top+1})
  courses.forEach((course,n)=>{
    const down=course[0][1]>=course.at(-1)[1]?course:course.slice().reverse()
    const pick=v=>Array.isArray(v)?v[n]:v
    channel(region,{path:down.map(s=>[s[0],s[2]]),width:down.map(width),surface:down.map(s=>s[1]),depth:pick(depth),speed:pick(speed),kind:pick(kind),bed,reach,dig})
  })
  return region
}

// A round basin of liquid: a well, a trough, a cauldron standing in the
// world, a puddle. Cells whose centre is within `radius` of the centre hold
// liquid from `floor` up to `surface`.
export function basin(region,{centre,radius,surface,floor,kind=0}){
  if(!(radius>0)||!(surface>floor))throw RangeError('Expected a radius above 0 and a surface above the floor')
  const level=Math.round(surface*1000),low=Math.round(floor*1000)
  let written=0
  for(let j=0;j<region.height;j++)for(let i=0;i<region.width;i++){
    const x=region.origin[0]+(i+.5)*region.cell,z=region.origin[1]+(j+.5)*region.cell
    if(Math.hypot(x-centre[0],z-centre[1])>=radius)continue
    const c=j*region.width+i
    region.bed[c]=low;region.depth[c]=level-low;region.flowX[c]=region.flowZ[c]=0;region.kind[c]=kind+1
    written++
  }
  region.touch()
  return written
}

// The region of the liquid in a vessel standing at [x,z]: a basin as wide
// as the vessel, from its floor up to where the liquid's plane is (the
// height liquidPlane() of liquid.js gives at rest). It is found by queries
// and can react with what is poured on it; a vessel being carried is not
// tracked (write it again where it is put down).
export function vesselRegion({centre,radius,surface,floor,kind=0,cell=null}){
  const size=cell??Math.max(.01,radius/4),n=Math.ceil(radius*2/size)+2
  const region=liquidRegion({origin:[centre[0]-n*size/2,centre[1]-n*size/2],cell:size,width:n,height:n,bed:surface+size})
  basin(region,{centre,radius,surface,floor,kind})
  return region
}

// What stands in the water: `pixels` is the mask shallows.js draws of the
// solid things cut by the waterline (waterline(grid,...): width x height
// bytes over grid.left, grid.start, cells of grid.dx by grid.dz). Cells of
// the region under it are made dry ground at the water's level, so piers,
// hulls and steps are not liquid to a query. Returns the cells dried.
export function waterlineDry(region,grid,pixels){
  let dried=0
  for(let j=0;j<region.height;j++)for(let i=0;i<region.width;i++){
    const c=j*region.width+i
    if(!region.kind[c])continue
    const x=region.origin[0]+(i+.5)*region.cell,z=region.origin[1]+(j+.5)*region.cell
    const a=Math.floor((x-grid.left)/grid.dx),b=Math.floor((z-grid.start)/grid.dz)
    if(a<0||b<0||a>=grid.width||b>=grid.height||!pixels[b*grid.width+a])continue
    region.bed[c]+=region.depth[c];region.depth[c]=0;region.flowX[c]=region.flowZ[c]=0;region.kind[c]=0;region.foam[c]=0
    dried++
  }
  if(dried)region.touch()
  return dried
}
