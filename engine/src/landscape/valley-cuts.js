import {hash,noise} from './noise.js'

const clamp=x=>x<0?0:x>1?1:x
function ramp(x){
  const t=clamp(x)
  return t*t*(3-2*t)
}

// Mean channel spacing in a range 5.6 km across. Depth is a fraction
// of the mountain height. The smaller channels and the steep upper
// faces can be adjusted independently.
export function valleyCuts(settings={}){
  if(!settings||typeof settings!=='object'||Array.isArray(settings))throw RangeError('Invalid valley cuts')
  const {interval=1260,depth=.305,branches=.47,scarp=.65}=settings
  if(![interval,depth,branches,scarp].every(Number.isFinite)||interval<450||interval>2700||
    depth<0||depth>.45||branches<0||branches>1||scarp<0||scarp>1)
    throw RangeError('Invalid valley cuts')
  return {interval,depth,branches,scarp}
}

// Jitter a family of cuts down the flank. Adjacent planes meet at a
// sharp ridge. Only the floor of each channel is rounded. The location
// of that ridge depends on the depth of *both* adjacent gullies.
function channels(key,seed){
  // A row of terrain samples often lies in the same strip. Cache
  // only the three fixed offsets and strengths for this family.
  const shape=new Float64Array(6)
  let last=NaN
  return (q,toe)=>{
    const k=Math.floor(q)
    if(k!==last){
      last=k
      for(let j=0;j<3;j++){
        const h=hash(k-1+j,key,seed)
        shape[j*2]=.58*(h&65535)/65535
        shape[j*2+1]=.37*(.5-(h>>>16)/65535)
      }
    }
    const a=q-(k-1)-.21-shape[0],b=q-k-.21-shape[2],c=q-(k+1)-.21-shape[4]
    const r=toe*toe
    return Math.min(1,
      (Math.sqrt(a*a+r)-toe)*1.8+shape[1],
      (Math.sqrt(b*b+r)-toe)*1.8+shape[3],
      (Math.sqrt(c*c+r)-toe)*1.8+shape[5])-.345
  }
}

// The long cuts are oblique to the divide. Secondary ones drain
// towards them at a different angle, leaving narrow ridges behind.
// Lift still has the same value on both sides of a catchment boundary.
export function valleyFlanks({range,seed}){
  const {depth,interval,branches,scarp}=range.cuts
  const phase=hash(0,447,seed)/4294967296
  if(!depth&&!scarp)return null
  const primary=channels(451,seed),tributary=channels(453,seed)
  const joints=channels(454,seed),fluting=channels(457,seed)
  function liftAt(u,v,wall,h0,h1,h2,summit,step){
    if(wall<=.035)return 0
    const apron=ramp((wall-.035)*3.34)
    const high=ramp((wall-.42)*2.1)
    const line=(v-.236*u+214*h0-92*h1+48*h2)/interval+phase
    const grain=noise(u/825,line*1.86,seed+452)
    const across=line+.15*grain
    const toe=.138-.103*high
    const main=primary(across,toe)
    // Break the long, triangular spurs into smaller projecting ribs.
    // The teeth retreat with height where ravines cut into the crest.
    const branch=(v+.173*u+165*h0+85*h1+34*h2)/interval*4.3+phase+grain*.33
    const side=step>=interval*.098?0:tributary(branch,.041)*clamp(interval*.098/step-1)
    const joint=branch*3.34+.81*h2-.63*grain
    const groove=step>=interval*.039?0:joints(joint,.022)*clamp(interval*.039/step-1)
    const jointed=ramp(.62+grain+.84*h1-.9*h2)
    const ribs=branches*(.52+.65*jointed)
    const lift=depth*(main+ribs*(side*.72+groove*.27))
    // A broken upper headwall, then a sloping cap. Vary the run of the
    // scarp along its length, so its shoulders weather at different rates.
    const edge=wall+.465*depth*(main+ribs*.56*side)
    const stepUp=ramp((edge-.655-.17*h1-.133*h2)/(.11+.077*(1-jointed)))
    const front=scarp*summit*.409*(stepUp-wall)
    const peak=ramp((wall-.79)*4.76)
    // Short joint sets gouge the whole outcrop, regardless of the
    // strength of an individual bed. Keep the floors of the ravines
    // smoother. Let sparser tiles gradually lose the smallest flutes.
    const fine=step>=interval*.014?0:fluting(joint*2.83+.49*grain+.93*h1,.042)
    const flutes=depth*ribs*(groove*.21+fine*.122*clamp(interval*.014/step-1))
    const exposed=high*(.36+.85*ramp(1.5*(main+.29)))
    return apron*(lift*(.57+.43*ramp((wall-.07)*2.41)-.54*peak)+front+flutes*exposed)
  }
  // Missing height for the conservative patch bounds at a coarser grid.
  const omitted=step=>range.height*depth*branches*(
    (1+scarp*1.5)*clamp(2-.098*interval/step)+.62*clamp(2-.039*interval/step)+.19*clamp(2-.014*interval/step))
  return {liftAt,omitted}
}

