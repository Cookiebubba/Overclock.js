import {Box3,BufferGeometry,Float32BufferAttribute,Sphere,Vector3} from "../node_modules/three/build/three.webgpu.js"
import {attribute,cameraPosition,cos,float,mix,positionGeometry,sin,smoothstep,varying,vec2,vec3,vec4} from "../node_modules/three/build/three.tsl.js"

// A visual wave train over a fixed body of water. Length and full height
// are in metres, period in seconds, direction in the world's xz plane.
// Spread is the half-angle in radians. Seed chooses the starting phases.
// The stored surface and the depths read by the game never change.
export function swellSettings({level=0,direction=[0,-1],height=.38,length=11,period=4.6,
  runup=3,breakDepth=1.25,foam=1,kind=1,spread=.62,seed=1}={}){
  if(!Number.isFinite(level)||!Array.isArray(direction)||direction.length!==2||
    !Array.from(direction).every(Number.isFinite)||!(Math.hypot(...direction)>0)||
    ![height,length,period,runup,breakDepth].every(v=>Number.isFinite(v)&&v>0)||
    !Number.isFinite(spread)||spread<0||spread>Math.PI/2||
    !Number.isInteger(seed)||seed<0||seed>0xffffffff||
    !Number.isFinite(foam)||foam<0||foam>1||!Number.isInteger(kind)||kind<1||kind>255)
    throw RangeError('Invalid swell settings')
  return {level,direction:[...direction],height,length,period,runup,breakDepth,foam,kind,spread,seed}
}

const sea=(r,o,i)=>r.kind[i]===o.kind&&Math.abs((r.bed[i]+r.depth[i])*.001-o.level)<.005

// Enlarge the drawing footprint up a sloping beach. Stop at a bank or a
// different body, and never write this extra strip to the liquid stack.
function footprint(r,o){
  const w=r.width,h=r.height,mask=new Uint8Array(w*h),queue=new Uint32Array(w*h)
  let head=0,tail=0
  for(let i=0;i<mask.length;i++)if(r.kind[i]&&r.depth[i]>0){
    mask[i]=1
    if(sea(r,o,i))queue[tail++]=i
  }
  const add=i=>{
    if(mask[i]||r.bed[i]*.001>o.level+o.height)return
    mask[i]=1
    queue[tail++]=i
  }
  for(let d=0;d<o.runup&&head<tail;d+=r.cell){
    const end=tail
    while(head<end){
      const i=queue[head++],x=i%w
      if(x)add(i-1)
      if(x+1<w)add(i+1)
      if(i>=w)add(i-w)
      if(i+w<mask.length)add(i+w)
    }
  }
  return mask
}

// The four columns sharing a corner. Preserve isolated higher rock pools
// at their own elevation. The dry apron has a negative signed depth.
function column(r,o,x,z){
  const a=Math.round((x-r.origin[0])/r.cell),b=Math.round((z-r.origin[1])/r.cell)
  let ground=0,n=0,y=o.level,active=1
  for(let j=Math.max(0,b-1);j<=Math.min(b,r.height-1);j++){
    for(let i=Math.max(0,a-1);i<=Math.min(a,r.width-1);i++){
      const k=i+j*r.width
      ground+=r.bed[k]
      n++
      if(r.kind[k]&&r.depth[k]&&!sea(r,o,k)){
        y=(r.bed[k]+r.depth[k])*.001
        active=0
      }
    }
  }
  return [y,y-ground*.001/n,active,r.cell]
}

