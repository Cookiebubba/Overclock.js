import {DataTexture,LinearFilter,LinearMipmapLinearFilter} from "../../node_modules/three/build/three.webgpu.js"
import {hash,noise} from './noise.js'
import {bellPigment} from './bell-veins.js'

const clamp=t=>Math.max(0,Math.min(1,t))
const byte=t=>Math.round(255*clamp(t))
const line=(d,r)=>clamp(1-Math.abs(d)/r)**2

// A unit-height blade, each side measured in half-widths. The lines
// that share the midrib at the tip have constant physical thickness.
// The clear lower corner is neutral for stems and flower parts.
export const bladeWidth=t=>.023+.977*Math.sin(Math.PI*t**1.09)**.87
export const bladeUV=(t,u)=>[.5+.46*u*bladeWidth(t),.05+.90*t]

function blade(w,h,colour,height,seed,depth,contrast,style){
  const feather=style==='pinnate'
  for(let j=0;j<h;j++){
    const t=((j+.5)/h-.05)/.9
    if(t<0||t>1)continue
    const radius=bladeWidth(t)
    for(let i=0;i<w;i++){
      const x=((i+.5)/w-.5)/.46
      if(Math.abs(x)>radius+.04)continue
      const k=i+j*w
      const cloud=noise(x*3,t*6,seed)
      const wave=noise(x*12,t*19,seed+1)
      const speck=noise(x*56,t*101,seed+2)
      const grain=hash(i,j,seed+3)/4294967296-.5
      const d=Math.abs(x+.019*cloud+.006*wave)
      const side=radius*(.92+.16*t)
      const u=d/Math.max(.08,radius)
      const a=line(d,.033-.016*t)
      const b=line(d-.39*side,.024-.01*t)
      const c=line(d-.746*side,.021-.009*t)
      const rib=feather?a:Math.max(a,.95*b,.84*c)
      // Smaller laterals run outwards and forwards, branching within
      // the spaces between adjacent ribs.
      const y=feather?8*t-1.07*d-.58*u*u+.29*cloud+.08*wave:12*t-3.43*d-.55*u*u+.41*cloud+.12*wave
      const cell=line(y-Math.round(y),.129)
      const fork=line(y+.44+1.9*d-Math.round(y+.44+1.9*d),.086)
      const margin=line(radius-d,.025)
      const small=cell*(feather?1.4:.77)+fork*.39
      const tone=.836+contrast*(.118*cloud+.099*wave+.107*speck+.072*grain-.31*rib-.103*small)
      colour.set([byte(tone+.114*margin),byte(tone+.039*margin),byte(tone-.153*margin),255],4*k)
      height[k]=depth*(.51*wave+.16*speck+.071*grain-.84*Math.sqrt(rib)-.16*small+.18*margin)
    }
  }
}

// Down on the surface sits above a pale rib and a web of smaller
// veins. The short strokes have a preferred direction toward the
// tip. Keep them in the same mip chain as the colour and relief.
function silky(w,h,colour,height,seed,depth,contrast){
  const hairs=new Float32Array(w*h)
  const draw=(i,k)=>hash(i,276+k,seed+13)/4294967296
  for(let i=0;i<9000;i++){
    const a=draw(i,0)*w,b=draw(i,1)*h
    const angle=2.42*(draw(i,2)-.5)+(a>w/2?.31:-.31)
    const dx=Math.sin(angle),dy=Math.cos(angle),n=5+Math.floor(9*draw(i,3))
    const curl=(draw(i,4)-.5)*.1,amount=.35+.65*draw(i,5)
    for(let j=0;j<n;j++){
      const s=j/n,d=j*(1-s)*curl*n
      const x=Math.floor(a+j*dx+d*dy),y=Math.floor(b+j*dy-d*dx)
      if(x>=0&&x<w&&y>=0&&y<h){
        const k=x+y*w
        hairs[k]=Math.max(hairs[k],amount*4*s*(1-s))
      }
    }
  }
  for(let j=0;j<h;j++){
    const t=((j+.5)/h-.05)/.9
    if(t<0||t>1)continue
    const radius=bladeWidth(t)
    for(let i=0;i<w;i++){
      const x=((i+.5)/w-.5)/.46
      if(Math.abs(x)>radius+.045)continue
      const k=i+j*w,d=Math.abs(x),u=d/Math.max(.1,radius)
      const broad=noise(x*3.9,t*6.1,seed)
      const wave=noise(x*14,t*17,seed+1)
      const grain=noise(x*43,t*85,seed+2)
      const rib=line(d,.057-.028*t),rim=line(radius-d,.045)
      // Successive veins run outward from the midrib and then
      // turn along the margin. Offset the two sides of the blade.
      const a=t*8.3-1.01*d-.59*u*u+.29*broad+.092*wave+(x<0?.22:0)
      const b=d*6.8+t*4+.26*wave+.13*grain
      const main=line(a-Math.round(a),.116)
      const f=a*2.83+.77*d+.34*wave
      const fork=line(f-Math.round(f),.106)
      const web=line(b-Math.round(b),.12)
      const tip=clamp((1-t)*5)
      const veins=rib*1.23+tip*(.73*main+.36*fork+.22*web)*(1-rib)
      const pile=hairs[k]*(.61+.52*t+.37*wave)
      const ground=.111*broad+.107*wave+.122*grain+.098*(hash(i,j,seed+3)/4294967296-.5)
      const tone=ground+.657*veins+.51*rim+.55*pile
      colour.set([byte(.489+contrast*(tone+.079*rib)),byte(.577+contrast*(.92*tone)),
        byte(.427+contrast*(tone*1.22-.16*rib)),255],4*k)
      height[k]=depth*(.32*wave+.19*grain+.84*veins+.29*pile+.23*rim)
    }
  }
}

function bell(w,h,colour,height,seed,depth,contrast){
  const channel=x=>byte(.9+contrast*(x-.9))
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const pigment=bellPigment((i+.5)/w,(j+.5)/h,i,j,seed)
    if(!pigment)continue
    const [r,g,b,d]=pigment,k=i+j*w
    colour.set([channel(r),channel(g),channel(b),255],4*k)
    height[k]=depth*d
  }
}

export function leafVeins({seed=131,depth=1,contrast=1,style='arched'}={}){
  if(!['arched','pinnate','bell','silky'].includes(style))throw RangeError('Invalid vein style')
  if(!Number.isInteger(seed)||![depth,contrast].every(x=>Number.isFinite(x)&&x>=0&&x<=3))
    throw RangeError('Invalid leaf veins')
  const w=256,h=512
  const colour=new Uint8Array(4*w*h),normal=new Uint8Array(4*w*h),height=new Float32Array(w*h)
  colour.fill(255)
  const paint=style==='bell'?bell:style==='silky'?silky:blade
  paint(w,h,colour,height,seed,depth,contrast,style)
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const k=i+j*w
    const x=i&&i+1<w?(height[k-1]-height[k+1])*.5:0
    const y=j&&j+1<h?(height[k-w]-height[k+w])*.5:0
    const scale=.5/Math.sqrt(x*x+y*y+1)
    normal.set([byte(.5+x*scale),byte(.5+y*scale),byte(.5+scale),255],k*4)
  }
  function texture(name,data){
    const map=new DataTexture(data,w,h)
    map.name=name
    map.minFilter=LinearMipmapLinearFilter
    map.magFilter=LinearFilter
    map.anisotropy=4
    map.generateMipmaps=true
    map.needsUpdate=true
    return map
  }
  return {map:texture('Leaf veins',colour),normalMap:texture('Leaf relief',normal)}
}