export function foothillSettings(input={}){
  if(!input||typeof input!=='object'||Array.isArray(input))throw RangeError('Invalid foothills')
  const {spacing=95,depth=17,steps=.58,joints=.88}=input
  if(![spacing,depth,steps,joints].every(Number.isFinite)||spacing<48||spacing>350||
    depth<0||depth>40||steps<0||steps>1||joints<0||joints>1)throw RangeError('Invalid foothills')
  return {spacing,depth,steps,joints}
}

// Vary the position of the scarp within a band. The displacement is
// zero and its slope agrees on both sides of every interval boundary.
function scarp(y,span,key,seed){
  const t=y/span,i=Math.floor(t),phase=t-i
  const start=.16+.39*hash(i,key,seed)/4294967296
  return (ramp((phase-start)/.31)-phase)*span
}

// At the foot of the range the broad cuts die away into the plain.
// Break the remaining ramp into spurs, jointed outcrops and shelves.
// Distances in the horizontal field are for a 5600 m valley spacing.
export function foothills({range,seed},column){
  const {spacing,depth,steps,joints}=range.foothills
  const mass=range.height/1690,layered=range.style==='bedded'&&steps>0
  if(!depth&&!layered&&!joints)return null
  const spurs=channels(463,seed),branches=channels(464,seed)
  const phase=hash(0,462,seed)/4294967296
  const amount=(wall,bank)=>ramp((wall-.019)*24)*ramp((.32-wall)*5.45)*ramp((bank-9)/62)
  const scale=mass*(.62+range.fracture*.43)
  function offset(x,z,u,v,rise,high,h0,h1,flute,step){
    const seam=noise(u/94,v/72,seed+467)
    const line=(v-.16*u+85*h0-46*h1+27*flute+11*seam)/spacing+phase
    const spur=spurs(line,.051)
    const branch=branches(3.47*line+.52*seam+.37*h0,.048)
    const fan=clamp(spacing*.47/step-1)
    const tip=clamp(spacing*.13/step-1)
    const rib=depth*(.84*spur*fan+.37*branch*tip+.46*seam*fan)
    const p=layered?column.plane(x,z):0
    const bed=high+rise+scale*rib+p
    // Use a short difference of the elevation warp to pick out changes
    // of rock without lifting the whole valley by a bed's thickness.
    const contact=layered?column.erosion(bed)-.5*(column.erosion(bed-16)+column.erosion(bed+16)):0
    const exposed=ramp(.64+.75*spur+.35*branch-.57*seam)
    const first=clamp(12/step-1),second=clamp(5/step-1),third=clamp(2/step-1)
    const breakage=step<12?noise(u/18,v/14,seed+468)*first:0
    const lifts=layered?steps*(clamp(21/step-1)*Math.max(-7,Math.min(7,contact))*.69+
      exposed*(.86*scarp(bed+2.82*breakage,15.8,469,seed)*first+
        .64*scarp(bed+3.7*seam,6.7,470,seed)*second)):0
    const cracks=step<5?Math.abs(noise((u+v*.39)/8.3,(v-.2*u)/7.8,seed+471))-.19:0
    const chip=step<2?noise((u-v*.2)/3.4,(v+.11*u)/3.1,seed+472):0
    const split=joints*(.42+.75*exposed)*(5.8*breakage+4.1*cracks*second+1.35*chip*third)
    return Math.max(-Math.max(0,rise)*.72,scale*(rib+split)+Math.min(mass,1.5)*lifts)
  }
  // Include the higher-frequency relief in patch bounds before display.
  function omitted(step){
    // Removing a rib can shift the sample into a different bed.
    const phase=depth&&layered&&step>spacing*.065?30:0
    return scale*(depth*(1.47*clamp(2-spacing*.47/step)+.53*clamp(2-spacing*.13/step))+
      joints*(8*clamp(2-12/step)+5*clamp(2-5/step)+2*clamp(2-2/step)))+
      (layered?steps:0)*Math.min(mass,1.5)*(phase+12*clamp(2-12/step)+4*clamp(2-5/step)+6*clamp(2-21/step))
  }
  const roughness=.29*clamp(mass*(depth/40+joints*.5+(layered?steps*.41:0)))
  return {offset,amount,omitted,roughness}
}
