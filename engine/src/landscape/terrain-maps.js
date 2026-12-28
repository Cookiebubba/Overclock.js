import {watershed} from './watershed.js'
import {rockfall} from './rockfall.js'
import {answersOf} from '../kept-answers.js'
import {pressed} from '../pressed.js'

// Optional colour for indirect light. Keep the working set to two
// rows. On reading the next row we know the centred slope of the last,
// including one-sided derivatives at the boundary. Use the same cover
// calculation as the streamed material, at the spacing of the light grid.
const names=['meadow','forest','high','shore','rock','snow','ice','water']
const reflectances=palette=>names.map(name=>{
  const rgb=palette[name]
  if(!Array.isArray(rgb)||rgb.length!==3||!Array.from(rgb).every(c=>Number.isFinite(c)&&c>=0&&c<=1))
    throw RangeError('Invalid terrain reflectance for '+name)
  return [...rgb]
})
// heights: rows of the grid from the row `first` on. slots: from `from` on.
function terrainColours(ground,{nx,cell,origin,heights,slots,first,from},palette){
  reflectances(palette)
  const stride=ground.recipe.climate.glaciers?.moraine||ground.recipe.range.talus?.depth?6:5
  const rows=new Float32Array(2*nx*stride)
  const b={}
  function record(i,j,s,soil){
    const k=((j&1)*nx+i)*stride
    rows[k]=s[1]
    rows[k+1]=s[2]
    rows[k+2]=s[5]
    rows[k+3]=s[9]??0
    rows[k+4]=s[10]??0
    if(stride>5)rows[k+5]=soil.cover
  }
  function shade(j){
    const back=j?1:0,front=j<nx-1?1:0
    for(let i=0;i<nx;i++){
      const k=(j-first)*nx+i,to=(j-from)*nx+i,at=((j&1)*nx+i)*stride
      const bank=rows[at+2],ice=rows[at+4]
      if(bank<0){slots[to]=7;continue}
      if(ice>1){slots[to]=6;continue}
      const left=i?1:0,right=i<nx-1?1:0
      const dx=(heights[k+right]-heights[k-left])/((right+left)*cell)
      const dz=(heights[k+front*nx]-heights[k-back*nx])/((front+back)*cell)
      const slope=Math.sqrt(dx*dx+dz*dz+rows[at])
      ground.biome(origin+i*cell,origin+j*cell,heights[k],slope,-dz/Math.sqrt(1+slope*slope),
        rows[at+1],bank,b,rows[at+3],cell,ice,stride>5?rows[at+5]:0)
      let best=0
      for(let n=1;n<6;n++)if(b[names[n]]>b[names[best]])best=n
      slots[to]=best
    }
  }
  return {record,shade}
}

// Regional illumination and weathering use the same elevations at the
// same scale, independent of the tiles resident around the viewer.
//
// A strip of them: the rows from `from` up to `to`, which is not in it.
// ground: watershed(recipe). {from, size, heights, slots (palette), loose (fall)}
// edge: metres from the middle to where the grid ends, instead of the edge of
// the world's own ground. The land goes on behind that as scenery
// (world-ground.js), and the lake mirrors it.
export function terrainStrip(ground,{cells=1024,fall=null,palette=null,edge=null}={},from=0,to=cells+1){
  if(!Number.isInteger(cells)||cells<2||cells>=8192)throw RangeError('Invalid terrain grid size')
  if(edge!==null&&!(Number.isFinite(edge)&&edge>0))throw RangeError('Invalid terrain grid edge')
  const {range}=ground.recipe,size=edge===null?ground.recipe.size:2*edge,half=size/2,nx=cells+1,cell=size/cells,rows=to-from
  const soil=ground.recipe.climate.glaciers?.moraine||range.talus?.depth?{}:null
  const loose=fall&&soil?new Uint8Array(nx*rows):null
  // A cover depends on the slope, and that on the rows on either side.
  const first=palette?Math.max(0,from-1):from,last=palette?Math.min(nx,to+1):to
  const heights=new Float32Array(nx*(last-first)),slots=palette?new Uint8Array(nx*rows):null
  const colour=palette?terrainColours(ground,{nx,cell,origin:-half,heights,slots,first,from},palette):null
  for(let j=first,k=0;j<last;j++){
    const own=j>=from&&j<to
    for(let i=0;i<nx;i++,k++){
      const s=ground.sample(i*cell-half,j*cell-half,cell,soil)
      heights[k]=s[0]
      if(loose&&own)loose[(j-from)*nx+i]=Math.round(255*soil.cover)
      if(colour)colour.record(i,j,s,soil)
    }
    if(colour&&j>from)colour.shade(j-1)
  }
  if(colour&&last===to)colour.shade(to-1)
  return {from,size,heights:last-first===rows?heights:heights.slice((from-first)*nx,(to-first)*nx),slots,loose}
}

