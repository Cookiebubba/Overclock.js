import {nearby} from './nearby.js'
import {hash,noise} from './noise.js'
import {forest,treeStride} from './forest.js'
import {depositLayer,stoneStride} from './deposits.js'
import {washedSettings} from './washed-wood.js'
import {wrackPages,wrackSettings} from './drift-branches.js'
import {groundSection,restingSpan} from './resting-span.js'

// Midpoint, full vector from butt to tip, diameter, roll in turns,
// model and tint. The owning square is the one under the midpoint.
// Sizes, placement and priority are independent of the model library.
export const woodStride=10
const size=32
const clamp=v=>Math.min(1,Math.max(0,v))
const mix=(a,b,t)=>a+(b-a)*t
const ramp=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t)}
const range=(x,a,b)=>Number.isFinite(x)&&x>=a&&x<=b
const interval=(v,a,b)=>Array.isArray(v)&&v.length===2&&range(v[0],a,b)&&range(v[1],v[0],b)

export function woodRecipe({reach=105,woods={},shore={}}={}){
  if(!range(reach,12,400))throw RangeError('Invalid deadwood reach')
  const band=(s,beached)=>{
    const {asset=beached?'drift':'snag',forms=6,density=beached?.64:.23,
      length=beached?[1.4,7.2]:[3.6,12.8],diameter=beached?[.095,.42]:[.19,.55],
      burial=beached?.14:.24}=s
    if(typeof asset!=='string'||!asset.trim()||!Number.isInteger(forms)||!range(forms,1,32)||
       !range(density,0,1)||!interval(length,.48,18)||!interval(diameter,.03,.92)||!range(burial,0,.72))
      throw RangeError('Invalid deadwood band')
    const band={asset,forms,density,length:[...length],diameter:[...diameter],burial}
    if(s.wash!==undefined){
      if(!beached)throw RangeError('Invalid washed wood band')
      band.wash=washedSettings(s.wash)
    }
    if(s.stranding!==undefined){
      const {spacing=8,alignment=.35}=s.stranding??{}
      if(!beached||!s.stranding||typeof s.stranding!=='object'||Array.isArray(s.stranding)||
         !range(spacing,1,32)||!range(alignment,0,1))throw RangeError('Invalid wood stranding')
      band.stranding={spacing,alignment}
      if(s.stranding.wrack!==undefined)band.stranding.wrack=wrackSettings(s.stranding.wrack)
    }
    return band
  }
  return {reach,woods:band(woods,false),shore:band(shore,true)}
}

// Distance from a point to the horizontal spine of a trunk.
function distance(p,x,z){
  const a=x-p.x,b=z-p.z
  const t=Math.min(.5,Math.max(-.5,(a*p.dx+b*p.dz)/p.square))
  return (a-p.dx*t)**2+(b-p.dz*t)**2
}

// Intersecting axes, or one segment end inside the other's capsule.
export function woodOverlap(p,q){
  const x=p.x-q.x,z=p.z-q.z
  const d=p.dx*q.dz-p.dz*q.dx
  if(d&&Math.abs(x*q.dz-z*q.dx)*2<=Math.abs(d)&&Math.abs(x*p.dz-z*p.dx)*2<=Math.abs(d))return true
  const limit=(p.radius+q.radius)**2
  for(const t of [-.5,.5]){
    if(distance(p,q.x+q.dx*t,q.z+q.dz*t)<limit||
       distance(q,p.x+p.dx*t,p.z+p.dz*t)<limit)return true
  }
  return false
}

function direction(ground,x,z,u,v,beached,aligned){
  // A preferred strand line follows the actual shore, including
  // islands, turns and the lake mouth. Allow some pieces to strand
  // obliquely or point out into the water.
  if(beached&&(aligned!==undefined||Math.abs(v)<.86)){
    const at=(i,j)=>ground.sample(i,j)[5]
    const a=at(x+1,z)-at(x-1,z),b=at(x,z+1)-at(x,z-1)
    const side=u<0?-1:1
    // In a stranded group the main stem may be broadside to the
    // flow. Measure both heading distributions from the local bank.
    const angle=v*(aligned?.42:Math.PI*.5)
    const along=aligned===undefined?side:side*Math.cos(angle)
    const cross=aligned===undefined?v*.48:Math.sin(angle)
    u=b*along+a*cross
    v=-a*along+b*cross
  }
  const length=Math.sqrt(u*u+v*v)
  return length>1e-6?[u/length,v/length]:[1,0]
}

