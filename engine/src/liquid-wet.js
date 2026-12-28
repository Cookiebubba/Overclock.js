import {Data3DTexture,LinearFilter,RedFormat} from "../node_modules/three/build/three.webgpu.js"
import {positionWorld,smoothstep,texture3D,vec2,vec3} from "../node_modules/three/build/three.tsl.js"
import {liquidNoise} from './liquid-surface.js'

// Distance to airborne water in a steady flow. Use the flight of each
// column, not a flat footprint: a shelf behind a drop can be wet while
// the bank just above it stays dry. Stamp a bounded R8 field at load time.
export function sprayField(bands,{cell=.25,reach=1,maxSide=192}={}){
  if(![cell,reach].every(v=>Number.isFinite(v)&&v>0)||
    !Number.isInteger(maxSide)||maxSide<8||maxSide>256)throw RangeError('Invalid spray field settings')
  const lower=[Infinity,Infinity,Infinity],upper=[-Infinity,-Infinity,-Infinity],lanes=[]
  const enclose=(i,a,b)=>{
    lower[i]=Math.min(lower[i],a)
    upper[i]=Math.max(upper[i],b)
  }
  for(const {dx,dz,samples,cell:width} of bands)for(const {x,z,top,bottom,distance,flux} of samples){
    if(![dx,dz,x,z,width,top,bottom,distance,flux].every(Number.isFinite)||width<=0||
       !(top>bottom&&flux>0&&distance>=0)||Math.abs(dx*dx+dz*dz-1)>1e-5)
      throw RangeError('Invalid spray column')
    const height=top-bottom
    const radius=width*.5+reach*Math.min(6,1.34+.96*Math.sqrt(flux*height)+height*.23)
    const lift=Math.min(1.25,radius*.33)
    const runX=distance*dx,runZ=distance*dz
    enclose(0,x+Math.min(0,runX)-radius,x+Math.max(0,runX)+radius)
    enclose(1,bottom-lift,top+lift)
    enclose(2,z+Math.min(0,runZ)-radius,z+Math.max(0,runZ)+radius)
    lanes.push({x,z,top,bottom,height,runX,runZ,radius,lift})
  }
  if(!lanes.length)return null
  const span=upper.map((v,i)=>v-lower[i])
  if(!span.every(v=>v>0&&Number.isFinite(v)))throw RangeError('Invalid spray bounds')
  // One dry texel all around the volume so clamping is dry everywhere
  // outside. Distant regions can be supplied as separate groups.
  const spacing=Math.max(cell,Math.max(...span)/(maxSide-3))
  const size=span.map(s=>Math.ceil(s/spacing)+2)
  const [nx,ny,nz]=size
  const data=new Uint8Array(nx*ny*nz),origin=lower.map(x=>x-spacing)
  const grid=(a,i)=>(a-origin[i])/spacing-.5
  for(const {x,z,top,bottom,height,runX,runZ,radius,lift} of lanes){
    let covered=false
    for(let j=Math.max(1,Math.ceil(grid(bottom-lift,1)));j<=Math.min(ny-2,grid(top+lift,1));j++){
      const y=origin[1]+(j+.5)*spacing
      const outside=Math.max(0,y-top,bottom-y)/lift
      const t=Math.sqrt(Math.max(0,Math.min(1,(top-y)/height)))
      const cx=grid(x+t*runX,0),cz=grid(z+t*runZ,2)
      const r=radius*(.56+.44*t)/spacing,scale=1/(r*r)
      const a=Math.max(1,Math.ceil(cx-r)),b=Math.min(nx-2,cx+r)
      for(let k=Math.max(1,Math.ceil(cz-r));k<=Math.min(nz-2,cz+r);k++){
        const q=1-outside*outside-(k-cz)**2*scale,offset=nx*(j+ny*k)
        for(let i=a;i<=b;i++){
          const wet=q-(i-cx)**2*scale
          if(wet>.5/255){
            covered=true
            data[offset+i]=Math.max(data[offset+i],Math.round(wet*255))
          }
        }
      }
    }
    if(!covered)throw RangeError('Spray field too coarse for a column. Use smaller cells or a closer group')
  }
  return {data,size,origin,spacing}
}

// The same wash interface as the shore. Split dark damp stone from a
// reflective film that runs down its face. All receivers share one field.
export function sprayWash(bands,clock,settings){
  const field=sprayField(bands,settings)
  if(!field)return null
  const {data,size,origin,spacing}=field
  const map=new Data3DTexture(data,...size)
  map.name='Waterfall spray'
  map.format=RedFormat
  map.minFilter=map.magFilter=LinearFilter
  map.needsUpdate=true
  const {node:grain,periods}=liquidNoise()
  const p=positionWorld
  const strength=texture3D(map,p.sub(vec3(...origin)).div(vec3(...size).mul(spacing))).level(0).r
  const side=p.x.mul(.77).add(p.z)
  const patch=grain.sample(vec2(side,p.y).mul(1.33/periods)).xz
  const run=grain.sample(vec2(side.mul(10),p.y.mul(2.1).add(clock.mul(.67))).div(periods)).xz
  const water=strength.add(patch.x.sub(.5).mul(.55)).add(run.x.sub(.5).mul(.22))
  const damp=smoothstep(.1,.58,water).mul(smoothstep(.01,.22,strength))
  const fresh=smoothstep(.51,.98,water.add(run.y.sub(.5).mul(.35))).mul(damp)
  return {fresh,damp,stats:{size,spacing,bytes:data.byteLength},dispose:()=>map.dispose()}
}
