import {hash,noise} from './noise.js'

const clamp=x=>Math.max(0,Math.min(1,x))
const ramp=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t)}

export function glacierSettings(input={}){
  if(!input||typeof input!=='object'||Array.isArray(input))throw RangeError('Invalid glacier settings')
  const {balance=180,supply=85,fracture=1,margin=1,moraine=0}=input
  if(![balance,supply,fracture,margin,moraine].every(Number.isFinite)||balance< -550||balance>1600||
    supply<1||supply>240||fracture<0||fracture>2||margin<0||margin>1||moraine<0||moraine>2)
    throw RangeError('Invalid glacier settings')
  return {balance,supply,fracture,margin,moraine}
}

// Each step can move material by one cell. The amount leaving a neighbour
// also depends on every one of its neighbours, so a pass needs two cells
// of padding. Include an extra row for the slope of the rock and keep the
// full cubic stencil across the edge. Independent workers never exchange
// boundary values or need a common order of generation.
const cell=88,passes=8,side=32,pad=2*passes+1
const keep=side+3,width=keep+2*pad
const offsets=[-1,1,-width,width,-width-1,-width+1,width-1,width+1]
const distances=[1,1,1,1,Math.SQRT1_2,Math.SQRT1_2,Math.SQRT1_2,Math.SQRT1_2]

// A static estimate for a hanging valley. The climate supplies mass at
// cool, sheltered sites and melts it lower down. Divide the downhill load
// over all eight edges, favouring the steepest, without draining a hollow
// below its outlet. Always read the previous field, even on a steep step.
function field(i0,j0,rock,line,seed,supply){
  const count=width*width,bed=new Float64Array(count),gain=new Float64Array(count)
  for(let j=0,k=0;j<width;j++)for(let i=0;i<width;i++,k++)
    bed[k]=rock((i+i0)*cell,(j+j0)*cell,cell*.31)
  let mass=new Float64Array(count),next=new Float64Array(count)
  for(let j=1;j<width-1;j++)for(let i=1;i<width-1;i++){
    const k=j*width+i
    const dx=(bed[k+1]-bed[k-1])/(2*cell),dz=(bed[k+width]-bed[k-width])/(2*cell)
    const slope=Math.sqrt(dx*dx+dz*dz)
    const cold=bed[k]-line+185*dz/Math.sqrt(1+slope*slope)+123*noise((i+i0)*.14,(j+j0)*.14,seed+545)
    const feed=ramp(-60,384,cold)*(.17+.83*ramp(1.3,.16,slope))
    gain[k]=(supply*feed-64*ramp(50,-450,cold))/passes
    mass[k]=.35*supply*feed
  }
  const weights=new Float64Array(8)
  for(let pass=0;pass<passes;pass++){
    next.fill(0)
    const start=1+pass*2
    for(let j=start;j<width-start;j++)for(let i=start;i<width-start;i++){
      const k=j*width+i,m=mass[k]
      if(m<=0&&gain[k]<=0)continue
      const h=bed[k]+m
      let sum=0,drop=0
      for(let d=0;d<8;d++){
        const dst=k+offsets[d]
        const fall=Math.max(0,(h-bed[dst]-mass[dst])*distances[d]-.078*cell)
        drop=Math.max(fall,drop)
        const w=fall*fall*distances[d]
        sum+=w
        weights[d]=w
      }
      const move=Math.min(m*.84,drop*.63)
      if(move>0){
        const share=move/sum
        for(let d=0;d<8;d++)next[k+offsets[d]]+=share*weights[d]
      }
      next[k]+=m-move
    }
    for(let k=0;k<count;k++)next[k]=Math.max(0,Math.min(235,next[k]+gain[k]))
    const swap=mass
    mass=next
    next=swap
  }
  const depth=new Float32Array(keep*keep),top=new Float32Array(keep*keep)
  for(let j=0,p=0;j<keep;j++)for(let i=0;i<keep;i++,p++){
    const k=(j+pad)*width+i+pad
    depth[p]=mass[k]
    top[p]=bed[k]+mass[k]
  }
  return {depth,top}
}