// A worker can reconstruct the same underlying placements for its own
// smaller pages without depending on the camera or the order of loads.
export function woodSource(ground,{settings,stand,stones}){
  const trees=stand&&forest(ground,stand)
  const boulders=stones&&depositLayer(ground,stones,'boulders')
  const cobbles=settings?.shore?.stranding?.wrack&&stones?.cobbles&&depositLayer(ground,stones,'cobbles')
  return deadwood(ground,settings,{trees,boulders,cobbles})
}

export const woodRadius=(diameter,t)=>diameter*(.61-.18*t)
export function woodClearance({margin=.014,edge=.193}={}){
  if(![margin,edge].every(v=>range(v,0,5)))throw RangeError('Invalid log clearance')
  return {margin,edge}
}

export function underWood(source,clearance){
  const {margin}=woodClearance(clearance)
  const logs=nearby(source.size,source.page,64)
  const {woods,shore}=source.recipe
  const wrack=shore.stranding?.wrack
  const reach=Math.max(woods.length[1],shore.length[1],wrack?.length[1]??0)*.5+margin+
    woodRadius(Math.max(woods.diameter[1],shore.diameter[1],wrack?.diameter[1]??0),0)
  return (x,z,pad=0)=>logs.visit(x,z,reach+pad,a=>{
    for(let i=0;i<a.length;i+=woodStride){
      const u=x-a[i],v=z-a[i+2],dx=a[i+3],dz=a[i+5]
      const t=clamp(.5+(u*dx+v*dz)/(dx*dx+dz*dz))
      const radius=woodRadius(a[i+6],t)+margin+pad
      if((u-(t-.5)*dx)**2+(v-(t-.5)*dz)**2<radius*radius)return true
    }
    return false
  })
}

