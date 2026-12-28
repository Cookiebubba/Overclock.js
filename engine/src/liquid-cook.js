// Liquid cooked ahead of time: a river, a lava flow, a lake that fills a
// hollow. Instead of drawing where the liquid lies and how fast it runs by
// hand, the springs are named, the simulation (liquid-sim.js) is run until
// what comes in is what goes out and nothing moves any more, and the cells
// it came to are kept: depth from the real ground, pools behind what stands
// in the way, fast shallow liquid over a sill, flow as it actually goes.
//
// It is the same simulation the game runs, on integers, so the cooked cells
// are the same on every machine, and a live simulation started from them
// with the same springs stays as it is until something disturbs it.
//
// No clock, no GPU, no files: it runs in a cook step, a worker or a page.
import {liquidRegion} from './liquid-stack.js'
import {liquidSim} from './liquid-sim.js'
import {bedFromMeshes} from './liquid-bed.js'
import {liquidTable} from './liquids.js'

const MAGIC=0x4b43514c,HEAD=11

// Cells a spring covers, by the rule the simulation uses (centres decide).
function covered(region,e){
  const [ax,az]=e.from??e.position,[bx,bz]=e.to??e.position,r=e.radius??region.cell
  const ox=region.origin[0],oz=region.origin[1],s=region.cell,w=region.width,h=region.height
  const i0=Math.max(0,Math.floor((Math.min(ax,bx)-r-ox)/s)),i1=Math.min(w-1,Math.floor((Math.max(ax,bx)+r-ox)/s))
  const j0=Math.max(0,Math.floor((Math.min(az,bz)-r-oz)/s)),j1=Math.min(h-1,Math.floor((Math.max(az,bz)+r-oz)/s))
  const dx=bx-ax,dz=bz-az,len=dx*dx+dz*dz
  let count=0
  for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
    const x=ox+(i+.5)*s-ax,z=oz+(j+.5)*s-az
    const t=len>0?Math.min(1,Math.max(0,(x*dx+z*dz)/len)):0
    const px=x-t*dx,pz=z-t*dz
    if(px*px+pz*pz<=r*r)count++
  }
  return count
}

