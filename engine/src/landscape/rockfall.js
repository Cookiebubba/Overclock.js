// A static surface estimate on an evenly spaced height grid. Loose
// material leaves steep faces, divides among downhill neighbours and
// builds up on gentler ground. No feedback into the solid height or
// water. Equal heights exchange nothing, including on a flat lake.
const clamp=x=>x<0?0:x>1?1:x
function ramp(x){
  const t=clamp(x)
  return t*t*(3-2*t)
}

export function fallSettings(input={}){
  if(!input||typeof input!=='object'||Array.isArray(input))throw RangeError('Invalid rockfall settings')
  const {release=1.15,rest=.68,travel=28,deposit=1,stain=1}=input
  if(![release,rest,travel,deposit,stain].every(Number.isFinite)||
    rest<=0||rest>=release||release>8||travel<=0||travel>1024||
    deposit<0||deposit>3||stain<0||stain>3)throw RangeError('Invalid rockfall settings')
  return {release,rest,travel,deposit,stain}
}

// Visit from the highest source down. Preserve grid order on flats:
// even if two cells do not exchange mass, both may feed the same
// downslope cell. Use two stable 16-bit passes on large height fields.
// Borrow the two empty transport buffers as scratch, then zero them.
export function rockfallWork(heights){
  const n=heights.length,order=new Uint32Array(n)
  const load=new Float32Array(n),shade=new Float32Array(n)
  if(n<8192){
    for(let i=0;i<n;i++){
      if(!Number.isFinite(heights[i]))throw RangeError('Invalid rockfall height')
      order[i]=i
    }
    order.sort((a,b)=>heights[b]-heights[a])
    return {order,load,shade}
  }
  const bits=new Uint32Array(heights.buffer,heights.byteOffset,n)
  const key=new Uint32Array(load.buffer),temp=new Uint32Array(shade.buffer)
  const lo=new Uint32Array(65536),hi=new Uint32Array(65536)
  for(let i=0;i<n;i++){
    const h=heights[i]
    if(!Number.isFinite(h))throw RangeError('Invalid rockfall height')
    // Reverse positive magnitudes, put negatives after both zeros.
    const k=h===0?0x7fffffff:h>0?(bits[i]^0x7fffffff):bits[i]
    key[i]=k
    lo[k&65535]++
    hi[k>>>16]++
  }
  for(const counts of [lo,hi]){
    let start=0
    for(let i=0;i<counts.length;i++){
      const count=counts[i]
      counts[i]=start
      start+=count
    }
  }
  for(let i=0;i<n;i++)temp[lo[key[i]&65535]++]=i
  for(const i of temp)order[hi[key[i]>>>16]++]=i
  load.fill(0);shade.fill(0)
  return {order,load,shade}
}

export function rockfall({nx,nz,cell,heights,origin},settings,column,till=null){
  if(![nx,nz].every(n=>Number.isSafeInteger(n)&&n>=3&&n<=8192)||
    !Number.isFinite(cell)||cell<=0||!Array.isArray(origin)||origin.length!==2||
    !origin.every(Number.isFinite)||!(heights instanceof Float32Array)||heights.length!==nx*nz)
    throw RangeError('Invalid rockfall grid')
  if(till!==null&&(!(till instanceof Uint8Array)||till.length!==heights.length))
    throw RangeError('Invalid till grid')
  const options=fallSettings(settings)
  const {release,rest,travel}=options
  const count=heights.length
  const {order,load,shade}=rockfallWork(heights)
  const offsets=[-nx-1,-nx,1-nx,-1,1,nx-1,nx,nx+1]
  const diag=Math.SQRT1_2/cell,axis=1/cell
  const scale=[diag,axis,diag,axis,axis,diag,axis,diag]
  const weights=new Float64Array(8),pixels=new Uint8Array(count*4)
  const wide=Math.max(2,Math.round(48/cell))
  function hollow(k,d){
    const laplace=heights[k-d]+heights[k+d]+heights[k-nx*d]+heights[k+nx*d]-4*heights[k]
    return laplace/(4*d*cell)
  }
  // Each cell is visited only after all of its uphill contributors.
  // Weight by slope squared to widen fans without hopping over a rib.
  for(const k of order){
    const i=k%nx,j=(k-i)/nx,h=heights[k]
    const border=Math.min(i,j,nx-1-i,nz-1-j)
    if(!border)continue
    let total=0,slope=0
    for(let d=0;d<8;d++){
      const grade=Math.max(0,h-heights[k+offsets[d]])*scale[d]
      slope=Math.max(slope,grade)
      total+=weights[d]=grade*grade
    }
    const supply=Math.max(0,slope-release)*cell
    let light=1
    if(column&&supply>0){
      const plane=column.plane(origin[0]+i*cell,origin[1]+j*cell)
      light=column.bedAt(h+plane).shade
    }
    const mass=load[k]+supply
    const pigment=shade[k]+supply*light
    const mobile=ramp((slope-rest*.24)/(release-rest*.24))
    const through=travel/(travel+cell*(1-mobile)*3)
    if(total&&mass){
      const flow=through/total
      for(let d=0;d<8;d++)if(weights[d]){
        const here=k+offsets[d],share=weights[d]*flow
        load[here]+=share*mass
        shade[here]+=share*pigment
      }
    }
    const retention=1-ramp((slope-rest*.77)/(release*1.27-rest*.77))
    const d=Math.min(border,wide)
    const crease=(hollow(k,d)+hollow(k,1)*.83)/Math.sqrt(1+slope*slope)
    // R = rubble, G = amount passing through (including the supply
    // from uphill), B = shelter in recesses, A = half the mean shade
    // of the source beds. All four are filtered with the ground.
    // The glacier has already carried its load here. Retain the
    // larger of the existing fan and this deposit. The material
    // still exposes bedrock on steep walls and snow over both.
    pixels[k*4]=Math.max(till?.[k]??0,Math.round(255*retention*mass/(mass+4)))
    pixels[k*4+1]=Math.round(255*mass/(mass+63))
    pixels[k*4+2]=Math.round(255*clamp(.48+1.65*crease))
    pixels[k*4+3]=Math.round(255*clamp(mass?pigment*.5/mass:.5))
  }
  return {nx,nz,cell,origin:[...origin],pixels,options}
}