export function deadwood(ground,settings,{trees,boulders,cobbles}={}){
  const recipe=woodRecipe(settings)
  const edge=-ground.manifest.origin[0],{seed,insets}=ground.recipe
  // A woodland site requires a nearby mature stem. Without a tree
  // source only beached pieces can be present.
  const stems=trees&&nearby(trees.size,trees.page,24)
  const rocks=boulders&&nearby(boulders.size,boulders.page,144)
  const models=[],bands=[]
  for(const [kind,step,salt] of [['woods',4,831],['shore',2,856]]){
    const s=recipe[kind]
    if(!s.density)continue
    const first=models.length
    for(let form=0;form<s.forms;form++)models.push({kind,asset:s.asset,form,forms:s.forms})
    const draw=(i,j,r)=>hash(i-3497,j+7919,seed+salt+r)/4294967296
    bands.push({s,first,draw,step,beached:kind==='shore'})
  }
  const wrack=recipe.shore.density&&recipe.shore.stranding?.wrack
  const firstBranch=models.length
  if(wrack?.density)for(let form=0;form<wrack.forms;form++)
    models.push({kind:'wrack',asset:wrack.asset,form,forms:wrack.forms})
  function free(p,beached){
    const {x,z,radius}=p
    const reach=Math.sqrt(p.square)*.5+radius
    if(insets.some(site=>distance(p,...site.centre)<(site.radius+2*radius)**2))return false
    let mature=false
    if(stems?.visit(x,z,Math.max(10,reach+2),a=>{
      for(let k=0;k<a.length;k+=treeStride){
        const height=a[k+3]
        if(height>7&&(a[k]-x)**2+(a[k+2]-z)**2<100)mature=true
        if(distance(p,a[k],a[k+2])<(radius+.075+height*.014*a[k+5])**2)return true
      }
    }))return false
    if(!beached&&!mature)return false
    if(rocks?.visit(x,z,reach+2,a=>{
      for(let k=0;k<a.length;k+=stoneStride)
        if(distance(p,a[k],a[k+2])<(radius+.52*a[k+3])**2)return true
    }))return false
    return true
  }
  function propose(band,i,j,out){
    const {s,first,step,draw,beached}=band
    const chance=draw(i,j,0)
    if(chance>=s.density)return
    const x=Math.fround((i+draw(i,j,1))*step),z=Math.fround((j+draw(i,j,2))*step)
    if(Math.abs(x)>=edge-1||Math.abs(z)>=edge-1)return
    const field=ground.sample(x,z),raw=field[5],rise=field[0]-field[4]
    const bank=s.stranding?ground.shoreDistance(x,z,raw):raw
    if(beached?(bank<-.85||bank>5.8||rise<-.23||rise>.84):bank<4)return
    const g=ground.groundAt(x,z)
    const patch=noise(x/32,z/30,seed+891)+.45*noise(x/9,z/8,seed+892)
    const supply=.17+.83*ramp(-.35,.34,patch)
    const fit=beached?ramp(-.85,.21,bank)*ramp(5.8,1.2,bank)*ramp(.78,.17,rise):
      ramp(.05,.76,g.biome.forest)*(1-g.biome.rock)
    if(chance>=s.density*supply*fit*ramp(.68,.26,g.slope)*(1-g.biome.snow))return
    const long=draw(i,j,3),wide=draw(i,j,4)
    const length=mix(...s.length,long*(.6+.4*long))
    const diameter=mix(...s.diameter,.45*long+.55*wide*wide)
    if(Math.max(Math.abs(x),Math.abs(z))+.5*length>edge)return
    const aligned=s.stranding&&draw(i,j,11)<s.stranding.alignment
    const [u,v]=direction(ground,x,z,2*draw(i,j,5)-1,2*draw(i,j,6)-1,beached,aligned)
    const dx=u*length,dz=v*length
    const p={x,z,dx,dz,square:length*length,radius:diameter*.58}
    if(!free(p,beached))return
    const supports=groundSection(ground,x-dx*.5,z-dz*.5,x+dx*.5,z+dz*.5)
    for(const q of supports)q.height+=diameter*(.5-.17*q.t)*(1-s.burial)
    const {base,tip,gap}=restingSpan(supports,.414)
    const dy=tip-base
    if(Math.abs(dy)>length*.61||gap>.28+length*.046)return
    const roll=draw(i,j,7),model=first+Math.floor(draw(i,j,8)*s.forms)
    const tint=.66+.63*draw(i,j,9),priority=draw(i,j,10)
    if(s.stranding){
      // A longer, heavier trunk is more likely to lodge. Prefer the
      // broad gravel deposits on the inside of bends over steep banks.
      p.bank=raw
      p.spacing=s.stranding.spacing*(1+.6*draw(i,j,12))
      p.lodged=priority+.25*long+.09*wide+.13*ramp(0,4,raw-bank)
    }
    out.push({...p,y:(base+tip)*.5,dy,diameter,roll,model,tint,priority})
  }
  const proposals=nearby(size,(x,z)=>{
    const out=[]
    for(const band of bands){
      const n=size/band.step
      for(let j=z*n;j<(z+1)*n;j++)
        for(let i=x*n;i<(x+1)*n;i++)propose(band,i,j,out)
    }
    return out
  },100)
  const parents=nearby(size,(i,j)=>{
    const trunks=[]
    for(const p of proposals.page(i,j)){
      const radius=Math.max(Math.sqrt(p.square)*.5+11,p.spacing?1.6*recipe.shore.stranding.spacing:0)
      const blocked=proposals.visit(p.x,p.z,radius,rows=>rows.some(q=>{
        const pair=p.spacing&&q.spacing
        const a=pair?p.lodged:p.priority,b=pair?q.lodged:q.priority
        if(p===q||b<a||a===b&&
          (q.x>p.x||q.x===p.x&&(q.z>p.z||q.z===p.z&&q.model>=p.model)))return false
        if(pair&&(p.x-q.x)**2+(p.z-q.z)**2<Math.max(p.spacing,q.spacing)**2)return true
        return woodOverlap(p,q)
      }))
      if(!blocked)trunks.push(p)
    }
    return trunks
  },100)
  const branches=wrack?.density?wrackPages(ground,recipe,firstBranch,{size,...parents},free,woodOverlap,cobbles):null
  function page(i,j){
    if(!Number.isSafeInteger(i)||!Number.isSafeInteger(j))throw RangeError('Invalid deadwood page')
    if(i*size>=edge||j*size>=edge||(i+1)*size<=-edge||(j+1)*size<=-edge)return new Float32Array()
    const data=[]
    const emit=p=>data.push(p.x,p.y,p.z,p.dx,p.dy,p.dz,p.diameter,p.roll,p.model,p.tint)
    for(const p of parents.page(i,j))emit(p)
    branches?.(i,j,emit)
    return new Float32Array(data)
  }
  return {size,reach:recipe.reach,recipe,models,page}
}