// Run the liquid in `region` to rest and leave what it came to in it.
//   springs  [{position:[x,z] | from,to, radius, flow | amount, kind,
//            seconds}]: `flow` in cubic metres a second over the cells
//            covered (or `amount`, mm a tick in each); `seconds` to pour
//            for (a lake that is filled and left), else for ever (a river).
//   drains   [{position | from,to, radius, amount}]: where liquid leaves
//            inside the region (a river's mouth short of the edge, a
//            culvert): `amount` mm a tick from each cell covered (1000).
//   open     liquid leaves over the region's edge (a river runs on).
//   trace    (tick, volume, moved) at every check, for watching a long cook
//   drag     drag of the bed (liquid-sim.js): thin liquid runs slower
//            than deep, as a real stream does. 0: none.
//   most     seconds to give up after; `check` seconds between looks.
//   still    at rest when, between two looks, the liquid's volume changed
//            by less than this share and the depth of a wet cell by less
//            than `level` mm on average.
//   foam     {quiet, white, steep}: none below `quiet` m/s, full at
//            `white`; and full where the surface falls `steep` m in a metre.
//   dry      start from an empty bed, not from the liquid the region holds
//            (a surveyed channel is a good start and settles sooner).
//   coarse   k > 1: first run a grid of k times the cell to rest (k * k
//            fewer cells, and liquid crosses it in a k-th of the ticks),
//            then start the fine grid from that. For big rivers.
// Returns {rest, ticks, seconds, wet, volume (cubic metres), inflow (cubic
// metres a second), springs and drains (the events), rate, gain, drag (for a live
// simulation to go on with), sim}. Flow is the mean over the last look, which is steadier than
// one tick's.
export function cookLiquid(region,{table=null,springs=[],drains=[],open=true,rate=30,gain=48,drag=4800,core=null,most=240,check=2,still=.002,level=.5,dry=false,
  coarse=0,trace=null,foam={quiet:1.2,white:3,steep:.35}}={}){
  const n=region.width*region.height,w=region.width,h=region.height
  if(dry){region.depth.fill(0);region.kind.fill(0);region.flowX.fill(0);region.flowZ.fill(0);region.foam.fill(0)}
  let first=null
  if(coarse>1){
    const small=coarser(region,coarse)
    // A spring has to cover a cell of the coarse grid; its flow is kept.
    const wide=springs.map(s=>{
      const flow=s.flow??s.amount*covered(region,s)*region.cell*region.cell*rate/1000
      return {...s,flow,amount:undefined,radius:Math.max(s.radius??region.cell,.75*small.cell)}
    })
    first=cookLiquid(small,{table,springs:wide,drains:drains.map(d=>({...d,radius:Math.max(d.radius??region.cell,.75*small.cell)})),open,rate,gain:Math.max(1,Math.round(gain/(coarse*coarse))),drag,core,most,check,still,level,dry:false,coarse:0,foam})
    finer(small,region,coarse)
  }
  const sim=liquidSim(region,{table,rate,gain,drag,open,core,window:0,stride:1<<30})
  let inflow=0
  const events=springs.map((s,k)=>{
    const cells=covered(region,s)
    if(!cells)throw RangeError('liquid cook: spring '+k+' covers no cell of the region')
    const amount=s.amount??Math.max(1,Math.round(s.flow*1e9/(cells*region.cell*region.cell*1e6*rate)))
    inflow+=amount*cells*region.cell*region.cell*rate/1000
    const e={tick:0,id:k+1,radius:s.radius??region.cell,amount,kind:s.kind,ticks:s.seconds===undefined?-1:Math.round(s.seconds*rate)}
    if(s.from){e.from=s.from;e.to=s.to}else e.position=s.position
    sim.source(e)
    return e
  })
  const sinks=drains.map((d,k)=>{
    const e={tick:0,id:springs.length+k+1,radius:d.radius??region.cell,amount:d.amount??1000,ticks:-1}
    if(d.from){e.from=d.from;e.to=d.to}else e.position=d.position
    sim.sink(e)
    return e
  })
  const step=Math.max(1,Math.round(check*rate)),last=Math.round(most*rate)
  const before=new Int32Array(n)
  let volume=sim.total(),rest=false,calm=0
  while(sim.tick<last){
    before.set(region.depth)
    sim.stepTo(sim.tick+step)
    const now=sim.total()
    let moved=0,wet=0
    for(let c=0;c<n;c++){const d=region.depth[c];if(d>0||before[c]>0){wet++;moved+=Math.abs(d-before[c])}}
    const pouring=events.some(e=>e.ticks>=0&&e.ticks>sim.tick-step)
    const settled=wet>0&&Math.abs(now-volume)<=still*Math.max(now,1)&&moved/wet<=level
    volume=now
    // A spring that has stopped has to have stopped a look ago.
    trace?.(sim.tick,now,(moved/wet).toFixed(2))
    calm=settled&&!pouring?calm+1:0
    if(calm>=2){rest=true;break}
  }
  // The mean flow of one more look: the pipes of a rapid swing a little
  // from tick to tick, and a surface drawn from one tick's flow would too.
  const fx=new Float64Array(n),fz=new Float64Array(n)
  for(let t=0;t<step;t++){
    sim.stepTo(sim.tick+1)
    for(let c=0;c<n;c++){fx[c]+=region.flowX[c];fz[c]+=region.flowZ[c]}
  }
  let wet=0
  const mm=region.cell*1000
  for(let j=0,c=0;j<h;j++)for(let i=0;i<w;i++,c++){
    region.foam[c]=0
    if(!(region.depth[c]>0)){region.flowX[c]=0;region.flowZ[c]=0;continue}
    wet++
    const x=Math.round(fx[c]/step),z=Math.round(fz[c]/step)
    region.flowX[c]=x;region.flowZ[c]=z
    // Foam where it runs fast and where the surface falls away.
    const top=region.bed[c]+region.depth[c]
    let fall=0
    if(i>0&&region.depth[c-1]>0)fall=Math.max(fall,top-region.bed[c-1]-region.depth[c-1])
    if(i<w-1&&region.depth[c+1]>0)fall=Math.max(fall,top-region.bed[c+1]-region.depth[c+1])
    if(j>0&&region.depth[c-w]>0)fall=Math.max(fall,top-region.bed[c-w]-region.depth[c-w])
    if(j<h-1&&region.depth[c+w]>0)fall=Math.max(fall,top-region.bed[c+w]-region.depth[c+w])
    const speed=Math.hypot(x,z)/1000
    const fast=(speed-foam.quiet)/(foam.white-foam.quiet),steep=fall/mm/foam.steep
    region.foam[c]=Math.round(255*Math.min(1,Math.max(0,fast,steep>1?1:steep*steep)))
  }
  region.touch()
  return {rest,ticks:sim.tick,seconds:sim.tick/rate,wet,volume:sim.total()*region.cell*region.cell/1000,inflow,springs:events,drains:sinks,rate,gain,drag,sim,
    ...(first?{coarse:{rest:first.rest,ticks:first.ticks,seconds:first.seconds,wet:first.wet,cells:first.sim.region.width*first.sim.region.height}}:{})}
}

