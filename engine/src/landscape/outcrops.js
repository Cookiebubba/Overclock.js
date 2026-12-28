import {bedProfile} from './bed-profile.js'
import {hash,noise} from './noise.js'

const clamp=t=>Math.max(0,Math.min(1,t))
const smooth=t=>{t=clamp(t);return t*t*(3-2*t)}

export function outcropSettings(input={}){
  if(!input||typeof input!=='object'||Array.isArray(input))throw RangeError('Invalid outcrops')
  const {spacing=12,thickness=9,joints=1,strength=.9,variation=0,clefts=0}=input
  if(![spacing,thickness,joints,strength,variation,clefts].every(Number.isFinite)||
    variation<0||variation>1||clefts<0||clefts>1||
    spacing<7||spacing>32||thickness<5||thickness>20||joints<0||joints>1||strength<0||strength>1)
    throw RangeError('Invalid outcrops')
  return {spacing,thickness,joints,strength,variation,clefts}
}

// A small block is left standing between joints. Its inclined top and
// broken corners are clipped by several planes. Where the bed is more
// intact adjacent blocks overlap. Their upper surface is continuous.
// All planes meet the floor within the neighbouring cells.
function blocks(seed){
  let col=NaN,row=NaN
  const pieces=Array.from({length:9},()=>({}))
  function prepare(x,z){
    col=x;row=z
    let k=0
    for(let j=z-1;j<=z+1;j++)for(let i=x-1;i<=x+1;i++){
      const a=hash(i,j,seed+852),b=hash(i,j,seed+853)
      const r=pieces[k++]
      r.x=i+.1+.8*(a&255)/255
      r.z=j+.1+.8*(a>>>8&255)/255
      r.turn=.58*((a>>>16&255)/255-.5)
      r.strike=.63*((a>>>24)/255-.5)
      r.lip=.41+.68*(b&255)/255
      r.width=.49+.5*(b>>>8&255)/255
      r.depth=.28+.42*(b>>>16&255)/255
      r.tilt=.69*((b>>>24)/255-.5)
    }
  }
  return (u,v)=>{
    const i=Math.floor(u),j=Math.floor(v)
    if(i!==col||j!==row)prepare(i,j)
    let top=0
    for(const r of pieces){
      const x=u-r.x,z=v-r.z
      const a=x+r.turn*z,b=z-r.strike*x
      const lid=r.lip+r.tilt*a-.63*r.turn*b
      if(lid<=top)continue
      const h=Math.min(lid,4.9*(r.width-Math.abs(a)),5.2*(r.depth-Math.abs(b)),
        3.9*(.89-Math.abs(.85*a+b)),4*(1.094-Math.max(Math.abs(x),Math.abs(z))))
      if(h>top)top=h
    }
    return top
  }
}

// Vary the thickness inside a bed. Each internal contact can shift
// by at most 0.27 of the nominal interval. They cannot cross and
// only a neighbour of the original interval can contain the point.
function boundary(i,count,key,seed,variation){
  if(i<=0||i>=count)return i
  return i+.54*variation*(hash(i,key,seed+856)/4294967296-.5)
}

// A long fracture through several layers. Its position, width and
// depth vary independently. At the boundary between two slots even
// the widest break has closed, so neither side needs the other hash.
function cleft(t,seed){
  const i=Math.floor(t+.5)
  const bits=hash(i,9,seed)
  const centre=.48*((bits&1023)/1023-.5)
  const width=.091+.143*(bits>>>10&1023)/1023
  const distance=Math.abs(t-i-centre)/width
  if(distance>=1)return 0
  return (1-distance)*(.27+.73*(bits>>>20)/4095)
}

// Narrow steps follow the local dip inside each broad bed. Work in
// exposed metres. Both sides of a contact have zero displacement, so
// a change in the thickness or hardness of the rock cannot open a gap.
function ledge(column,seed,y,thickness,step,grade,variation){
  const b=column.bedAt(y),depth=y-Math.floor(y/column.span)*column.span-b.base
  const count=Math.max(1,Math.round(b.thickness/thickness))
  const nominal=b.thickness/count
  const q=depth/nominal,key=Math.floor(1024*b.base)
  let i=Math.floor(q),t=q-i,span=nominal
  if(variation&&count>1){
    let low=boundary(i,count,key,seed,variation),high=boundary(i+1,count,key,seed,variation)
    if(q<low){
      high=low
      i--
      low=boundary(i,count,key,seed,variation)
    }else if(q>=high){
      low=high
      i++
      high=boundary(i+1,count,key,seed,variation)
    }
    span=nominal*(high-low)
    t=(q-low)/(high-low)
  }
  const fade=clamp(.77*Math.min(nominal,span)/(step*(.9+grade))-1)
  if(!fade)return 0
  const bits=hash(i,key,seed)
  const start=.17+.29*(bits&65535)/65535
  const width=.26+(bits>>>16)/442368
  const hardness=clamp(.12+.56*b.resistance)
  return (smooth((t-start)/width)-t)*span*hardness*fade
}