// E.g. a coarse outer sea and a second region nested in it. Split a
// bordering face at every finer corner. Use that finer region on BOTH
// sides to guarantee matching depths, wave slopes and displacements.
export function swellSheet(region,settings,inner=null){
  const o=swellSettings(settings),r=region
  const [x0,z0]=r.origin,x1=x0+r.width*r.cell,z1=z0+r.height*r.cell
  const [a,b]=inner?.origin??[Infinity,Infinity]
  const c=inner?a+inner.width*inner.cell:Infinity,d=inner?b+inner.height*inner.cell:Infinity
  const unit=inner?.cell??r.cell
  const ratio=Math.round(r.cell/unit)
  const integral=n=>Math.abs(n-Math.round(n))<1e-6
  if(inner&&(a<x0||c>x1||b<z0||d>z1||ratio<1||
    ![r.cell/unit,(a-x0)/unit,(b-z0)/unit].every(integral)))
    throw RangeError('Expected aligned nested liquid regions')
  const lines=(lo,n,start,end)=>{
    const xs=Array.from({length:n+1},(_,i)=>lo+i*r.cell)
    for(const x of [start,end])if(Number.isFinite(x)){
      const i=(x-lo)/r.cell
      if(integral(i))xs[Math.round(i)]=x
      else xs.push(x)
    }
    return xs.sort((x,y)=>x-y)
  }
  const xs=lines(x0,r.width,a,c),zs=lines(z0,r.height,b,d)
  const mask=footprint(r,o),cache=new Map(),position=[],coast=[],index=[]
  const vertex=(x,z)=>{
    const key=Math.round((z-z0)/unit)*(r.width*ratio+1)+Math.round((x-x0)/unit)
    const old=cache.get(key)
    if(old!==undefined)return old
    const rim=((x===a||x===c)&&z>=b&&z<=d)||((z===b||z===d)&&x>=a&&x<=c)
    const [y,depth,on,cell]=column(rim?inner:r,o,x,z)
    const id=position.length/3
    position.push(x,y,z)
    coast.push(depth,on,cell)
    cache.set(key,id)
    return id
  }
  for(let j=1;j<zs.length;j++)for(let i=1;i<xs.length;i++){
    const x=xs[i-1],z=zs[j-1],u=xs[i],v=zs[j]
    if(x>=a&&u<=c&&z>=b&&v<=d)continue
    if(!mask[Math.floor(((z+v)*.5-z0)/r.cell)*r.width+Math.floor(((x+u)*.5-x0)/r.cell)])continue
    const l=vertex(x,z),m=vertex(x,v),n=vertex(u,z),p=vertex(u,v)
    const splitX=(z===d||v===b)&&x>=a&&u<=c
    const splitZ=(x===c||u===a)&&z>=b&&v<=d
    if(ratio===1||(!splitX&&!splitZ)){index.push(l,m,n,n,m,p);continue}
    // Two triangles per square, only the one touching the seam is split.
    if(splitX){
      const bottom=z===d
      if(bottom)index.push(n,m,p)
      else index.push(l,m,n)
      for(let k=0;k<Math.round((u-x)/unit);k++){
        const e=vertex(x+k*inner.cell,bottom?z:v),f=vertex(x+(k+1)*inner.cell,bottom?z:v)
        if(bottom)index.push(e,m,f)
        else index.push(e,f,n)
      }
    }else{
      const left=x===c
      if(left)index.push(n,m,p)
      else index.push(l,m,n)
      for(let k=0;k<Math.round((v-z)/unit);k++){
        const e=vertex(left?x:u,z+k*inner.cell),f=vertex(left?x:u,z+(k+1)*inner.cell)
        if(left)index.push(e,f,n)
        else index.push(e,m,f)
      }
    }
  }
  const g=new BufferGeometry()
  g.setAttribute('position',new Float32BufferAttribute(position,3))
  g.setAttribute('normal',new Float32BufferAttribute(position.map((_,i)=>+(i%3===1)),3))
  g.setAttribute('coast',new Float32BufferAttribute(coast,3))
  g.setIndex(index)
  g.computeBoundingBox()
  if(g.boundingBox.isEmpty())g.boundingBox=new Box3(new Vector3(x0,o.level,z0),new Vector3(x1,o.level,z1))
  g.boundingBox.expandByVector(new Vector3(0,o.height,0))
  g.boundingSphere=g.boundingBox.getBoundingSphere(new Sphere())
  return g
}

// Sample the long waves directly. A tile small enough to resolve these
// crests repeats visibly across an open sea. Use different lengths and
// bearings around the requested peak, with more directional spread at
// the short end. Each row is relative wave number, bearing and height.
// This is an art-directed spectrum, not a fetch or wind-speed estimate.
const bands=[
  [.52,-.61,.19],[.66,.27,.37],[.78,-.19,.55],[.843,.69,.71],
  [.917,-.44,.9],[.963,.08,1],[1.024,.41,.97],[1.103,-.077,.87],
  [1.19,-.74,.7],[1.31,.24,.57],[1.46,-.32,.46],[1.641,.86,.37],
  [1.919,-.94,.29],[2.37,.57,.18],[2.76,-.53,.115]
]
const energy=.84
const norm=Math.sqrt(energy/bands.reduce((s,[,,h])=>s+h*h,0))
export function swellSpectrum(settings){
  const {direction:[x,z],length,period,spread,seed}=swellSettings(settings)
  const heading=Math.atan2(z,x)
  let state=seed
  return bands.map(([ratio,angle,h])=>{
    state=(Math.imul(state,1664525)+1013904223)>>>0
    const bearing=heading+angle*spread,k=2*Math.PI*ratio/length
    return {kx:k*Math.cos(bearing),kz:k*Math.sin(bearing),height:h*norm,
      frequency:2*Math.PI*Math.sqrt(ratio)/period,phase:state*(2*Math.PI/2**32)}
  })
}