// The region at `k` times the cell: the bed and the liquid of each block of
// k x k cells as their mean, the kind of the block's deepest cell.
function coarser(region,k){
  const w=region.width,h=region.height,cw=Math.ceil(w/k),ch=Math.ceil(h/k)
  const small=liquidRegion({origin:region.origin,cell:region.cell*k,width:cw,height:ch})
  for(let J=0;J<ch;J++)for(let I=0;I<cw;I++){
    let bed=0,depth=0,count=0,deep=0,kind=0
    for(let j=J*k;j<Math.min(h,J*k+k);j++)for(let i=I*k;i<Math.min(w,I*k+k);i++){
      const c=j*w+i,d=region.kind[c]?region.depth[c]:0
      bed+=region.bed[c];depth+=d;count++
      if(d>deep){deep=d;kind=region.kind[c]}
    }
    const C=J*cw+I
    small.bed[C]=Math.round(bed/count);small.depth[C]=kind?Math.round(depth/count):0;small.kind[C]=small.depth[C]>0?kind:0
  }
  return small
}

// The coarse result as the start of the fine cook: under a wet coarse cell
// each fine cell is filled to the coarse surface (dry where its own bed
// stands above it).
function finer(small,region,k){
  const w=region.width,h=region.height,cw=small.width
  for(let j=0,c=0;j<h;j++)for(let i=0;i<w;i++,c++){
    const C=Math.floor(j/k)*cw+Math.floor(i/k),kind=small.depth[C]>0?small.kind[C]:0
    const d=kind?small.bed[C]+small.depth[C]-region.bed[c]:0
    region.depth[c]=d>0?d:0;region.kind[c]=d>0?kind:0
    region.flowX[c]=d>0?small.flowX[C]:0;region.flowZ[c]=d>0?small.flowZ[C]:0;region.foam[c]=0
  }
}

// The cooked liquid of a region as bytes, to keep beside the cooked scene:
// the rectangle that is wet, 8 bytes a cell (depth in mm to 65.5 m, flow in
// mm a second, kind, foam), and with `bed` the ground under it (4 bytes a
// cell more; needed where a reaction made ground, or where the loader has
// no ground of its own to put under it). `whole`: every cell, not only the
// wet rectangle, so that with `bed` the loader has all the ground a live
// simulation needs.
export function packLiquid(region,{bed=false,whole=false}={}){
  const w=region.width,h=region.height
  let i0=w,j0=h,i1=-1,j1=-1
  if(whole){i0=0;j0=0;i1=w-1;j1=h-1}
  else for(let j=0,c=0;j<h;j++)for(let i=0;i<w;i++,c++)if(region.depth[c]>0&&region.kind[c]){
    if(i<i0)i0=i;if(i>i1)i1=i;if(j<j0)j0=j;if(j>j1)j1=j
  }
  const bw=i1<i0?0:i1-i0+1,bh=i1<i0?0:j1-j0+1,m=bw*bh
  const bytes=new Uint8Array(HEAD*4+m*8+(bed?m*4:0))
  const head=new Int32Array(bytes.buffer,0,HEAD)
  head.set([MAGIC,1,w,h,Math.round(region.cell*1e6),Math.round(region.origin[0]*1000),Math.round(region.origin[1]*1000),bw?i0:0,bw?j0:0,bw,bh])
  const view=new DataView(bytes.buffer)
  let o=HEAD*4
  for(let j=0;j<bh;j++)for(let i=0;i<bw;i++,o+=8){
    const c=(j0+j)*w+i0+i,d=region.kind[c]?Math.min(65535,region.depth[c]):0
    view.setUint16(o,d,true)
    view.setInt16(o+2,d?Math.max(-32768,Math.min(32767,region.flowX[c])):0,true)
    view.setInt16(o+4,d?Math.max(-32768,Math.min(32767,region.flowZ[c])):0,true)
    bytes[o+6]=d?region.kind[c]:0;bytes[o+7]=d?region.foam[c]:0
  }
  if(bed)for(let j=0;j<bh;j++)for(let i=0;i<bw;i++,o+=4)view.setInt32(o,region.bed[(j0+j)*w+i0+i],true)
  return bytes
}

