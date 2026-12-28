// A clear daytime sky worked out from the air itself: sunlight scattered
// once (Rayleigh and Mie) through a spherical atmosphere, plus a small share
// for light scattered again. On the CPU, so it is the same on every machine
// and needs no download. Returns an equirectangular half-float texture,
// rows from straight down to straight up, as three samples it unflipped.
// The sun's own disc is left out: it is the scene's directional light.
import * as T from "../node_modules/three/build/three.webgpu.js"

export function clearSky(toSun,{width=512,height=256,strength=18,ground=[.42,.4,.37]}={}){
  const R=6371e3,top=6471e3,HR=8e3,HM=1200,bR=[5.8e-6,13.5e-6,33.1e-6],bM=9e-6,g=.76
  const out=new Uint16Array(width*height*4),half=T.DataUtils.toHalfFloat,eye=R+50
  const edge=(r,mu)=>-r*mu+Math.sqrt(Math.max(0,r*r*(mu*mu-1)+top*top))
  const sun=[toSun.x,toSun.y,toSun.z],steps=20,inner=8
  const radiance=(dx,dy,dz)=>{
    const far=edge(eye,dy),ds=far/steps,mu=dx*sun[0]+dy*sun[1]+dz*sun[2]
    const pR=3/(16*Math.PI)*(1+mu*mu),pM=3/(8*Math.PI)*((1-g*g)*(1+mu*mu))/((2+g*g)*Math.pow(1+g*g-2*g*mu,1.5))
    let oR=0,oM=0;const L=[0,0,0]
    for(let i=0;i<steps;i++){
      const s=(i+.5)*ds,x=dx*s,y=eye+dy*s,z=dz*s,r=Math.hypot(x,y,z),h=Math.max(0,r-R),a=Math.exp(-h/HR)*ds,b=Math.exp(-h/HM)*ds
      const ms=(x*sun[0]+y*sun[1]+z*sun[2])/r,dl=edge(r,ms)/inner
      let lR=0,lM=0
      for(let k=0;k<inner;k++){const t=(k+.5)*dl,q=Math.max(0,Math.hypot(x+sun[0]*t,y+sun[1]*t,z+sun[2]*t)-R);lR+=Math.exp(-q/HR)*dl;lM+=Math.exp(-q/HM)*dl}
      for(let c=0;c<3;c++){
        const through=Math.exp(-(bR[c]*(oR+a/2+lR)+1.1*bM*(oM+b/2+lM)))
        L[c]+=through*(bR[c]*a*(pR+.04)+bM*b*(pM+.02))
      }
      oR+=a;oM+=b
    }
    return L.map(v=>v*strength)
  }
  for(let j=0;j<height;j++){
    const el=((j+.5)/height-.5)*Math.PI,y=Math.sin(el),c=Math.cos(el)
    for(let i=0;i<width;i++){
      const az=((i+.5)/width-.5)*Math.PI*2,o=(j*width+i)*4
      // Below the horizon the lit ground, over a few degrees, not at a line.
      const down=Math.min(1,Math.max(0,-y/.12)),sky=down<1?radiance(c*Math.cos(az),Math.max(.005,y),c*Math.sin(az)):ground
      const L=sky.map((v,k)=>v+(ground[k]-v)*down)
      for(let k=0;k<3;k++)out[o+k]=half(Math.min(64,L[k]))
      out[o+3]=half(1)
    }
  }
  const make=()=>{
    const t=new T.DataTexture(out,width,height,T.RGBAFormat,T.HalfFloatType)
    t.mapping=T.EquirectangularReflectionMapping;t.minFilter=t.magFilter=T.LinearFilter;t.wrapS=T.RepeatWrapping
    t.colorSpace=T.LinearSRGBColorSpace;t.needsUpdate=true
    return t
  }
  return skyTextures(make())
}

