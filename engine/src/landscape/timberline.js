import {crownProfile} from '../crown-profile.js'
import {noise} from './noise.js'

const clamp=x=>Math.min(1,Math.max(0,x))
const ramp=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t)}
const range=(n,a,b)=>Number.isFinite(n)&&n>=a&&n<=b

export function timberlineSettings(options){
  const {below=112,above=144,density=.73,length=20,direction=[1,0],height=[.38,3.4],crown}=options??{}
  if(!options||typeof options!=='object'||Array.isArray(options)||!range(below,1,600)||
    !range(above,1,600)||!range(density,0,1)||!range(length,3,200)||
    !Array.isArray(direction)||direction.length!==2||!direction.every(Number.isFinite)||
    !range(Math.hypot(...direction),1e-6,1e6)||!Array.isArray(height)||height.length!==2||
    !range(height[0],.14,12)||!range(height[1],height[0],12))
    throw RangeError('Invalid timberline')
  const settings={below,above,density,length,direction:[...direction],height:[...height]}
  if(crown!==undefined){
    if(!crown||typeof crown!=='object'||Array.isArray(crown))throw RangeError('Invalid timberline crown')
    settings.crown=crownProfile(crown)
  }
  return settings
}

// Cold, dry wind keeps the last clumps low. The prevailing wind is
// fixed in the site settings, independent of the gust moving a leaf.
// Use the same candidates and thinning radius as the lower forest.
export function timberline(ground,settings,draw){
  const {below,above,density,length,direction,height}=settings
  const {seed,climate}=ground.recipe
  const mag=Math.hypot(...direction),wx=direction[0]/mag,wz=direction[1]/mag
  const yaw=Math.atan2(wx,wz)/(2*Math.PI)
  const edge=-ground.manifest.origin[0]
  const at=x=>Math.max(-edge,Math.min(edge,x))
  return (i,j,x,z,elevation,site,chance,beach)=>{
    const level=elevation-climate.treeLine
    if(level<=-below||level>=above||chance>=density)return
    const {slope,biome,normal,moisture}=site
    const cold=ramp(-below,above,level)
    const zone=ramp(-below,-.23*below,level)*ramp(above,.08*above,level)
    const fit=ramp(.83,.42,slope)*ramp(1.3,5,beach)*(1-biome.rock-biome.snow)
    const possible=zone*density*fit
    if(chance>=possible)return
    // Longer patches along the wind, with irregular margins and
    // smaller breaks across them. Leave room between the islands.
    const u=(x*wx+z*wz)/length,v=(z*wx-x*wz)/length
    const grove=noise(u,v*2.18,seed+1817)+.48*noise(x/7.3,z/6.1,seed+1818)
    const colony=ramp(.045,.41,grove+.19*noise(x/69,z/53,seed+1819))
    if(chance>=possible*(.009+.991*colony))return
    // Estimate shelter from upwind relief. A shallow hollow or the
    // lee of a steep ledge can shelter a taller crown than a crest.
    const reach=length*.41
    const uphill=ground.heightAt(at(x-wx*reach),at(z-wz*reach))-site.height
    const facing=wx*normal[0]+wz*normal[2]
    const safe=ramp(-.33,.47,.65*uphill/reach+.35*facing)
    const supply=ramp(.107,.39,moisture)
    if(chance>=possible*(.009+.991*colony)*(.29+.58*safe+.13*supply))return
    const vigour=(.5+.28*safe+.22*supply)*(.34+.66*colony)
    const tall=height[0]+(height[1]-height[0])*vigour*(1-.73*cold)*(.18+.82*draw(i,j,1811))
    const girth=(.91+.56*draw(i,j,1812))*(1+.38*cold)
    const turn=yaw+.13*noise(x/53,z/49,seed+1820)+(draw(i,j,1813)-.5)*(.31-.15*cold)
    const tint=clamp(.19+.36*vigour+.46*draw(i,j,1814)-.12*cold)
    return {height:tall,girth,yaw:turn-Math.floor(turn),tint}
  }
}
