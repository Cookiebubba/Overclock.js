import {degreesOf} from '../physics/turns.js'
import {range} from './materials.js'
import {block} from './bed.js'

// Pass to sim.add() on the physics authority. A fresh snapshot every time
// because the physics shapes can retain the original array. A coarser
// stride preserves the two endpoints even on a non-divisible grid.
export function groundCollider(ground,{matter='soil',stride=1,grid:g=ground.grid}={}){
  if(!Number.isSafeInteger(stride)||stride<1)throw RangeError('Invalid ground collider stride')
  if(!g||![g.x0,g.z0,g.cell].every(Number.isFinite)||g.cell<=0||
    ![g.nx,g.nz].every(n=>Number.isSafeInteger(n)&&n>=2)||g.nx*g.nz>1048576)
    throw RangeError('Expected a ground collision grid')
  const direct=g===ground.grid&&stride===1
  const nx=Math.ceil((g.nx-1)/stride)+1,nz=Math.ceil((g.nz-1)/stride)+1
  const sx=(g.nx-1)*g.cell/(nx-1),sz=(g.nz-1)*g.cell/(nz-1)
  const heights=new Float32Array(nx*nz)
  for(let j=0;j<nz;j++)for(let i=0;i<nx;i++){
    const k=i+j*nx
    const h=direct?ground.data[4*k]:ground.heightAt(g.x0+i*sx,g.z0+j*sz)
    if(!Number.isFinite(h))throw RangeError('Outside ground collision grid')
    heights[k]=h
  }
  return {type:'still',at:[g.x0,0,g.z0],matter,shape:{type:'heights',nx,nz,cell:[sx,sz],heights}}
}

// A changed column can also affect interpolated heights one cell away.
// Read the affected rectangles, copying the old field only on a real change.
function localCollider(ground,region,current){
  const {shape,at:[x0,,z0]}=current,{nx,nz,cell:[sx,sz]}=shape
  const {cell}=ground
  let heights
  region.eachChange((x,z)=>{
    const left=Math.max(0,Math.floor(((x-1)*cell-x0)/sx))
    const top=Math.max(0,Math.floor(((z-1)*cell-z0)/sz))
    const right=Math.min(nx-1,Math.ceil(((x+block)*cell-x0)/sx))
    const bottom=Math.min(nz-1,Math.ceil(((z+block)*cell-z0)/sz))
    for(let j=top;j<=bottom;j++)for(let i=left;i<=right;i++){
      const k=i+j*nx,h=Math.fround(ground.heightAt(x0+i*sx,z0+j*sz))
      if(!Number.isFinite(h))throw RangeError('Outside ground collision grid')
      if(h===shape.heights[k])continue
      heights??=shape.heights.slice()
      heights[k]=h
    }
  })
  return heights?{...current,shape:{...shape,heights}}:null
}

// A fixed collision footprint owned by the game, independent of cameras.
// Refresh between physics steps on the agreed ground tick. Box3D retains
// the old heights, so install the new snapshot before retiring the old one.
export function groundSupport(sim,ground,options={}){
  const settings={...options}
  if(options.grid&&options.grid!==ground.grid)settings.grid={...options.grid}
  let current=groundCollider(ground,settings),id=sim.add(current)
  let region,pageLimit
  if(ground.region){
    const {x0,z0,nx,nz,cell}=settings.grid
    const i=Math.floor(x0/ground.cell),j=Math.floor(z0/ground.cell)
    const right=Math.ceil((x0+(nx-1)*cell)/ground.cell),bottom=Math.ceil((z0+(nz-1)*cell)/ground.cell)
    region=ground.region(i-1,j-1,right-i+2,bottom-j+2,true)
    region.drain() // the initial snapshot includes all existing edits
    // Page rectangles can overlap, especially on a coarse field. Include
    // both rounded endpoints when bounding the samples in each rectangle.
    const {cell:[sx,sz],heights}=current.shape,span=(block+1)*ground.cell
    const perPage=(Math.ceil(span/sx)+2)*(Math.ceil(span/sz)+2)
    pageLimit=Math.floor(heights.length/perPage)
  }
  const revision=()=>region?.revision??ground.version
  let seen=revision(),climate=region?.climate
  function update(){
    if(id===null||seen===revision())return false
    let next
    if(region&&climate===region.climate&&region.changedPages<=pageLimit){
      next=localCollider(ground,region,current)
    }else{
      // A wide edit favours one pass. Snowfall and thaw can change even
      // untouched columns.
      next=groundCollider(ground,settings)
      if(next.shape.heights.every((h,k)=>h===current.shape.heights[k]))next=null
    }
    if(next){
      const previous=id
      id=sim.add(next)
      current=next
      sim.remove(previous)
    }
    // Keep the changes queued if sampling or adding the new field failed.
    region?.drain()
    climate=region?.climate
    seen=revision()
    return !!next
  }
  return {get id(){return id},update,dispose(){
    if(id===null)return
    region?.dispose()
    sim.remove(id)
    id=current=null
  }}
}