function phase(w,p,seconds){
  return p.dot(vec2(w.kx,w.kz)).add(w.phase).sub(seconds.mul(w.frequency))
}

// A wave group has a local height and phase. Use its in-phase and
// quarter-cycle components to follow passing crests, even when the
// individual waves arrive from different directions.
function profile(waves,seconds,p){
  let crest=float(0),quarter=float(0)
  for(const w of waves){
    const t=phase(w,p,seconds)
    crest=crest.add(cos(t).mul(w.height))
    quarter=quarter.add(sin(t).mul(w.height))
  }
  const group=vec2(crest,quarter).length().clamp(.25,1.34)
  // Sharpen the tops and round the troughs. Limit the tallest crests
  // smoothly to twice the reference amplitude, inside the mesh bounds.
  const top=crest.add(crest.pow2().sub(energy*.5).mul(.195))
  const excess=top.sub(1.45).max(0)
  const limit=excess.div(.55).add(1).reciprocal()
  const h=top.min(1.45).add(excess.mul(limit))
  const gain=crest.mul(.39).add(1).mul(limit.pow2())
  return {h,gain,group,crest,quarter}
}

// Height reached by the crest and the wet stripe it leaves behind.
// Use the same position and clock as the surface. The trail is an
// instantaneous estimate, so a cut or pause cannot leave old marks.
export function swellWash(settings,seconds,point){
  const o=swellSettings(settings)
  const {h,group,crest,quarter}=profile(swellSpectrum(o),seconds,point.xz)
  const depth=point.y.negate().add(o.level)
  const lift=h.mul(.31*o.height)
  const trace=smoothstep(-.72,.98,crest.mul(.4).sub(quarter.mul(.9165)))
  const high=group.mul(.45*o.height)
  const film=varying(vec3(lift,high,trace))
  const above=depth.negate()
  const head=film.y.mul(film.z.mul(.61).add(.47))
  const emerged=smoothstep(-.04,.03,above.sub(film.x))
  const fresh=smoothstep(-.065,.023,head.sub(above)).mul(emerged)
  const damp=smoothstep(-.035,.13,above.sub(film.y)).oneMinus()
  return {fresh,damp}
}

// Once a wave is too small for the geometry its normal can still be
// resolved. At the pixel limit put the lost mean square slope into the
// roughness instead. A filtered sine of amplitude w keeps w^2 of its
// power. The other (1-w^2)/2 is variance, in units of peak slope squared.
function swellSlopes(waves,seconds,p,amplitude,gain){
  const dx=p.dFdx(),dy=p.dFdy()
  let slope=vec2(0),power=float(0)
  for(const w of waves){
    const k=vec2(w.kx,w.kz)
    const span=vec2(dx.dot(k),dy.dot(k)).abs()
    const cycles=span.x.max(span.y).div(2*Math.PI)
    const weight=smoothstep(.22,.5,cycles).oneMinus()
    slope=slope.add(k.mul(sin(phase(w,p,seconds)).mul(weight).mul(w.height)))
    const variance=(w.kx*w.kx+w.kz*w.kz)*w.height*w.height*.5
    power=power.add(weight.pow2().oneMinus().mul(variance))
  }
  // Only visible slopes follow the local shaping of a crest. A pixel
  // covering whole waves needs their mean power whatever the phase.
  return {slope:slope.mul(amplitude).mul(gain).negate(),variance:power.mul(amplitude.pow2())}
}

