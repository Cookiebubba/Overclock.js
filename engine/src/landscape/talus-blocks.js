import {hash,noise} from './noise.js'
import {nearby} from './nearby.js'
import {stoneJoints,blockProfile,blockClearance} from './stone-joints.js'
import {stoneExposure} from './stone-exposure.js'

const ramp=(a,b,x)=>{
  const t=Math.min(1,Math.max(0,(x-a)/(b-a)))
  return t*t*(3-2*t)
}

// Halfway between the sizes of boulders and cobbles. Use the same
// region, transform, stone models and page owner as the boulders.
// Each coarse cell owns four smaller sites.
export function talusBlocks(ground,recipe,pitch,shards,stride,primary,supported,split){
  const {packing,compaction,density,scree,burial,tint,forms}=recipe
  const {seed,datum,insets,climate}=ground.recipe
  const step=pitch*.5,edge=-ground.manifest.origin[0],soil={}
  const rate=packing*density*Math.min(1,scree)
  const draw=(i,j,n)=>hash(i,j,seed+2598+n)/4294967296
  function coordinate(i,t){
    // Scatter over the parent square before pushing pairs apart.
    // Starting each stone inside a quadrant can leave regular rows.
    if(!compaction)return Math.fround(step*(i+.012+.976*t))
    return Math.fround(pitch*(Math.floor(i/2)+.01+.98*t))
  }
  const original=nearby(step,(i,j)=>{
    const x=coordinate(i,draw(i,j,0))
    const z=coordinate(j,draw(i,j,1))
    const turn=Math.fround(draw(i,j,5)),a=turn*2*Math.PI
    return {x,z,w:.54+.93*draw(i,j,2)**1.15,l:.61+.4*draw(i,j,3),turn,c:Math.cos(a),s:Math.sin(a)}
  },1024)
  // Cache only original boulders. Asking which neighbour is already
  // present must never cause it to ask about this block in return.
  const models=[]
  const coarse=nearby(pitch,(i,j)=>{
    const p=primary(i,j)
    if(!p.length)return null
    const index=p[13]-forms
    if(index>=0){
      const shell=models[index]??=stoneJoints(recipe,index)
      return {x:p[0],y:p[1],z:p[2],w:p[3],planes:blockProfile(shell,p,0)}
    }
    const a=p[6]*2*Math.PI
    return {x:p[0],z:p[2],w:p[3],l:p[5],c:Math.cos(a),s:Math.sin(a)}
  },512)
  // Move all stones twice. Each pass reads only the previous one,
  // whatever the order in which pages arrive.
  // Reflect the small excess at a parent boundary to keep ownership.
  function fold(i,x){
    const mid=step*(2*Math.floor(i/2)+1)
    const d=x-mid,limit=.993*step
    return Math.fround(Math.abs(d)>limit?mid+2*Math.sign(d)*limit-d:x)
  }
  function displace(previous){
    return nearby(step,(i,j)=>{
      const p=previous.page(i,j)
      let dx=0,dz=0
      const a0=2*Math.floor((p.x-step)/pitch),a1=2*Math.floor((p.x+step)/pitch)+1
      const b0=2*Math.floor((p.z-step)/pitch),b1=2*Math.floor((p.z+step)/pitch)+1
      for(let b=b0;b<=b1;b++)for(let a=a0;a<=a1;a++){
        if(a===i&&b===j)continue
        const q=previous.page(a,b)
        const u=p.x-q.x,v=p.z-q.z,d2=u*u+v*v
        if(!d2||d2>=step*step)continue
        const push=.43*(step/Math.sqrt(d2)-1)
        dx+=u*push
        dz+=v*push
      }
      // A primary block is fixed. Use its width to estimate a way
      // out, then test the actual tilted planes at the new position.
      coarse.visit(p.x,p.z,1.07*pitch,q=>{
        if(!q)return false
        const u=p.x-q.x,v=p.z-q.z,d2=u*u+v*v
        const r=.48*q.w+.48*step
        if(!d2||d2>=r*r)return false
        const push=.79*(r/Math.sqrt(d2)-1)
        dx+=u*push
        dz+=v*push
        return false
      })
      const scale=.41*step/Math.max(.41*step,Math.hypot(dx,dz))
      return {...p,x:fold(i,p.x+dx*scale),z:fold(j,p.z+dz*scale)}
    },1024)
  }
  const centres=compaction?displace(displace(original)):original
  // Diameter projected onto an axis, scaled by that axis's length.
  const width=(p,u,v)=>Math.hypot(u*p.c-v*p.s,p.l*(u*p.s+v*p.c))
  function beside(p,y,span){
    // The largest existing slab can reach a full width off axis.
    // Add the new block's radius. On angular rock use its real tilted
    // faces, so a short edge cannot hide the new block under a lip.
    coarse.visit(p.x,p.z,1.85*pitch,q=>{
      if(!q)return false
      const u=p.x-q.x,v=p.z-q.z,d=u*u+v*v
      if(q.planes){
        if(d>(q.w+.5*span)**2)return false
        span=Math.min(span,2*blockClearance(q.planes,u,y-q.y,v))
        return span<.29*step
      }
      const gap=d-.49*Math.hypot(q.w*(u*q.c-v*q.s),q.l*(u*q.s+v*q.c))
      span=gap<=0?0:Math.min(span,2*gap/width(p,u,v))
      return span<.29*step
    })
    return span
  }

  const maximum=1.31*step,minimum=.29*step
  // Reserve the body of a stone. A thin part of the rough rim
  // can cross its neighbour in a tightly packed pile.
  const radius=compaction?.428:.46
  // Largest width allowed by the fixed boulders. Cache this limit,
  // never a result that depends on another stone of the same size.
  function available(i,j,p){
    if(p.free!==undefined)return p.free
    const {x,z}=p,chance=draw(i,j,4)
    if(chance>=rate||Math.abs(x)>edge||Math.abs(z)>edge)return p.free=0
    const g=ground.groundAt(x,z)
    const cover=g.talus*ramp(1,.54,g.slope)*(1-g.biome.snow)
    if(!cover||chance>=cover*rate)return p.free=0
    p.g=g
    const free=beside(p,g.height,maximum)
    return p.free=free<minimum?0:free
  }
  function room(i,j,p){
    let span=available(i,j,p)
    if(!span)return 0
    // The widest pair spans 2 * .46 * 1.31 * 1.01 intervals.
    const reach=1.34*step
    const a0=2*Math.floor((p.x-reach)/pitch),a1=2*Math.floor((p.x+reach)/pitch)+1
    const b0=2*Math.floor((p.z-reach)/pitch),b1=2*Math.floor((p.z+reach)/pitch)+1
    for(let b=b0;b<=b1;b++)for(let a=a0;a<=a1;a++){
      if(a===i&&b===j)continue
      const q=centres.page(a,b)
      const u=p.x-q.x,v=p.z-q.z,d=u*u+v*v
      if(d>reach*reach)continue
      if(!d)return 0
      const left=width(p,u,v),right=width(q,u,v)
      let limit=d*p.w/radius/(p.w*left+q.w*right)
      if(limit>=span)continue
      // If a neighbour is absent or fits only a smaller piece,
      // it cannot use its share. Leave exactly what it can use.
      if(compaction){
        const free=available(a,b,q)
        if(!free)continue
        limit=Math.max(limit,(d/radius-free*right)/left)
      }
      span=Math.min(span,limit)
      if(span<minimum)return 0
    }
    return span
  }

  function add(i,j,data,k,ages){
    const p=centres.page(i,j),{x,z}=p
    const w=room(i,j,p)
    if(!w)return false
    const g=p.g
    for(const pad of insets)if((x-pad.centre[0])**2+(z-pad.centre[1])**2<(pad.radius+w)**2)return false
    const {normal,rock,height,slope}=g
    if(!supported(x,z,w,height,normal,slope))return false
    const seam=noise((x-.29*z)/4.19,(z+.29*x)/7.84,seed+531)
    const thick=w*(.38+.45*draw(i,j,6))*(rock==='shale'?.63:rock==='slab'?.86:1)
    const tilt=.43+.34*draw(i,j,7)
    const colour=tint[rock],value=.77+1.04*draw(i,j,8)+.52*seam,heat=(draw(i,j,9)-.5)*.69+.7*seam
    const shard=shards&&draw(i,j,10)<recipe.fracture
    data[k]=x;data[k+1]=height+thick*(.59-burial+.25*(draw(i,j,11)-.5));data[k+2]=z
    data[k+3]=w;data[k+4]=thick;data[k+5]=w*p.l
    data[k+6]=p.turn
    data[k+7]=normal[0]+tilt*(draw(i,j,12)-.5)
    data[k+8]=normal[1]
    data[k+9]=normal[2]+tilt*(draw(i,j,13)-.5)
    data[k+10]=colour[0]*value*(1+.49*heat)
    data[k+11]=colour[1]*value*(1+.13*heat)
    data[k+12]=colour[2]*value*(1-.5*heat)
    data[k+13]=shard?forms+Math.floor(shards*draw(i,j,14)):Math.floor(forms*draw(i,j,15)*.56)
    if(shard&&split)split(data,k,g,true)
    if(ages)ages.push(stoneExposure(seed,x,z,data[k+3],height-datum-climate.treeLine,g.bank,g.snowDepth??0,false))
    return true
  }

  return (i,j,data,k,ages)=>{
    // Only expand a parent cell whose centre receives a dry pile.
    // This avoids visiting four fine sites on every meadow page.
    if(i*pitch>=edge||j*pitch>=edge||(i+1)*pitch<=-edge||(j+1)*pitch<=-edge)return k
    ground.sample((i+.5)*pitch,(j+.5)*pitch,.5,soil)
    if(!soil.talus)return k
    for(let b=0;b<2;b++)for(let a=0;a<2;a++)
      if(add(2*i+a,2*j+b,data,k,ages))k+=stride
    return k
  }
}
