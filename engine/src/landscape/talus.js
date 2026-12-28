import {gridSamples,bedProfile} from './bed-profile.js'
import {noise} from './noise.js'

const clamp=t=>Math.max(0,Math.min(1,t))
const smooth=t=>{t=clamp(t);return t*t*(3-2*t)}

export function talusSettings(input={}){
  if(!input||typeof input!=='object'||Array.isArray(input))throw RangeError('Invalid talus')
  const {spacing=5,rest=.61,depth=2.4,settle=0}=input
  if(![spacing,rest,depth].every(Number.isFinite)||spacing<3||spacing>6.5||
    rest<.3||rest>1.2||depth<0||depth>6||
    !Number.isInteger(settle)||settle<0||settle>4)throw RangeError('Invalid talus')
  return {spacing,rest,depth,settle}
}

// A fixed number of local transfers gives the same pile on either
// side of a page boundary. Every edge sees the same previous layer.
// Spend at most one eighth of either the supply or the empty space
// per edge. Both ends compute the same flux with opposite signs.
export function settleStone({bed,deposit,width,depth,rest,passes}){
  if(!Number.isInteger(passes)||passes<0||passes>4)throw RangeError('Invalid talus passes')
  const edges=[]
  for(let b=-1;b<=1;b++)for(let a=-1;a<=1;a++)if(a||b)
    edges.push({a,b,limit:width*rest*(a&&b?Math.SQRT2:1)})
  function transfer(previous){
    return gridSamples((i,j)=>{
      const d=previous(i,j)
      let flow=0
      for(const {a,b,limit} of edges){
        const other=previous(i+a,j+b)
        if(!d&&!other)continue
        const here=bed(i,j),there=bed(i+a,j+b)
        const drop=here-there,rise=drop+(d-other)
        if(Math.abs(drop)>limit*1.5||Math.abs(rise)<=limit)continue
        // A diagonal cannot jump a trench or cut through a ridge.
        // In either direction at least one corner must be passable.
        if(a&&b){
          const p=bed(i+a,j),q=bed(i,j+b)
          const first=Math.max(Math.abs(here-p),Math.abs(there-p))
          const second=Math.max(Math.abs(here-q),Math.abs(there-q))
          if(Math.min(first,second)>width*rest*1.5)continue
        }
        // Also cap the exchange at one eighth of the excess.
        // A full correction on every edge can amplify alternating
        // rows of thick and thin sediment on a level bed.
        if(rise>0)flow-=Math.min(d,depth-other,rise-limit)
        else flow+=Math.min(other,depth-d,-rise-limit)
      }
      return Math.max(0,Math.min(depth,d+flow*.125))
    })
  }
  let layer=gridSamples(deposit)
  for(let k=0;k<passes;k++)layer=transfer(layer)
  return layer
}