// Install once, before compiling. Release only our own textures, preserving
// any replacements installed by the caller between setup and disposal.
function skyTextures(background,environment=background){
  let target,previous,closed=false
  return {
    update(scene){
      if(closed||target)return
      target=scene
      previous={background:scene.background,environment:scene.environment}
      Object.assign(scene,{background,environment})
    },
    dispose(){
      if(closed)return
      closed=true
      if(target?.background===background)target.background=previous.background
      if(target?.environment===environment)target.environment=previous.environment
      background.dispose()
      if(environment!==background)environment.dispose()
      target=previous=null
    }
  }
}

// Elevation and azimuth in radians.
export function sunDirection(el,az){
  return new T.Vector3(Math.cos(el)*Math.cos(az),Math.sin(el),Math.cos(el)*Math.sin(az)).normalize()
}

// A photographed sky (an equirectangular .hdr), turned so that its sun stands
// in direction `want` (radians in xz, atan2(z,x)). Returns {el, turn, toSun,
// update(scene)}: the sun's elevation, how far the sky was turned, the
// direction to the sun, and what puts the sky into the scene.
//  - The sun overflows half floats (Infinity) and poisons filtering and the
//    environment's prefilter: the sky is clamped to 64, the sun itself is the
//    scene's directional light.
//  - Rows are flipped here: WebGPU uploads a flipY half-float DataTexture as
//    zeros. Turned by shifting columns: three r180's backgroundRotation breaks
//    the equirectangular background shader on WebGPU.
//  - Linear filters: with nearest ones r180 builds an invalid background shader.
export async function hdriSky(url,want=0){
  const {HDRLoader}=await import("../node_modules/three/examples/jsm/loaders/HDRLoader.js")
  const sky=await new HDRLoader().loadAsync(url)
  const {width:W,height:H,data:d}=sky.image,half=d instanceof Uint16Array,row=W*4
  const f=half?T.DataUtils.fromHalfFloat:v=>v
  let best=-1,bi=0
  for(let y=0;y<H/2;y+=2)for(let x=0;x<W;x+=2){const k=(y*W+x)*4,l=f(d[k])+f(d[k+1])+f(d[k+2]);if(l>best){best=l;bi=y*W+x}}
  const sunEl=(1-(Math.floor(bi/W)+.5)/H-.5)*Math.PI,az=((bi%W+.5)/W-.5)*Math.PI*2
  if(half){for(let i=0;i<d.length;i++)if((i&3)!==3&&(d[i]&0x7fff)>0x5400)d[i]=0x5400}
  else for(let i=0;i<d.length;i++)if(!(d[i]<=64))d[i]=64
  const tmp=d.slice(0,row)
  if(sky.flipY)for(let y=0;y<H>>1;y++){const a=y*row,b=(H-1-y)*row;tmp.set(d.subarray(a,a+row));d.copyWithin(a,b,b+row);d.set(tmp,b)}
  const turn=az-want,shift=((Math.round(turn/(Math.PI*2)*W)%W)+W)%W
  if(shift)for(let y=0;y<H;y++){
    const a=y*row
    tmp.set(d.subarray(a,a+row))
    for(let x=0;x<W;x++){const from=((x+shift)%W)*4;for(let c=0;c<4;c++)d[a+x*4+c]=tmp[from+c]}
  }
  const equirect=(data,w,h)=>{
    const t=new T.DataTexture(data,w,h,T.RGBAFormat,sky.type)
    t.mapping=T.EquirectangularReflectionMapping;t.minFilter=t.magFilter=T.LinearFilter
    t.colorSpace=T.LinearSRGBColorSpace;t.needsUpdate=true
    return t
  }
  // The environment's copy is half size.
  const small=new d.constructor((W>>1)*(H>>1)*4)
  for(let y=0;y<H>>1;y++)for(let x=0;x<W>>1;x++)for(let c=0;c<4;c++)small[(y*(W>>1)+x)*4+c]=d[(y*2*W+x*2)*4+c]
  const el=Math.max(.32,Math.min(1.05,sunEl))
  const toSun=sunDirection(el,want)
  sky.dispose()
  return {el,turn,toSun,...skyTextures(equirect(d,W,H),equirect(small,W>>1,H>>1))}
}