function cubic(x,a,b,c,d){
  const t=1-x
  return b+((a-b)*t*t*t+(c-b)*(1+3*x*(1+x*t))+(d-b)*x*x*x)/6
}

function slope(x,a,b,c,d){
  return (.5*(1-x)*(1-x)*(b-a)+(.5+x-x*x)*(c-b)+.5*x*x*(d-c))/cell
}

function value(grid,k,u,v,gradient){
  if(gradient){
    const a=cubic(v,grid[k],grid[k+keep],grid[k+2*keep],grid[k+3*keep])
    const b=cubic(v,grid[k+1],grid[k+1+keep],grid[k+1+2*keep],grid[k+1+3*keep])
    const c=cubic(v,grid[k+2],grid[k+2+keep],grid[k+2+2*keep],grid[k+2+3*keep])
    const d=cubic(v,grid[k+3],grid[k+3+keep],grid[k+3+2*keep],grid[k+3+3*keep])
    gradient.x=slope(u,a,b,c,d)
  }
  const a=cubic(u,grid[k],grid[k+1],grid[k+2],grid[k+3])
  k+=keep
  const b=cubic(u,grid[k],grid[k+1],grid[k+2],grid[k+3])
  k+=keep
  const c=cubic(u,grid[k],grid[k+1],grid[k+2],grid[k+3])
  k+=keep
  const d=cubic(u,grid[k],grid[k+1],grid[k+2],grid[k+3])
  if(gradient)gradient.z=slope(v,a,b,c,d)
  return cubic(v,a,b,c,d)
}

// Across the flow, a small change in surface elevation covers much
// less ground on the lip of the fall. Give each break a different
// elevation and length. Keep its edges inside the band, so changing
// the index at the boundary cannot leave a step.
function fractureHeight(x,z,h,seed,step,grade){
  const stretch=ramp(.28,1.58,grade)
  const swell=noise(x/109,z/143,seed+546)
  const twist=noise(x/56,z/47,seed+547)
  const shard=noise(x/23,z/19,seed+548)
  const block=noise((x+23*swell)/10.3,(z+21*twist)/8.1,seed+549)
  const shape=6.4*swell+5.9*twist+2.8*shard
  const scale=step*(.86+.27*grade)
  const crease=h/40.7+1.98*swell+1.14*twist+.24*shard+.036*block
  const i=Math.floor(crease),bits=hash(i,3,seed+553)
  const cut=Math.abs(crease-i-.163-.674*(bits&255)/255)
  const width=.087+.059*((bits>>>8)&255)/255
  const open=ramp(-.22,.42,shard+.71*twist+.28*block+.105)
  const gap=1-ramp(.011,width,cut)
  const crumple=.055+(.96+.38*swell)*stretch
  const face=crumple*open*(gap*gap*(12.7+(bits>>>16)/4200)+gap*3.7)
  // The steepest blocks break a second time, obliquely. Let smaller
  // angular ridges survive between the gaps, especially on torn edges.
  const side=noise((x+29*swell)/42,(z+39*twist)/46,seed+550)
  const cross=1-ramp(.015,.093,Math.abs(side+.074*block))
  const split=cross*cross*13.48*stretch*ramp(-.31,.36,twist-.68*shard+.14)
  const chips=noise(x/3.15,z/3.81,seed+551)
  const plates=noise((x+1.3*block)/6.17,(z+1.56*shard)/6.4,seed+552)
  const broken=crumple*(.82+.63*shard+.47*side)
  return shape*clamp(32/step-1)+broken*((block*3.87+shard*4.9+6.7*side)*clamp(15/step-1)
    +(.88-5.21*Math.abs(plates))*clamp(8.5/step-1)+chips*1.48*clamp(3/step-1))-
    (face+split)*clamp(7.98/scale-1)
}