// Take the slope and shelter from the ground before this incision.
// A convex shoulder can expose a low cliff even above a gentle ramp.
// In concavities the joints fill up and the steps disappear.
export function outcrops({seed,range},column,height){
  const {spacing,thickness,joints,strength,variation=0,clefts=0}=range.outcrops
  const layered=range.style==='bedded'&&strength>0
  if(!layered&&!joints)return null
  const span=spacing*3,profile=bedProfile(span,height)
  const surface=joints?blocks(seed):null
  const reach=Math.max(layered?1.3*thickness:0,joints ? .62*spacing : 0)
  const amount=(wall,bank)=>smooth((wall-.205)/.155)*smooth((bank-44)/112)
  function offset(x,z,y,step){
    if(step>=reach)return 0
    const {dx,dz,curve}=profile(x,z)
    const grade=Math.sqrt(dx*dx+dz*dz)
    const shoulder=Math.max(-.2,Math.min(.17,-.38*curve/span))
    const exposed=smooth((grade+shoulder-.24)/.29)*smooth((2.25-grade)/1.27)
    if(!exposed)return 0
    // Two oblique joint sets. Their traces wander together across a
    // spur but stay nearly straight across each individual block.
    // Cut through the exposed rock after forming its ledges. Driving
    // a scarp with the depth of the joint would amplify a narrow
    // fracture into a row of spikes where the two meet.
    // Break up the face above a resting slope. At a sheltered foot,
    // loose stone covers narrow channels before it covers the steps.
    const bare=smooth((grade+shoulder-.58)/.4)
    let relief=layered?strength*ledge(column,seed,y+column.plane(x,z),thickness,step,grade,variation*bare):0
    if(joints&&step<.62*spacing){
      const u=x/spacing,v=z/spacing
      const bend=noise(.31*u,.26*v,seed+851)
      const chip=step<.24*spacing?noise(2.1*u,1.83*v,seed+854)*clamp(.24*spacing/step-1):0
      const lip=surface(.94*u+.34*v+.47*bend+.118*chip,.96*v-.32*u-.69*bend+.087*chip)
      if(clefts&&bare&&step<.31*spacing){
        // Leave spurs between two oblique sets of cuts. Carry them
        // through the steps, with occasional breaks along their length.
        const a=cleft(.94*u+.34*v+.23*bend+.054*chip,seed+857)
        const b=cleft(.94*v-.34*u-.25*bend+.047*chip,seed+858)
        const cut=Math.max(a,b)*clefts*bare*joints*clamp(.31*spacing/step-1)
        const loss=clamp(.81+.92*bend-.34*chip)
        relief-=cut*loss*(.72*Math.max(0,relief)+spacing*.32)
      }
      relief+=spacing*joints*clamp(.62*spacing/step-1)*(.214*lip-.134+.15*bend+.09*chip)
    }
    return relief*exposed
  }
  // An undivided bed can span 1.5 target intervals, a pair can
  // move only the middle contact and three or more can move both.
  const widest=Math.max(1.5,1.25*(1+.27*variation),7/6*(1+.54*variation))
  // A cleft can never raise a block. Keep the two bounds separate.
  // smooth(u) >= u*u, so the most the ramp can go below its start
  // is width^2/4. Thus the step drops < .51 span and rises < .62.
  // The block lid is below 1.57, both noise amplitudes at most one.
  const bed=layered?strength*thickness:0,block=spacing*joints
  const drop=block*(.375+.32*clefts)+bed*.51*widest
  const limit=Math.max(block*.45+bed*Math.max(1,.62*widest),drop)
  const omitted=step=>step<=.5?0:step>=reach?limit:2*limit
  return {amount,offset,omitted,drop,roughness:.27*Math.max(joints,layered?strength:0)}
}
