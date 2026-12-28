import {hash,noise} from './noise.js'

export const mossSize=4
const rate=32,step=1/rate
const valid=(x,a,b)=>Number.isFinite(x)&&x>=a&&x<=b
const clamp=x=>Math.max(0,Math.min(1,x))
function ramp(a,b,x){const t=clamp((x-a)/(b-a));return t*t*(3-2*t)}

const limits=a=>Array.isArray(a)&&a.length===2&&valid(a[0],0,1)&&valid(a[1],0,1)&&a[1]>a[0]

export function mossSettings({moisture=[.35,.5],depth=.054,spread=1,reach=14,high,turfDepth=0}={}){
  if(!limits(moisture)||!valid(depth,.005,.17)||!valid(spread,.07,4)||!valid(reach,4,40)||!valid(turfDepth,0,depth))
    throw RangeError('Invalid moss settings')
  if(high!==undefined&&(!high||!limits(high.moisture)||!valid(high.growth,0,1)||!valid(high.depth,.005,depth)||
      !valid(high.brightness??1,0,4)))
    throw RangeError('Invalid high moss settings')
  return {moisture,depth,spread,reach,turfDepth,...high&&{high}}
}

// A finer surface above the terrain. The local lattice is a subdivision
// of the actual terrain triangles. Workers can independently reconstruct
// it to settle fallen material or grow stems out of the cushion.
export function moss(ground,canopy,settings){
  const {moisture,depth,spread,high,turfDepth}=mossSettings(settings)
  const seed=ground.recipe.seed+3945
  const edge=-ground.manifest.origin[0]
  const keep=t=>Math.max(-edge,Math.min(edge,t))
  const open=high?.growth>0
  function habitat(x,z,soil,exposed,k){
    if(Math.abs(x)>edge||Math.abs(z)>edge)return 0
    const {shade,space}=canopy?.(x,z)??{shade:0,space:2}
    if(space<-.18)return 0
    // A high meadow can collect a thinner mat in the open. Bound
    // the coldest possible aspect before paying for a full site.
    if(shade<.035&&(!open||ground.canBeHigh?.(x,z,soil(x,z))===false))return 0
    for(const p of ground.recipe.insets)
      if((x-p.centre[0])**2+(z-p.centre[1])**2<(p.radius+.72)**2)return 0
    const site=ground.groundAt(x,z)
    if(site.depth>0||site.bank<0)return 0
    const wet=ramp(moisture[0],moisture[1],site.moisture)
    const sheltered=ramp(.035,.52,shade)*ramp(-.18,.1,space)*ramp(.96,.47,site.slope)*wet*ramp(.72,1.21,site.bank)
    if(!open||!site.biome?.high)return sheltered
    const damp=ramp(high.moisture[0],high.moisture[1],site.moisture)
    const turf=ramp(.24,.94,site.biome.high)*ramp(.78,.32,site.slope)*ramp(-.18,.1,space)*damp*high.growth
    if(turf<=sheltered)return sheltered
    exposed[k]=turf-sheltered
    return turf
  }

  // Use the same half-metre neighbourhood even at worker boundaries.
  // Cache the 3 cm surface only for the lifetime of a page.
  function window(x,z,size){
    const firstX=Math.floor(x*rate)-2,firstZ=Math.floor(z*rate)-2
    const n=Math.ceil(size*rate)+6
    const startX=Math.floor(firstX/16),startZ=Math.floor(firstZ/16)
    const m=Math.ceil(n/16)+2
    // First and repeated queries must have equal precision. Neighbours
    // request their shared edge in a different order when taking slopes.
    const site=new Float32Array(m*m),relief=new Float64Array(n*n).fill(NaN)
    const height=ground.heightWindow(x-.5,z-.5,size+1)
    const soil=(a,b)=>height(keep(a),keep(b))
    const exposed=open?new Float32Array(m*m):null
    const mix=open?new Float32Array(n*n):null
    let damp=false
    for(let j=0;j<m;j++)for(let i=0;i<m;i++){
      const q=habitat((startX+i)*.5,(startZ+j)*.5,soil,exposed,i+j*m)
      site[i+j*m]=q
      if(q>0)damp=true
    }
    const interpolate=(row,k,u,v)=>(row[k]*(1-u)+row[k+1]*u)*(1-v)+(row[k+m]*(1-u)+row[k+m+1]*u)*v
    function rise(u,v){
      const key=u-firstX+(v-firstZ)*n
      if(!Number.isNaN(relief[key]))return relief[key]
      const i=Math.floor(u/16),j=Math.floor(v/16)
      const ix=u/16-i,iz=v/16-j,k=i-startX+(j-startZ)*m
      const potential=interpolate(site,k,ix,iz)
      if(potential<=0)return relief[key]=-depth*.115
      const a=u*step/spread,b=v*step/spread
      const beds=noise(a*.73,b*.73,seed),tufts=noise(a*2.51,b*2.51,seed+1)
      const clumps=noise(a*7.9,b*7.9,seed+2)
      const power=.53*potential-.34+.59*beds+.42*tufts+.23*clumps
      const cover=ramp(-.025,.28,power)*ramp(0,.43,potential)
      const r=.76+.31*tufts+.42*clumps+.29*noise(a*14.7,b*14.7,seed+3)
      // Blend by contribution to the mat, so an empty neighbour
      // never lends its height or colour to the edge of a patch.
      let h=depth
      if(exposed){
        mix[key]=interpolate(exposed,k,ix,iz)/potential
        h+=(high.depth-depth)*mix[key]
      }
      return relief[key]=-h*.115+h*cover*r
    }
    const y=(i,j)=>soil(i*step,j*step)+rise(i,j)
    function heightAt(a,b){
      if(!damp)return soil(a,b)
      const u=a*rate,v=b*rate,i=Math.floor(u),j=Math.floor(v)
      if(i<firstX||j<firstZ||i+1>=firstX+n||j+1>=firstZ+n)
        throw RangeError('Outside moss patch')
      const s=u-i,t=v-j
      const p=rise(i+1,j),q=rise(i,j+1)
      const h=s+t<=1?rise(i,j)*(1-s-t)+s*p+t*q:rise(i+1,j+1)*(s+t-1)+(1-t)*p+(1-s)*q
      return soil(a,b)+Math.max(0,h)
    }
    function fraction(i,j){
      if(!mix)return 0
      rise(i,j)
      return mix[i-firstX+(j-firstZ)*n]
    }
    return {damp,rise,y,soil,heightAt,fraction}
  }

  function page(px,pz){
    const size=mossSize,steps=size*rate,side=steps+1
    const patch=window(px*size,pz*size,size)
    if(!patch.damp)return []
    const {rise,y}=patch
    const rows=new Int32Array(side*side).fill(-1)
    const index=[],position=[],normal=[],color=[],burial=[]
    const margin=turfDepth?[]:null
    function vertex(x,z,i,j){
      const k=x+z*side
      if(rows[k]>=0)return rows[k]
      const id=position.length/3
      rows[k]=id
      const h=rise(i,j)
      position.push(i*step,y(i,j),j*step)
      const a=y(i-1,j)-y(i+1,j),b=y(i,j-1)-y(i,j+1)
      const scale=1/Math.sqrt(a*a+b*b+4*step*step)
      normal.push(a*scale,2*step*scale,b*scale)
      const fraction=patch.fraction(i,j)
      // A signed height in [-.5,.5] metres and an exposure weight.
      // The height quantum is below 16 micrometres even on cliffs.
      margin?.push(Math.round((h+.5)*65535),Math.round(fraction*65535))
      const height=depth+fraction*((high?.depth??depth)-depth)
      const growth=ramp(0,height*.72,h)
      const value=(.48+.54*growth)*(1+fraction*((high?.brightness??1)-1))
      const yellow=noise(i*step*1.21,j*step*1.21,seed+4)
      color.push(value*(1.15+.43*yellow),value*(.83+.32*growth),value*(.93-.23*yellow))
      burial.push(Math.max(.003,h+.005))
      return id
    }
    for(let z=0;z<steps;z++)for(let x=0;x<steps;x++){
      const i=px*steps+x,j=pz*steps+z
      const a=rise(i,j),b=rise(i+1,j),c=rise(i,j+1),d=rise(i+1,j+1)
      if(Math.max(a,b,c,d)<=0)continue
      const left=vertex(x,z+1,i,j+1),right=vertex(x+1,z,i+1,j)
      if(Math.max(a,b,c)>0)index.push(vertex(x,z,i,j),left,right)
      if(Math.max(b,c,d)>0)index.push(right,left,vertex(x+1,z+1,i+1,j+1))
    }
    if(!index.length)return []
    return [{asset:'moss',...margin&&{uv:new Uint16Array(margin)},position:new Float32Array(position),normal:new Float32Array(normal),
      color:new Float32Array(color),burial:new Float32Array(burial),index:new Uint16Array(index)}]
  }
  return {page,window,size:mossSize}
}