// Where the supply thins, the exposed face can be much steeper than
// the gently sloping roof. Stretch the breaks there too. Average across
// a short section of the local flow, so fingers follow the varying
// slope without projecting world coordinates onto a turning axis.
function marginShape(x,z,t,seed,step,roof,thickness){
  const a=roof.x+1.33*thickness.x,b=roof.z+1.33*thickness.z
  const k=1/Math.sqrt(a*a+b*b+.013)
  const dx=a*k,dz=b*k
  const swell=noise(x/65,z/53,seed+564)
  const cut=noise(x/28,z/25,seed+565)
  const warp=noise(x/12,z/11,seed+566)*clamp(14/step-1)
  const u=x/15+cut*.47,v=z/15+swell*.61
  const ridge=noise(u,v,seed+567)+.65*(noise(u+.49*dx,v+.49*dz,seed+567)+noise(u-.49*dx,v-.49*dz,seed+567))
  const gate=ramp(0,.36,t)*ramp(1.42,.85,t)
  const phase=t+gate*(.34*swell+.21*cut+(.13*ridge+.057*warp)*clamp(18/step-1))
  // The lower edge breaks on two scales. Open a longitudinal seam
  // between tongues and split individual blocks across the face too.
  const detail=clamp(6.1/step-1)
  const flake=noise(x/7.74+.93*ridge,z/6.6+.73*warp,seed+568)
  const dent=noise(x/3.78+.79*warp,z/3.05+.68*cut,seed+569)
  const head=ramp(-.37,.38,swell*1.34+cut+.21*ridge+.17*warp)
  const stepLine=phase+gate*(.103*flake+.067*dent)*detail
  const bank=.23+.34*head
  const tongue=.09*ramp(.025,.29,stepLine)+bank*ramp(.206,.52-.14*head,stepLine)+
    (.73-bank)*ramp(.352,.81,stepLine)+.18*ramp(.45,1,stepLine)
  const seam=ramp(.175,.013,Math.abs(flake+.34*dent))
  const breakage=gate*detail*(.162*seam*seam+.107*Math.abs(dent))*ramp(-.43,.21,ridge+cut+.37)
  const slit=ramp(.146,.008,Math.abs(ridge+.23*warp))*ramp(-.32,.32,cut+.37*warp+.11)
  return tongue*(1-.38*slit*slit*gate*clamp(8/step-1)-breakage)
}

// Near a melting front, the same ice supply that fills the basin
// leaves loose stone on the bed. Distance is estimated along the
// thinning direction, not out from a point or along a map axis.
function moraineBed(x,z,y,roof,grade,ice,load,edge,tilt,line,bank,seed,step,strength,till){
  const reach=(28-edge)/Math.min(.77,Math.max(.154,tilt))
  if(reach>128)return
  // Require a substantial source uphill. Keep out of stream beds,
  // exposed ridges and the steepest parts of a hanging valley.
  const supply=ramp(22,38,ice+tilt*86)*ramp(4,13,load)*ramp(37,29,edge)
  const below=ramp(158,-75,roof-line)*ramp(line-740,line-419,y)
  const foot=ramp(1.14,.58,grade)*ramp(-9,11,roof-y)*ramp(15,87,bank)
  const amount=strength*supply*below*foot
  if(!amount)return
  const fan=noise(x/65,z/71,seed+589)
  const fold=noise(x/29,z/23,seed+590)
  const patch=noise(x/9.3,z/11,seed+591)*clamp(12/step-1)
  const clast=noise(x/3.32,z/3.17,seed+592)*clamp(4.3/step-1)
  const broken=patch+.56*clast
  const bare=ramp(117,32,reach-32*fan-17*fold-16*broken)*ramp(128,85,reach)
  if(!bare)return
  till.cover=clamp(amount*bare*(1.49+.27*broken))
  // Low, interrupted ridges follow two former positions of the ice.
  // Suppress the small bank at the contact and leave the ice alone.
  const wave=reach+12*fan+6*fold+3.7*patch
  const fresh=ramp(15,1,Math.abs(wave-16))
  const outer=ramp(21,1,Math.abs(wave-54-16*fold))
  const bankHeight=fresh*(4.7+1.16*fold)+outer*(2.9+2.51*fan)
  const grains=.53+.84*patch+.37*clast+.93*fold
  const height=Math.max(0,bankHeight*(1+.42*broken)+grains)
  till.lift=amount*bare*ramp(0,5,reach)*Math.min(8,height)
}

