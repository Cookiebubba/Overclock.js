import {hash,noise} from './noise.js'
import {swaleWater} from './swale.js'
import {tussockRoot} from './tussock.js'

// Root, height, heading in turns, relative width, model, tint and
// the XZ slopes of local up (Y=1). A page owns whole colonies,
// including shoots just over a page boundary.
export const herbStride=10
const clamp=x=>Math.min(1,Math.max(0,x))
const ramp=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t)}
const maxSlope=.91
const range=(x,a,b)=>Number.isFinite(x)&&x>=a&&x<=b

// Density is the chance of starting a colony in a favourable cell.
// One cell per metre by default. Fine species can divide that metre
// independently without changing the draw sequence of any other.
// Separate random streams by name, so removing a species leaves all
// other colonies intact. No terrain or rendering resources are stored.
export function herbs(ground,{reach=39,pageSize=6,species,sparse=false}={},occupied,canopy){
  if(typeof sparse!=='boolean'||!Number.isInteger(pageSize)||!range(pageSize,1,12)||!range(reach,3,256)||!species||!Object.keys(species).length)throw RangeError('Invalid herb settings')
  const {seed,insets}=ground.recipe
  const extent=-ground.manifest.origin[0],size=pageSize
  const models=[],colonies=[]
  for(const [id,s] of Object.entries(species)){
    const {asset,forms=4,slopeFit=0,clearance=0,density=.3,stems=6,spread=.4,patch=7,height,alpine=.53,tussockSpacing,habitat={meadow:1}}=s
    const {cells=1,patchFloor=.057}=s
    const {meadow=0,high=0,shore=0,forest=0,shelter=0,moisture,shadeLimit,swale}=habitat
    if(swale!==undefined&&!moisture||
      !range(clearance,0,4)||!range(slopeFit,0,1)||!id.trim()||typeof asset!=='string'||!asset.trim()||!Number.isInteger(forms)||!range(forms,1,24)||
      !Number.isInteger(cells)||!range(cells,1,16)||!range(patchFloor,0,1)||
      !range(density,0,1)||!Number.isInteger(stems)||!range(stems,1,30)||!range(spread,0,2)||
      tussockSpacing!==undefined&&!range(tussockSpacing,.05,2)||
      !range(patch,.3,200)||!range(alpine,.1,2)||!Array.isArray(height)||height.length!==2||
      !range(height[0],.007,4)||!range(height[1],height[0],4)||
      ![meadow,high,shore,forest,shelter].every(x=>range(x,0,1))||
      [moisture,shadeLimit].some(a=>a!==undefined&&(!Array.isArray(a)||a.length!==2||
        !range(a[0],0,1)||!range(a[1],0,1)||a[1]<=a[0])))throw RangeError('Invalid herb '+id)
    // A flat numeric profile travels with the library key. Keep a
    // copy so editing a live recipe cannot change a prepared model.
    let traits
    if(s.traits!==undefined){
      if(!s.traits||Object.getPrototypeOf(s.traits)!==Object.prototype||
        Object.entries(s.traits).some(([key,v])=>!key.trim()||!Number.isFinite(v)))
        throw RangeError('Invalid plant traits for '+id)
      traits={...s.traits}
    }
    const water=swale===undefined?null:swaleWater(ground,swale)
    if(!density)continue
    // A mixed stand can still survive below the tree line. The
    // slope limit is the zero of the suitability curve below.
    const highOnly=high&&!meadow&&!shore&&!forest&&!shelter
    const bounded=sparse&&highOnly&&ground.limitedGround?.({maxSlope,highOnly:true})
    let salt=seed+721
    for(const c of id)salt=hash(c.codePointAt(0),931,salt)
    const first=models.length
    for(let form=0;form<forms;form++)models.push({id,asset,form,forms,...traits&&{traits}})
    const draw=(i,j,k)=>hash(i+3123,j-3206,salt+k)/4294967296
    function grow(i,j,out){
      const chance=draw(i,j,0)
      if(chance>=density)return
      const cx=(i+draw(i,j,1))/cells,cz=(j+draw(i,j,2))/cells
      const patchiness=noise(cx/patch,cz/patch,salt)+.57*noise(cx/2.2,cz/1.92,salt+1)
      const vigorous=ramp(-.07,.46,patchiness)
      if(chance>=density*(patchFloor+(1-patchFloor)*vigorous))return
      const count=1+Math.floor(draw(i,j,3)**1.3*(stems-1)*(.45+.55*vigorous)+.5)
      const scale=spread*(.54+.46*draw(i,j,4)),vigour=draw(i,j,5)
      for(let n=0;n<count;n++){
        const k=n*16+11,r=scale*(.27+.73*draw(i,j,k))
        const u=cx+(2*draw(i,j,k+1)-1)*r,v=cz+(2*draw(i,j,k+2)-1)*r
        let x=Math.fround(u),z=Math.fround(v)
        if(tussockSpacing){
          const root=tussockRoot(u,v,tussockSpacing,seed)
          if(!root)continue
          x=Math.fround(root[0]);z=Math.fround(root[1])
        }
        if(Math.abs(x)>extent||Math.abs(z)>extent||
          insets.some(p=>(x-p.centre[0])**2+(z-p.centre[1])**2<p.radius**2))continue
        const g=bounded?bounded(x,z):ground.groundAt(x,z)
        if(!g||g.depth>0||g.bank<0)continue
        const b=g.biome,t=.28*vigour+.72*draw(i,j,k+4)
        let fit=b.meadow*meadow+b.high*high+b.shore*shore+b.forest*forest
        if(!fit&&!shelter)continue
        const wet=moisture?ramp(moisture[0],moisture[1],water?water(x,z,g):g.moisture):1
        if(!wet)continue
        // Small shoots fringe the thicket. Use the resulting height
        // for both clearance and leaf placement.
        const heightScale=water?1-(swale.stature??0)*(1-wet):1
        const h=(height[0]+(height[1]-height[0])*t)*(1-(1-alpine)*b.high)*heightScale
        // Even ideal shade cannot raise the fit above the larger
        // habitat value. Avoid searching trees for a rejected site.
        const drawSite=draw(i,j,k+3),suitable=ramp(maxSlope,.33,g.slope)
        if(drawSite>=Math.max(fit,shelter)*wet*suitable)continue
        const width=.86+.31*draw(i,j,k+7)
        const pad=Math.max(.019+h*.084,clearance*h*width)
        if(canopy){
          const {space,shade}=canopy(x,z)
          if(space<pad+.074)continue
          const cover=ramp(.017,.67,shade)
          fit=fit*(1-cover)+shelter*cover*(1-b.rock-b.snow)
          // A forest species may thrive in a gap, but lose out to
          // mosses immediately under dense, overlapping branches.
          if(shadeLimit)fit*=1-ramp(shadeLimit[0],shadeLimit[1],shade)
        }
        if(drawSite>=fit*wet*suitable)continue
        if(occupied?.(x,z,pad))continue
        const model=first+Math.floor(draw(i,j,k+5)*forms)
        // Use the triangle we rooted into. A wide mat may follow it
        // fully, whereas a flowering stem can stay closer to vertical.
        const up=slopeFit?g.normal:null
        if(slopeFit&&(!(up?.[1]>0)||!up.every(Number.isFinite)))throw Error('Missing plant ground normal for '+id)
        out.push(x,g.height,z,h,draw(i,j,k+6),width,model,.74+.42*draw(i,j,k+8),
          up?slopeFit*up[0]/up[1]:0,up?slopeFit*up[2]/up[1]:0)
      }
    }
    colonies.push({grow,span:cells*size})
  }
  function page(x,z){
    const out=[]
    for(const {grow,span} of colonies)
      for(let j=z*span;j<z*span+span;j++)for(let i=x*span;i<x*span+span;i++)grow(i,j,out)
    return new Float32Array(out)
  }
  return {models,size,reach,page}
}