// One per rigid body. Box3D may give several contacts on one support.
// Combine their vertical loads in newtons at the centre of pressure. An
// object which comes to rest does not keep punching holes while asleep.
export function groundLoad({support,radius=.08,spacing=radius*.65}={}){
  range(radius,'radius',.001,100)
  range(spacing,'distance',.0001,100)
  let last
  return function load(contacts){
    let x=0,z=0,force=0,standing=false
    const ref=support?.id??support
    for(const c of contacts){
      if(ref!==undefined&&c.thing!==ref)continue
      if(Math.abs(c.normal[1])<.35)continue
      standing=true
      const vertical=c.force*Math.abs(c.normal[1])
      if(!(vertical>0))continue
      force+=vertical
      x+=c.at[0]*vertical
      z+=c.at[2]*vertical
    }
    if(!standing)last=null
    if(!force)return null
    x/=force;z/=force
    if(last&&(x-last.x)**2+(z-last.z)**2<spacing**2)return null
    last={x,z}
    return {type:'object',x,z,radius,kg:Math.min(1e6,force/9.81)}
  }
}

// One tracker per walker or wheel. Feed sim.walking(id) or the position
// of the axle with a grounded flag, at fixed physics ticks on the authority.
// The returned descriptions can be routed to any overlapping patch.
// No interpolation across jumps, teleports or a change of support.
export function groundTracks({type='foot',spacing=type==='foot'?.62:.095,stance=.085,
                              teleport=2,support,...tool}={}){
  if(type!=='foot'&&type!=='wheel')throw RangeError('Expected foot or wheel tracks')
  range(spacing,'step',.01,3)
  range(stance,'stance',0,.8)
  range(teleport,'teleport',spacing,100)
  let last=null,due=0,side=-1,phase=0
  return function track(state){
    if(!state?.standing){last=null;return []}
    const [x,,z]=state.at
    range(x,'x',-1e7,1e7);range(z,'z',-1e7,1e7)
    const dx=last?x-last.x:0,dz=last?z-last.z:0
    const distance=Math.sqrt(dx*dx+dz*dz)
    const start=last
    // A new physics ID for the same height field continues the stroke.
    // A step onto a different support still breaks it.
    const ground=state.ground!=null&&state.ground===support?.id?support:state.ground
    last={x,z,ground}
    if(!start||distance>teleport||start.ground!==ground){
      due=type==='wheel'?spacing*.5:spacing*.25
      phase=0
      return []
    }
    if(distance<1e-9)return []
    const ux=dx/distance,uz=dz/distance,heading=degreesOf(dx,dz),out=[]
    while(due<=distance+1e-9){
      const a=start.x+ux*due,b=start.z+uz*due
      if(type==='foot'){
        out.push({...tool,type,x:a+uz*side*stance,z:b-ux*side*stance,heading:heading+side*6,side})
        side=-side
      }else out.push({length:spacing*1.18,overlap:spacing*.18,...tool,type,x:a,z:b,heading,phase:phase+due})
      due+=spacing
    }
    due-=distance
    phase+=distance
    return out
  }
}