// One square metre per page for small colonies of the newest shoots.
// Each placement shares the herb row format. Ground and colour stay
// fixed at all levels, including the shape used by the sun.
export function mossShoots(ground,canopy,settings,occupied){
  const {asset,forms,reach,density,height}=settings.shoots
  if(!Number.isInteger(forms)||!valid(forms,1,18)||typeof asset!=='string'||!asset.trim()||
    !valid(reach,1,6)||!valid(density,0,1600)||!Array.isArray(height)||height.length!==2||
    !valid(height[0],.005,.09)||!valid(height[1],height[0],.09))throw RangeError('Invalid moss shoots')
  const mat=moss(ground,canopy,settings),{depth}=mossSettings(settings)
  const models=Array.from({length:forms},(_,form)=>({asset,id:'shoots',forms,form}))
  function page(i,j){
    const bed=mat.window(i,j,1)
    if(!bed.damp||!density)return new Float32Array()
    const seed=hash(i,j,ground.recipe.seed+4901),salt=ground.recipe.seed+5321
    const draw=(k,n)=>hash(k,n,seed)/4294967296
    const rows=[]
    for(let k=0;k<density;k++){
      const x=Math.fround(i+draw(k,0)),z=Math.fround(j+draw(k,1))
      const y=bed.heightAt(x,z),thickness=(y-bed.soil(x,z))/depth
      const vigour=ramp(-.38,.29,noise(x*4.7,z*4.7,salt)+.45*noise(x*13,z*13,salt+1))
      if(draw(k,2)>=ramp(.04,.26,thickness)*(.14+.86*vigour)*Math.min(1,density-k))continue
      const h=height[0]+(height[1]-height[0])*(.57*draw(k,3)+.43*vigour)
      const width=1.13+.73*draw(k,6)
      if(occupied?.(x,z,h*width*.51))continue
      const t=.53+.39*vigour+.39*draw(k,4)
      rows.push(x,y,z,h,draw(k,5),width,Math.floor(draw(k,7)*forms),t,0,0)
    }
    return new Float32Array(rows)
  }
  return {page,size:1,models,reach}
}