// The whole grid from its strips, in any order: {terrain, loose}
export function joinTerrain({cells=1024,palette=null},strips){
  const nx=cells+1,[{size}]=strips,terrain={heights:new Float32Array(nx*nx),nx,nz:nx,cell:size/cells,origin:[-size/2,-size/2]}
  if(palette){terrain.slots=new Uint8Array(nx*nx);terrain.colours=reflectances(palette)}
  let loose=null
  for(const s of strips){
    terrain.heights.set(s.heights,s.from*nx)
    if(s.slots)terrain.slots.set(s.slots,s.from*nx)
    if(s.loose)(loose??=new Uint8Array(nx*nx)).set(s.loose,s.from*nx)
  }
  return {terrain,loose}
}
export function terrainFall(ground,fall,terrain,loose){
  return rockfall(terrain,fall,ground.recipe.range.style==='bedded'?ground.column:null,loose)
}

export function terrainMaps(recipe,options={}){
  const ground=watershed(recipe),{terrain,loose}=joinTerrain(options,[terrainStrip(ground,options)])
  return {terrain,fall:options.fall==null?null:terrainFall(ground,options.fall,terrain,loose)}
}

// The same from several workers (terrain-maps-worker.js, spawn() starts
// one). Each takes the next strip of rows as soon as it is done with one.
// What a run before this one wrote down (kept-answers.js) one of them unpacks.
export async function terrainMapsFrom(recipe,options={},{threads=6,strip=64,spawn}){
  const rows=(options.cells??1024)+1,strips=[],workers=[],answers=answersOf(spawn,{recipe,options}),began=performance.now()
  const took=()=>(performance.now()-began)*workers.length
  let next=0
  const ask=(worker,message,transfer=[])=>new Promise((resolve,reject)=>{
    worker.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data)
    worker.onerror=e=>reject(Error(e.message||'Terrain worker failed'))
    worker.onmessageerror=()=>reject(Error('Terrain worker response unreadable'))
    worker.postMessage(message,transfer)
  })
  async function lane(){
    const worker=spawn()
    workers.push(worker)
    for(let sent={recipe,options};next<rows;sent={}){
      const from=next
      next=Math.min(rows,from+strip)
      strips.push(await ask(worker,{...sent,from,to:next}))
    }
  }
  try{
    const kept=answers?.find('all')
    if(kept){
      workers.push(spawn())
      return await ask(workers[0],{kept},[kept.buffer])
    }
    await Promise.all(Array.from({length:Math.max(1,Math.min(threads,Math.ceil(rows/strip)))},lane))
    const {terrain,loose}=joinTerrain(options,strips)
    if(options.fall==null){
      const maps={terrain,fall:null}
      if(answers?.record)answers.add('all',await pressed(maps),took())
      return maps
    }
    // The first worker knows the ground already.
    const {pressed:note,...maps}=await ask(workers[0],{terrain,loose,...answers?.record&&{keep:true}},[terrain.heights.buffer,...terrain.slots?[terrain.slots.buffer]:[],...loose?[loose.buffer]:[]])
    if(note)answers.add('all',note.bytes,took())
    return maps
  }finally{for(const worker of workers)worker.terminate()}
}
