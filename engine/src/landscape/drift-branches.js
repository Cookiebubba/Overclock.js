import {hash} from './noise.js'
import {nearby} from './nearby.js'
import {groundSection,restingSpan} from './resting-span.js'

const within=(v,a,b)=>Number.isFinite(v)&&a<=v&&v<=b
const interval=(v,a,b)=>Array.isArray(v)&&v.length===2&&within(v[0],a,b)&&within(v[1],v[0],b)
const mix=([a,b],t)=>a+(b-a)*t

export function wrackSettings(input){
  const {asset='branch',forms=5,density=.8,attempts=12,
    length=[.28,2.1],diameter=[.018,.091],burial=.23}=input??{}
  if(!input||typeof input!=='object'||Array.isArray(input)||
     typeof asset!=='string'||!asset.trim()||!Number.isInteger(forms)||!within(forms,1,32)||
     !within(density,0,1)||!Number.isInteger(attempts)||!within(attempts,1,32)||
     !interval(length,.14,4)||!interval(diameter,.009,.24)||!within(burial,0,.72))
    throw RangeError('Invalid driftwood wrack')
  return {asset,forms,density,attempts,length:[...length],diameter:[...diameter],burial}
}

// An exposed cobble can block a stick even where a trunk could bridge
// it. Query just the cells in the padded bounds of each stick.
function blockedByStone(layer){
  if(!layer)return ()=>false
  const {pitch,maxWidth}=layer
  const cell=nearby(pitch,layer.candidate,1024).page
  return p=>{
    const r=maxWidth*.5+p.radius
    const w=Math.abs(p.dx)*.5+r,h=Math.abs(p.dz)*.5+r
    for(let j=Math.floor((p.z-h)/pitch);j<=Math.floor((p.z+h)/pitch);j++)
      for(let i=Math.floor((p.x-w)/pitch);i<=Math.floor((p.x+w)/pitch);i++){
        const a=cell(i,j)
        if(!a.length)continue
        const x=a[0]-p.x,z=a[2]-p.z
        const t=Math.max(-.5,Math.min(.5,(p.dx*x+p.dz*z)/p.square))
        const gap=(x-t*p.dx)**2+(z-t*p.dz)**2
        if(gap<(.42*a[3]+p.radius)**2&&a[1]+.43*a[4]>p.y+t*p.dy-p.radius*.54)return true
      }
    return false
  }
}

// Wind and high water leave the smaller pieces lodged by a larger
// piece. Scatter from one end of each stick, so the other end can
// pivot clear of the obstruction. A broadside trunk catches more.
export function wrackPages(ground,recipe,first,parents,free,overlap,cobbles){
  const size=parents.size,{seed}=ground.recipe,edge=-ground.manifest.origin[0]
  const {forms,density,attempts,length,diameter,burial}=recipe.shore.stranding.wrack
  const blocked=blockedByStone(cobbles)
  const occupied=p=>parents.visit(p.x,p.z,Math.sqrt(p.square)*.5+11,rows=>rows.some(q=>overlap(p,q)))
  function gather(log,out){
    const i=Math.floor(log.x*2),j=Math.floor(log.z*2)
    const pick=k=>hash(i,j,seed+9781+k)/4294967296
    const span=Math.sqrt(log.square),u=log.dx/span,v=log.dz/span
    const slope=ground.channelSlope?.(log.x,log.z)??0
    const lake=ground.lakeDistance?.(log.x,log.z)<=log.bank+.5
    const flow=lake?0:(u-v*slope)/Math.hypot(1,slope)
    const exposure=lake ? .57 : Math.abs(flow)
    if(pick(0)>=density*(.68+.32*exposure))return
    const count=Math.ceil(attempts*(.23+.77*pick(1))*(.64+.36*exposure))
    const upstream=flow>0?-1:1
    for(let a=0;a<count;a++){
      const draw=k=>pick(8+a*16+k)
      const scale=draw(0)**1.65,l=mix(length,scale)
      const d=mix(diameter,.62*scale+.38*draw(1)**2)
      const side=draw(2)<.5+.44*Math.abs(flow)?upstream:-upstream
      const t=draw(3)**1.55-.5
      const angle=.035+1.36*draw(4)**2.1
      const along=(draw(5)<.5?1:-1)*Math.cos(angle),cross=side*Math.sin(angle)
      const dx=l*(u*along-v*cross),dz=l*(v*along+u*cross)
      const radius=.65*d
      const offset=side*(log.radius+radius+.009+.85*draw(6)**3)
      const x=Math.fround(log.x+t*log.dx-v*offset+dx*.5)
      const z=Math.fround(log.z+t*log.dz+u*offset+dz*.5)
      if(Math.max(Math.abs(x),Math.abs(z))+l*.5>=edge)continue
      const sign=draw(7)<.5?-1:1
      const p={x,z,dx:sign*dx,dz:sign*dz,radius,square:l*l}
      if(occupied(p)||!free(p,true))continue
      const {height,level,slope:grade,biome}=ground.groundAt(x,z)
      if(grade>.58||height-level<-.14||height-level>.89||biome.snow>.34)continue
      const section=groundSection(ground,x-p.dx*.5,z-p.dz*.5,x+p.dx*.5,z+p.dz*.5)
      for(const s of section)s.height+=d*(.5-.24*s.t)*(1-burial)
      const {base,tip,gap}=restingSpan(section,.386)
      p.dy=tip-base
      p.y=.5*(base+tip)
      if(Math.abs(p.dy)>.58*l||gap>.043+.043*l||blocked(p))continue
      // The larger fork points along local +Z before the pose is
      // applied. Roll that axis away from the log and a little above
      // the ground. The smaller forks can point in either direction.
      const facing=side*(u*p.dx+v*p.dz)<0?-1:1
      const yaw=Math.atan2(-facing*p.dz,facing*p.dx)-facing*(.142+.39*draw(8))
      const roll=yaw/(2*Math.PI)
      out.push({...p,diameter:d,roll:roll-Math.floor(roll),model:first+Math.floor(draw(9)*forms),
        tint:.46+.83*draw(10),priority:draw(11)})
    }
  }
  // Generate each group from its parent, then publish at the actual
  // midpoint. A query includes all groups with a possible competitor
  // across any side or corner. Only an established trunk can hold a
  // group, and the extra branches never displace the original trunks.
  const groups=nearby(size,(i,j)=>{
    const out=[]
    for(const p of parents.page(i,j))if(p.spacing)gather(p,out)
    return out
  },64)
  const stickRadius=diameter[1]*.65
  const reach=recipe.shore.length[1]*.5+recipe.shore.diameter[1]*.58+
    stickRadius+.86+length[1]*.5
  const halo=reach+length[1]+2*stickRadius+.01
  return (i,j,emit)=>{
    const pool=[]
    groups.visit((i+.5)*size,(j+.5)*size,size*.5+halo,rows=>{pool.push(...rows)})
    // This order comes from world pages, independent of load order.
    for(let k=0;k<pool.length;k++){
      const p=pool[k]
      if(Math.floor(p.x/size)!==i||Math.floor(p.z/size)!==j)continue
      const taken=pool.some((q,index)=>(q.priority>p.priority||q.priority===p.priority&&index<k)&&overlap(p,q))
      if(!taken)emit(p)
    }
  }
}