// Look uphill from each knot on the unburied bed. A cliff can feed
// this knot if it stands above a ramp at the angle of repose. Stop
// behind a ridge and taper the contribution of distant sources.
// Every worker can reconstruct the fan from a bounded neighbourhood.
export function talusFans({seed,datum,climate,range},height){
  const {spacing,rest,depth,settle}=range.talus
  if(!depth)return null
  const bed=gridSamples((i,j)=>height(i*spacing,j*spacing,.355*spacing))
  const rays=[],reach=6*spacing
  for(let b=-2;b<=2;b++)for(let a=-2;a<=2;a++){
    const d=a*a+b*b
    if(!d||d>5||d===4)continue
    const run=spacing*Math.sqrt(d)
    rays.push({a,b,run,count:Math.floor(6/Math.sqrt(d)),long:d===5,
      ax:Math.floor(a*.5),az:Math.floor(b*.5),bx:Math.ceil(a*.5),bz:Math.ceil(b*.5)})
  }
  const mass=gridSamples((i,j)=>{
    const h=bed(i,j)
    let peak=0,feed=0,steep=0
    for(const {a,b,run,count,long,ax,az,bx,bz} of rays){
      let last=h,supply=0
      for(let k=1;k<=count;k++){
        const y=bed(i+k*a,j+k*b)
        if(k===1&&run<spacing*1.5){
          steep=Math.max(steep,(h-y)/run)
          if(steep>=rest*1.39)return 0
        }
        if(y<last-run*.18)break
        // The longer oblique rays skip a row or column. Check the
        // intermediate crossing too, or debris can jump a gully.
        if(long){
          const u=i+(k-1)*a,v=j+(k-1)*b
          const mid=.5*(bed(u+ax,v+az)+bed(u+bx,v+bz))
          if(mid<last-run*.09||y<mid-run*.09)break
        }
        if(y-last>run*rest*1.5){
          const d=run*k
          supply=Math.max(supply,(y-h-rest*d)*(1-.54*d/reach))
        }
        last=y
      }
      peak=Math.max(peak,supply)
      feed+=Math.min(7,supply)
    }
    // A narrow chute can supply stone on its own. Neighbouring
    // sources make a broader apron. Bare steep faces shed their load.
    return smooth((peak*.58+feed*.081-.36)/3.2)*smooth((rest*1.39-steep)/(rest*.66))
  })
  // Only the stable knots can support a pile. Interpolate their
  // elevations with the same weights as their load. A vertical face
  // rising above this height must remain bare even next to a deep fan.
  const profile=f=>bedProfile(spacing,(x,z)=>f(Math.round(x/spacing),Math.round(z/spacing)))
  const apron=profile(mass)
  const support=profile((i,j)=>mass(i,j)*bed(i,j))
  // The fill under each probe is capped twice. Do not bury a ridge
  // above the supporting bed, or make up the entire drop into a gully.
  function massAt(x,z,y,load,step){
    const u=x/spacing,v=z/spacing
    const strip=noise(u*.38,v*.44,seed+891)
    const chips=step<.74*spacing?noise(u*1.43,v*1.59,seed+892)*clamp(.74*spacing/step-1):0
    const mix=load+Math.min((load-.04)*1.32,.43)*(.66*strip+.38*chips)
    const pile=depth*smooth((mix-.064)/1.17)
    if(!pile)return 0
    const floor=support(x,z).rock/load
    return Math.min(depth,1.6*pile,Math.max(0,pile+floor-y))
  }

  // Relax the surface on the half-metre source bed, sampled three
  // times per supply interval. Coarser pages see the same deposit.
  function settledPile(){
    const width=spacing/3
    const fineBed=gridSamples((i,j)=>height(i*width,j*width,.5))
    const deposit=(i,j)=>{
      const x=i*width,z=j*width,load=apron(x,z).rock
      return load<=.04?0:massAt(x,z,fineBed(i,j),load,.5)
    }
    const layer=settleStone({bed:fineBed,deposit,width,depth,rest,passes:settle})
    // Transfer depth first. Reconstruct the top from the heights of
    // the knots carrying loose stone, keeping the bare bed at gaps.
    const sample=f=>bedProfile(width,(x,z)=>f(Math.round(x/width),Math.round(z/width)))
    const weight=(i,j)=>smooth(layer(i,j)/.36)
    const pile=sample(layer),amount=sample(weight)
    const base=sample((i,j)=>weight(i,j)*fineBed(i,j))
    return (x,z,y,load)=>{
      if(load<=.006)return 0
      const d=pile(x,z).rock
      if(d<=0)return 0
      const seat=d+base(x,z).rock-y*amount(x,z).rock
      return Math.min(depth,1.32*d,Math.max(0,seat))*smooth((load-.006)/.042)
    }
  }
  const surface=settle?settledPile():null
  function lift(x,z,y,wall,bank,step){
    const high=y-datum-climate.treeLine
    if(high<=-170||step>=1.2*spacing||wall<=.16||bank<=42)return 0
    const load=apron(x,z).rock
    const fill=surface?surface(x,z,y,load):load<=.04?0:massAt(x,z,y,load,step)
    if(!fill)return 0
    const weight=smooth((high+170)/204)*smooth((wall-.16)/.16)*smooth((bank-42)/94)
    return fill*weight*clamp(1.2*spacing/step-1)
  }
  return {lift,depth}
}

export const talusCover=lift=>smooth((lift-.026)/.58)