// Put packed liquid back: into `region` (the same grid, with its ground
// already in its bed) or into a new one. Liquid the region held is gone.
export function unpackLiquid(bytes,region=null){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  const head=k=>view.getInt32(k*4,true)
  if(bytes.byteLength<HEAD*4||head(0)!==MAGIC||head(1)!==1)throw RangeError('liquid cook: not packed liquid')
  const w=head(2),h=head(3),cell=head(4)/1e6,i0=head(7),j0=head(8),bw=head(9),bh=head(10),m=bw*bh
  const bed=bytes.byteLength===HEAD*4+m*12
  if(!bed&&bytes.byteLength!==HEAD*4+m*8)throw RangeError('liquid cook: packed liquid is cut short')
  region??=liquidRegion({origin:[head(5)/1000,head(6)/1000],cell,width:w,height:h})
  if(region.width!==w||region.height!==h||Math.abs(region.cell-cell)>1e-6)throw RangeError('liquid cook: packed for a grid of '+w+' x '+h+' cells of '+cell+' m')
  region.depth.fill(0);region.kind.fill(0);region.flowX.fill(0);region.flowZ.fill(0);region.foam.fill(0)
  let o=HEAD*4
  for(let j=0;j<bh;j++)for(let i=0;i<bw;i++,o+=8){
    const c=(j0+j)*w+i0+i
    region.depth[c]=view.getUint16(o,true);region.flowX[c]=view.getInt16(o+2,true);region.flowZ[c]=view.getInt16(o+4,true)
    region.kind[c]=bytes[o+6];region.foam[c]=bytes[o+7]
  }
  if(bed)for(let j=0;j<bh;j++)for(let i=0;i<bw;i++,o+=4)region.bed[(j0+j)*w+i0+i]=view.getInt32(o,true)
  region.touch()
  return region
}

// The liquid step of a scene cook: for each region named, the bed from the
// scene's own triangles (liquid-bed.js), the liquid run to rest, and the
// bytes to keep beside the cooked scene. Pure: the same meshes, instances
// and specs give the same bytes on every machine.
//   specs    [{name, origin: [x, z], cell, width, height (cells),
//            base (metres: the bed where the scene has no geometry),
//            bed: {above, headroom, step} (liquid-bed.js),
//            springs, drains, and any other option of cookLiquid}]
//   meshes, instances   as cookMeshes and collectMeshes have them.
//   table    the liquids (liquids.js; its own by default).
// Returns [{name, grid: {origin, cell, width, height}, bytes (packLiquid,
// whole, with its bed), live: {springs, drains, rate, gain, drag, open}
// (what a live simulation goes on with), report: {rest, seconds, ticks,
// wet, volume, inflow, coarse, covered, walls, none}}].
export function cookLiquids(specs,{meshes,instances,table=null,core=null,accept=null}={}){
  return specs.map(({name,origin,cell,width,height,base=0,bed={},springs=[],drains=[],open=true,...rest})=>{
    const region=liquidRegion({origin,cell,width,height,bed:base})
    const ground=bedFromMeshes(region,meshes,instances,{accept,...bed})
    const out=cookLiquid(region,{table:table??liquidTable(),core,springs,drains,open,dry:true,...rest})
    return {name,grid:{origin:[origin[0],origin[1]],cell,width,height},bytes:packLiquid(region,{bed:true,whole:true}),
      live:{springs:out.springs,drains:out.drains,rate:out.rate,gain:out.gain,drag:out.drag,open},
      report:{rest:out.rest,seconds:out.seconds,ticks:out.ticks,wet:out.wet,volume:out.volume,inflow:out.inflow,...(out.coarse?{coarse:out.coarse}:{}),
        covered:ground.covered,walls:ground.walls,none:ground.none}}
  })
}