// Displace the grid and carry the whitecap weight per vertex. The same
// phase drives the normal and froth on the sheet and the wet sand.
export function surfaceSwell(settings,seconds,grain,scale){
  const o=swellSettings(settings)
  const coast=attribute('coast','vec3'),p=positionGeometry.xz
  const d=vec2(...o.direction).normalize(),side=vec2(d.y.negate(),d.x)
  const waves=swellSpectrum(o)
  const {h,group,gain,crest,quarter}=profile(waves,seconds,p)
  const depth=coast.x.div(o.breakDepth)
  const shelf=smoothstep(0,.95,depth).oneMinus()
  const envelope=smoothstep(-o.height,0,coast.x).mul(shelf.mul(-.37).add(1))
  // A grid too coarse to resolve a wave must not move its silhouette.
  const near=smoothstep(9,15,p.distance(cameraPosition.xz).div(o.length)).oneMinus()
  const supported=smoothstep(.11,.32,coast.z.div(o.length)).oneMinus().mul(near).mul(coast.y)
  const amplitude=supported.mul(envelope).mul(o.height*.49)
  // Account for shaping where the grid resolves the crest. Beyond it
  // the unshaped wave spectrum still contributes its full slope power.
  const gradient=varying(vec2(envelope.mul(coast.y).mul(o.height*.49),mix(float(1),gain,near)))
  const normal=swellSlopes(waves,seconds,varying(p),gradient.x,gradient.y)
  // Normalise phase before testing for a crest. Otherwise a tall train
  // stays solid white for half its period. A new breaker advances faster
  // than the froth left in its wake.
  const size=vec2(crest,quarter).length().max(.35)
  const front=crest.add(quarter.mul(.095)).div(size)
  const tail=crest.mul(.32).sub(quarter.mul(.95)).div(size)
  const breaking=smoothstep(.34,1.11,depth.div(group.mul(.56).add(.46))).oneMinus().mul(supported)
  const strength=smoothstep(.26,1.23,group)
  const ridge=smoothstep(.68,.995,front).mul(strength).mul(breaking)
  const wake=smoothstep(-.86,.88,tail).mul(strength.mul(.7).add(.3)).mul(breaking)
  // A short lip on the forward face. Its width is about a metre in
  // the reference sea. Fade it out before the grid undersamples it.
  const fine=smoothstep(.24,.6,coast.z).oneMinus()
  const lip=smoothstep(.86,1,front.add(quarter.div(size).mul(.18)))
  const chop=grain.sample(p.sub(d.mul(seconds.mul(.89*o.length/o.period))).mul(.036)).level(0)
  const roller=lip.mul(strength).mul(breaking).mul(fine)
  const lift=h.add(chop.r.sub(.2).mul(1.83).mul(roller)).mul(amplitude).min(o.height)
  const wave=varying(vec4(lift,ridge,wake,supported.mul(shelf)))
  const depthHere=coast.x.add(wave.x).max(0)
  const edgeSupport=coast.y.mul(smoothstep(.12,.22,coast.z.div(o.length)).oneMinus())
  function froth(at){
    // Carry large streaks more slowly than the crest. Warp each smaller
    // layer by the last one so bubbles gather in irregular, torn patches.
    const drift=seconds.mul(o.length/o.period)
    const v=at.sub(d.mul(drift.mul(.34))).div(scale)
    const breaker=at.sub(d.mul(drift.mul(.89))).div(scale)
    const swirls=grain.sample(vec2(breaker.dot(d).mul(.038),breaker.dot(side).mul(.017)))
    const big=grain.sample(v.mul(.087))
    const p=v.add(big.rb.sub(.5).mul(.095))
    const torn=grain.sample(p.mul(.26).add(side.mul(seconds.mul(.014))))
    const q=v.add(torn.rb.sub(.5).mul(.035))
    const small=grain.sample(q.mul(.62).sub(d.mul(seconds.mul(.08))))
    const bubbles=grain.sample(v.mul(1.64).add(small.rb.mul(.024)))
    const speckle=grain.sample(v.mul(3.79).add(seconds.mul(.19)))
    const noise=big.r.sub(.5).mul(.68).add(torn.b.sub(.5).mul(.85))
      .add(small.r.sub(.5).mul(.79)).add(bubbles.b.sub(.5).mul(.48))
      .add(small.g.mul(.1)).add(bubbles.g.mul(.16))
    const edge=smoothstep(.004,.083,depthHere).oneMinus().mul(.4).mul(edgeSupport)
    const crest=wave.y.mul(swirls.r.mul(.48).add(.145))
    const wake=wave.z.mul(.245).add(wave.w.mul(.15))
    const foam=crest.add(wake).add(edge)
    const amount=foam.add(noise).add(swirls.b.sub(.5).mul(.39))
    const raft=smoothstep(.34,.59,amount)
    const lace=smoothstep(.14,.42,amount).mul(.34).mul(bubbles.g.add(.19))
    const density=speckle.r.mul(.62).add(bubbles.r.mul(.49)).add(small.b.mul(.23)).add(.066)
    const amountWhite=raft.max(lace).mul(density).clamp().mul(smoothstep(0,.17,foam)).mul(o.foam)
    // Relief on the moving lip and on the smaller clumps. The irregular
    // detail is tied to the same moving coordinates as their coverage.
    const tilt=big.rb.add(torn.br).sub(1).mul(.78).add(small.rb.sub(.5).mul(.66))
    return {amount:amountWhite,tilt}
  }
  return {position:positionGeometry.add(vec3(0,lift,0)),...normal,
    // Pixel-sized slopes come from filtered wave tiles. They keep
    // their energy when the grid can no longer displace a crest.
    moving:coast.y,depth:depthHere,froth,kind:o.kind}
}
