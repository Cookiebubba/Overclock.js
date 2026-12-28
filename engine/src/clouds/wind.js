import {GRID,HARDEST} from './space-wgsl.js'

// Rain and wind near the land. Cold air falls out of a storm with its rain,
// hits the ground and runs ahead of it as a gust, under the low bank of cloud
// that the core draws there. The warm air around it is drawn in. All of it
// follows from the storms, and they follow from the shared weather, so every
// player has the same wind and the same shower. Nothing but + - x / and
// roots: the same on every machine.
//
// The core tells of each tower in CELL numbers: place, base, height, how
// strong it is, its width, how often it flashes, how hard it rains, which way
// its cold air runs, how far ahead that has come, and how hard it blows.
export const CELL=12
const TILE=GRID.tile
const nearest=v=>v-TILE*Math.round(v/TILE)
const smooth=(a,b,v)=>{const t=Math.max(0,Math.min(1,(v-a)/(b-a)));return t*t*(3-2*t)}

// How hard one tower rains on a place whose distance has the square "d2".
// The rain is hardest in the middle.
export function pours(cells,k,d2){
  const s=1-d2/pours.reach(cells,k)**2
  return s>0?cells[k+7]*s*s:0
}
pours.reach=(cells,k)=>1.05*cells[k+5]
// What the storms do at one place on the weather square: how hard they
// rain. x and z are the wind they make, in metres a second, and "cold" is
// how much of their cold air is there, 0 to 1.
export function stormsOn(cells,x,z){
  let rain=0,vx=0,vz=0,cold=0,most=0
  for(let k=0;k<cells.length;k+=CELL){
    const wide=cells[k+5],dx=nearest(x-cells[k]),dz=nearest(z-cells[k+1]),d2=dx*dx+dz*dz
    if(d2>9*wide*wide)continue
    const r=Math.sqrt(d2)+1,nx=dx/r,nz=dz/r
    rain+=pours(cells,k,d2)
    // It reaches less far to the sides, and least behind.
    const edge=cells[k+10]*(.7+.3*(nx*cells[k+8]+nz*cells[k+9])),blows=Math.min(4,cells[k+11])
    const inside=1-smooth(edge-150,edge+200,r)
    const out=15*Math.sqrt(blows)*smooth(0,.8,r/edge)*inside
    const draws=4.5*Math.sqrt(Math.min(3,cells[k+4]))*smooth(edge,edge+400,r)*(1-smooth(edge+400,3*wide,r))
    vx+=nx*(out-draws);vz+=nz*(out-draws)
    most=Math.max(most,out,draws)
    cold=Math.max(cold,inside*Math.min(1,1.5*blows))
  }
  // Several of them together blow a little harder than the strongest does.
  const l=Math.sqrt(vx*vx+vz*vz),top=1.35*most
  if(l>top){vx*=top/l;vz*=top/l}
  return {rain:Math.min(HARDEST,rain),x:vx,z:vz,cold}
}
const blend=(a,b,k)=>Object.fromEntries(Object.keys(a).map(n=>[n,a[n]+(b[n]-a[n])*k]))
// The same between two moments, "k" of the way from the first to the second.
export const stormsBetween=(first,second,k,x,z)=>blend(stormsOn(first,x,z),stormsOn(second,x,z),k)

// How hard that is in millimetres an hour, and from 0 to 1 as it feels:
// .35 is steady rain, .5 a shower, 1 a cloudburst.
export const rainfall=hard=>7*hard*Math.sqrt(hard)
export const wetness=hard=>Math.min(1,.5*Math.sqrt(hard))

// Degrees Celsius so many metres over the datum. Flakes fall through air of up
// to two degrees before they are rain.
export const colder=(temperature,y)=>temperature-.0065*y
export const snowIn=temperature=>1-smooth(.3,2.3,temperature)
// So many metres over the datum half of it is still snow.
export const melts=temperature=>(temperature-1.3)/.0065
// Falling snow hides far more than the same water does as rain.
export const dull=({murk,rain},snow)=>murk+3*snow*Math.min(murk,.3*rain)

// Gusts. Smooth noise from -1 to 1 that repeats with the weather square.
function hash(a,b){
  let h=Math.imul(a^0x9e3779b9,0x85ebca6b)^Math.imul(b+0x7f4a7c15,0xc2b2ae35)
  h=Math.imul(h^(h>>>15),0x2c1b3c6d);h=Math.imul(h^(h>>>12),0x297a2d39)
  return ((h^(h>>>15))>>>0)/2147483648-1
}
function puff(x,z,size,seed){
  const n=TILE/size,u=x/size,w=z/size,i=Math.floor(u),j=Math.floor(w),at=(a,b)=>hash((((i+a)%n)+n)%n+seed*65536,(((j+b)%n)+n)%n)
  const f=smooth(0,1,u-i),g=smooth(0,1,w-j)
  return (at(0,0)*(1-f)+at(1,0)*f)*(1-g)+(at(0,1)*(1-f)+at(1,1)*f)*g
}

// The wind at a place on the weather square.
//   carries  the wind that carries the clouds, [x,z]
//   storms   what the storms do there, see above
//   up       metres over the land
//   heat     how far the sun has stirred the air, 0 to 1
//   open     how much the place stands out from the land around, -1 to 1
//   fierce   how hard storms blow, 1 as in nature
// Returns the wind of the moment in x and z, "speed" its mean and "gust" the
// strongest that comes by, all in metres a second. "storm" is what storms add
// to the steady wind of the place.
export function windNear({carries,storms,x,z,time=0,seed=1,up=10,heat=.75,open=0,fierce=1}){
  // Near the land some half of it is left, and more by day than by night.
  // Four hundred metres up it is all there.
  const low=.4+.2*heat,share=low+(1-low)*smooth(0,1,Math.sqrt(Math.max(0,up-10)/400))
  const near=(1-smooth(600,1800,up))*fierce,stands=1+(open>0?.5:.4)*open*(1-smooth(50,800,up))
  // Falling air brings the wind from above down with it.
  const all=(share+(1-share)*.6*storms.cold*near)*stands
  const vx=carries[0]*all+storms.x*near*stands,vz=carries[1]*all+storms.z*near*stands
  const speed=Math.sqrt(vx*vx+vz*vz),wild=(.3+.2*heat+.1*storms.cold)*(1-.5*smooth(100,1500,up))
  const own=(time*3)%TILE,wave=.65*puff(x,z,512,seed)+.35*puff(x+own,z,128,seed+1)
  const turn=.3*puff(x,z+own,256,seed+2),now=(1+wild*wave)/Math.sqrt(1+turn*turn)
  return {x:(vx-turn*vz)*now,z:(vz+turn*vx)*now,speed,gust:speed*(1+wild),steady:[vx,vz],wild,
    storm:[vx-carries[0]*share*stands,vz-carries[1]*share*stands]}
}
// What plants need to know of a wind, for windFlow in src/render/wind.js: how
// far they lean, how much of that comes in gusts and how fast those run over
// the meadow, which is half as fast again as the air between the plants. Three
// metres a second are what grass does on a fair day. In a calm they keep the
// direction that they had.
export function swayOf({speed,wild,steady}){
  return {...(speed>.05?{direction:[steady[0]/speed,steady[1]/speed]}:{}),strength:.9*speed/(speed+12),gusts:Math.min(1,.45+.7*wild),speed:1.5*speed}
}