export function glaciers({climate,seed,datum},rock){
  const {balance,supply,fracture,margin=1,moraine=0}=climate.glaciers
  const gradient={x:0,z:0},thinning={x:0,z:0}
  const line=datum+climate.snowLine+balance
  // The smoothed roof can bridge fine cuts. The rock can also stick
  // through it. Bound the fill in a gorge and exclude the drainage system.
  const pages=new Array(64)
  function sample(x,z,y,bank,step=.5,till=null,bed=null){
    if(bed)bed.scour=0
    if(till)till.cover=till.lift=0
    if(y<=line-740||bank<=15||!climate.rain)return 0
    const i=Math.floor(x/cell),j=Math.floor(z/cell)
    const a=Math.floor(i/side),b=Math.floor(j/side)
    const index=(a&7)+(b&7)*8
    let page=pages[index]
    if(!page||page.a!==a||page.b!==b){
      const tile=field(a*side-pad-1,b*side-pad-1,rock,line,seed,supply*climate.rain/.67)
      page=pages[index]={a,b,...tile}
    }
    const k=(j-b*side)*keep+i-a*side,u=x/cell-i,v=z/cell-j
    const ice=value(page.depth,k,u,v)
    // The reach of the ice before thinning and retreat. Mark that
    // footprint even when the game omits the moraine left behind.
    if(bed)bed.scour=ramp(0,4,ice)*ramp(line-740,line-711,y)*ramp(15,42,bank)
    const deposit=moraine&&till
    if(ice<=(deposit?4:20))return 0
    const roof=value(page.top,k,u,v,gradient)
    const grade=Math.sqrt(gradient.x*gradient.x+gradient.z*gradient.z)
    // Only the thicker middle of a tongue survives on a steep face.
    // Broken ice along the flanks exposes the rock underneath.
    const loss=15.5*Math.max(0,grade-.42)
    const load=ice-loss
    if(load<=(deposit?4:20))return 0
    const warp=noise(x/101,z/123,seed+562)+.34*noise(x/42,z/37,seed+563)
    const edge=load+7.3*Math.max(-1,Math.min(1,warp))
    if(deposit&&edge<37&&grade<1.14&&roof<line+158){
      value(page.depth,k,u,v,thinning)
      const tilt=Math.sqrt(thinning.x*thinning.x+thinning.z*thinning.z)
      moraineBed(x,z,y,roof,grade,ice,load,edge,tilt,line,bank,seed,step,moraine,till)
    }
    let rim=ramp(28,43,edge),stretch=grade
    if(!rim)return 0
    if(margin&&fracture&&edge<59&&grade<1.23&&roof<line+330){
      // Most samples in the snow belt have little or no ice. Only
      // evaluate both components of the thickness gradient here.
      value(page.depth,k,u,v,thinning)
      const tilt=Math.sqrt(thinning.x*thinning.x+thinning.z*thinning.z)
      // Keep the gentle edge of a spreading sheet and the upper
      // icefall. Break up a tongue thinning as it moves downhill.
      const forward=(gradient.x*thinning.x+gradient.z*thinning.z)/Math.max(.018,grade*tilt)
      const face=ramp(-.18,.53,forward)*ramp(.16,.49,grade+.61*tilt)
      const strength=margin*clamp(fracture)*face*ramp(1.23,.63,grade)*ramp(59,43,edge)*ramp(330,-40,roof-line)
      if(strength){
        const t=(edge-28)/15
        const shape=marginShape(x,z,t,seed,step,gradient,thinning)
        rim+=strength*(shape-rim)
        const drop=Math.min(62,Math.max(0,roof-y))
        stretch+=strength*ramp(0,.34,t)*Math.min(1.47,tilt*drop*.108)
      }
    }
    const crack=fracture&&step<32?fracture*fractureHeight(x,z,roof,seed,step,stretch):0
    const h=roof-.73*loss+crack
    const room=Math.max(0,Math.min(h-y,ice*2.2))
    return room*rim*ramp(line-740,line-445,y)*ramp(15,123,bank)
  }
  return sample
}
