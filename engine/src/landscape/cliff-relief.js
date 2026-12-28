import {DataTexture,NearestFilter,RepeatWrapping} from "../../node_modules/three/build/three.webgpu.js"
import {Fn,If,smoothstep,texture,sampler,vec2,vec3,vec4,wgslFn} from "../../node_modules/three/build/three.tsl.js"
import {hash} from './noise.js'

// One metre per texel. Each joint follows its own broken line across
// the beds. Offset successive sections within a narrow strip so two
// neighbouring joints can approach each other but never cross.
// Together the base and the step take at most .65 + .23 of a spacing.
const side=512
function profile(seed,count,depth,sections){
  const spacing=side/count
  return Array.from({length:count},(_,i)=>{
    const random=k=>hash(i,k,seed)/4294967296
    const base=(i+.65*random(0))*spacing
    const left=.04+.28*random(1),right=.04+.28*random(2)
    const tilt=random(3)-.5,gain=depth*(.42+.83*random(4))
    const n=Math.round(sections*(.7+.6*random(5)))
    const phase=random(6)
    return {left,right,tilt,phase,n,base,gain,random,spacing,edge:0,height:0}
  })
}

// Keep a slight lean, with most of the sideways step in the middle
// third of a transition. Compute each edge once for both neighbours.
function strip(height,faces,j,weight,across){
  const recess=x=>(x*x)*(x*x)
  for(const face of faces){
    const {n,phase,base,spacing,gain,random}=face
    const t=(j*n/side+phase)%n,k=Math.floor(t)
    const u=t-k,w=.35*u+.65*Math.min(1,Math.max(0,3*u-1))
    // Each section gets a random offset and recess. Read only the
    // two adjacent sections, wrapping the last back to the first.
    const a=7+2*k,b=k+1===n?7:a+2
    const x=random(a),y=random(b)
    face.edge=base+.23*spacing*(x+(y-x)*w-.5)
    // Most sections stand proud. Occasionally an edge recedes.
    const start=recess(random(a+1)),end=recess(random(b+1))
    face.height=gain*(1.18-.86*(start+(end-start)*w))
  }
  for(let i=0;i<faces.length;i++){
    const {left,right,tilt,height:depth,edge:a}=faces[i]
    const b=i+1===faces.length?faces[0].edge+side:faces[i+1].edge
    const amplitude=weight*depth
    for(let x=Math.ceil(a);x<b;x++){
      const t=(x-a)/(b-a),u=(x+side)%side
      const face=Math.min(1,t/left,(1-t)/right)
      height[across?u*side+j:j*side+u]+=amplitude*face*(1+tilt*(t-.5))
    }
  }
}

// Interpolate between profiles along the joint. Stagger the ends of
// different sets of joints so there is no common horizontal break.
function joints(height,seed,count,rows,depth,sections,across=false){
  const profiles=Array.from({length:rows},(_,i)=>profile(seed+i,count,depth,sections))
  const phase=hash(0,0,seed)/4294967296
  for(let j=0;j<side;j++){
    const y=j*rows/side+phase
    const k=Math.floor(y),t=y-k,w=t*t*(3-2*t)
    strip(height,profiles[k%rows],j,1-w,across)
    strip(height,profiles[(k+1)%rows],j,w,across)
  }
}

export function cliffMap(seed){
  const h=new Float32Array(side*side)
  joints(h,seed+411,11,3,9,19)
  joints(h,seed+431,37,7,2.4,33)
  joints(h,seed+451,63,13,1.3,55)
  joints(h,seed+471,28,5,1.8,7,true)
  const data=new Uint8Array(4*h.length)
  const at=(x,y)=>h[((y+side)%side)*side+(x+side)%side]
  const encode=s=>Math.max(0,Math.min(255,Math.round(128+56*s)))
  for(let y=0,k=0;y<side;y++)for(let x=0;x<side;x++,k++){
    // Store signed slopes so filtering cancels opposing faces. Estimate
    // shelter in a narrow joint from the height on *both* sides. The
    // texture encodes no sun direction or fixed cast shadow.
    data[4*k]=encode((at(x-1,y)-at(x+1,y))*.5)
    data[4*k+1]=encode((at(x,y-1)-at(x,y+1))*.5)
    const hollow=Math.min(at(x-5,y),at(x+5,y))-h[k]
    data[4*k+2]=Math.round(Math.max(0,Math.min(1,hollow/5))*255)
    data[4*k+3]=255
  }
  const map=new DataTexture(data,side,side)
  map.name='Cliff joints'
  map.wrapS=map.wrapT=RepeatWrapping
  // Bind just the texture in Three. The bed sampler below still
  // filters within and between the generated mip levels.
  map.minFilter=map.magFilter=NearestFilter
  map.generateMipmaps=true
  map.needsUpdate=true
  return map
}

// Full terrain already occupies all 16 samplers. Share the trilinear
// repeat sampler for the column of rock beds. Take gradients outside
// the branch so adjacent bare and forested fragments filter alike.
const read=wgslFn(`
fn cliffJoint(field: texture_2d<f32>, tile: sampler, uv: vec2f, dx: vec2f, dy: vec2f) -> vec4f {
  return textureSampleGrad(field, tile, uv, dx, dy);
}`)

// The two vertical projections follow the same folded elevation as
// the rock scans. Shear the long cuts slightly in opposite directions.
export function cliffSample(map,beds,strength,{p,bed,up,weights,weather,cuts,lines,d,exposed,distant}){
  const fade=distant?1:smoothstep(64,172,d)
  const amount=smoothstep(.43,.82,up).oneMinus().mul(fade).mul(strength)
  const use=exposed.and(amount.greaterThan(0))
  const h=bed.add(weather.x.mul(2.55))
  // Let the lip of a bed interrupt a long cut. Reuse the grain's
  // horizontal bands so their offset vanishes with the same filter.
  const uv=p.xz.add(bed.mul(vec2(.09,-.14))).add(cuts.mul(3.7)).add(weather.mul(7)).add(lines.mul(2.4))
  const field=texture(map),tile=sampler(beds)
  const sample=u=>Fn(()=>{
    const st=vec2(u,h).div(side).toVar(),dx=st.dFdx().toVar(),dy=st.dFdy().toVar()
    const result=vec4(0).toVar()
    If(use,()=>result.assign(read({field,tile,uv:st,dx,dy})))
    return result
  })()
  const a=sample(uv.y),b=sample(uv.x)
  const decode=t=>t.mul(255).sub(128).div(56)
  const x=decode(b.r).mul(weights.z),z=decode(a.r).mul(weights.x)
  const y=decode(a.g).mul(weights.x).add(decode(b.g).mul(weights.z))
  const cavity=a.b.mul(weights.x).add(b.b.mul(weights.z))
  return {slope:vec3(x,y,z).mul(amount),shelter:cavity.mul(amount).mul(.4)}
}
