import {float,Fn,If,mix,smoothstep,vec3} from "../../node_modules/three/build/three.tsl.js"
import {leafAgeBands} from './turf-crowns.js'
import {coverGrid,coverRule} from './cover.js'

// Estimate the colour and coverage of many unresolved meadow blades.
// The generated habitat uses the rule's own pigment as the ground
// reference. The area estimate uses spacing on the actual lattice.
export function meadowCanopy(pyramid,cover,settings){
  if(!settings||!cover?.rules?.meadow)return null
  const {from,full,light,variation,grain,dryBands}=settings
  const {s0,grid}=coverGrid(pyramid,cover)
  const {broad=1}=cover
  const {height,width,own,tip,share,dry,density,thatch=0}={...coverRule,...cover.rules.meadow}
  const old=dry?.colour??own,mature=dry?.share??0
  const fraction=v=>Number.isFinite(v)&&v>=0&&v<=1
  const rgb=v=>v?.length===3&&Array.from(v).every(x=>Number.isFinite(x)&&x>=0)
  if(!Number.isFinite(from)||from<0||!Number.isFinite(full)||full<=from||
    !Number.isFinite(light)||light<0||!fraction(variation)||!fraction(share)||!fraction(mature)||
    !fraction(density)||!fraction(thatch)||!Number.isFinite(broad)||broad<=0||
    !rgb(own)||!rgb(tip)||!rgb(old)||!Number.isFinite(width)||width<=0||
    height?.length!==2||!Number.isFinite(height[0])||height[0]<0||!Number.isFinite(height[1])||
    height[1]<=0||height[1]<height[0])
    throw RangeError('Invalid meadow canopy')
  if(dryBands!=null&&!rgb(dryBands.tint))throw RangeError('Invalid dry meadow tint')
  if(grain!=null&&(!fraction(grain.meanGreen)||!grain.meanGreen||
    !Number.isFinite(grain.contrast)||grain.contrast<0))
    throw RangeError('Invalid meadow grain')
  if(!grid.length||!density)return null
  // Account for the machine-wide width scale and the low profile
  // of fallen stems, as in the area estimate for individual shoots.
  const meanHeight=(height[0]+height[1])*.5*(1-.87*thatch)
  const area=density*meanHeight*width*broad/(s0*s0)
  const fill=1-Math.exp(-area)
  // Sample near the middle of the lit blade. Its tapered tip carries
  // less weight and the foot is shaded. Age reaches only part of the
  // root, as in cvSite. Keep the tint in linear light.
  const fresh=[],ripe=[]
  for(let i=0;i<3;i++){
    const low=own[i],high=low*(tip[i]+(1-tip[i])*share)
    const base=low+(old[i]-low)*.43*mature,end=high+(old[i]-high)*mature
    fresh.push((low*.15+high*.45)*light)
    ripe.push((base*.15+end*.45)*light)
  }
  const canopy={from,full,fill,fresh,ripe,variation}
  if(grain?.contrast)canopy.grain={...grain}
  if(dryBands&&mature>0)canopy.dryBands={tint:Array.from(dryBands.tint)}
  return canopy
}

// Use the same ages as the live grass. The range of the smoothstep
// averages the independent variation of clumps and individual leaves.
// Fade each field to its mean as one pixel covers its cells.
function dryStand(q,weight){
  return Fn(()=>{
    const pixel=q.dFdx().length().max(q.dFdy().length()).toVar()
    // Means of the two fields (.24 and .185) and clump age (.075).
    const age=float(.5).toVar()
    If(weight.greaterThan(0).and(pixel.lessThan(6)),()=>{
      const fields=leafAgeBands(q)
      const broad=smoothstep(1.32,6,pixel).oneMinus()
      const fine=smoothstep(.25,1.14,pixel).oneMinus()
      age.addAssign(fields.x.sub(.24).mul(broad).add(fields.y.sub(.185).mul(fine)))
    })
    return smoothstep(.285,.935,age)
  })()
}

// The same soil variation at four scales used by the plants'
// surroundings. No additional maps. Apply before the other habitats.
export function meadowColour({from,full,fill,fresh,ripe,variation,grain,dryBands},ground,d,up,high,{broad,coarse,fine,speck,scan,xz}){
  // Keep broad areas green. Within a drier stand, fine differences
  // in age and shelter break up its boundary.
  const age=broad.x.mul(1.19).add(coarse.y.mul(.72)).add(fine.x.mul(.71)).add(speck.x.mul(.46))
  const open=smoothstep(.35,.6,up).mul(high.oneMinus())
  const weight=smoothstep(from,full,d).mul(fill).mul(open)
  const old=dryBands?dryStand(xz,weight):smoothstep(.07,.48,age)
  const colour=mix(vec3(...fresh),vec3(...ripe),old)
  const pigment=dryBands?colour.mul(vec3(...dryBands.tint)):colour
  const patch=broad.y.add(coarse.x.mul(.56)).add(fine.y.mul(.86)).add(speck.y.mul(.78))
  let value=patch.mul(variation).add(1).clamp(.41,1.61)
  if(grain){
    // Retain the light and dark of the old leaf litter, without its
    // yellow tint. Small clumps on the same ground break up the repeat.
    const detail=scan.y.div(grain.meanGreen).sub(1).add(speck.y.mul(.24))
    value=value.mul(detail.mul(grain.contrast).add(1).clamp(.45,1.62))
  }
  return mix(ground,pigment.mul(value),weight)
}
