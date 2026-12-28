import {sprayGrid} from './spray-anchors.js'
import {DataTexture,RedFormat,LinearFilter,LinearMipmapLinearFilter,SRGBColorSpace} from "../../node_modules/three/build/three.webgpu.js"

const across=.94,along=.91
const clamp=x=>Math.min(1,Math.max(0,x))
const byte=x=>Math.round(255*clamp(x))
const srgb=x=>byte(x<.0031308?12.92*x:1.055*x**(1/2.4)-.055)

// The near model already supplies the growing shoots. Project them
// orthographically into the UV tile of the parent tree. Store pigment
// and tangent-space normals, never the colour of the current light.
// The temporary buffer holds depth, RGB, normal and sample count.
function project(g,n,turn,down,buf){
  buf.fill(0)
  const {position:p,color:c,normal:v}=g.attributes
  const cs=Math.cos(turn),sn=Math.sin(turn),sign=down?1:-1
  const points=new Float32Array(p.count*9)
  for(let i=0,k=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
    points[k++]=(.5+across*(x*cs+z*sn))*n-.5
    points[k++]=(.5+along*(y-.5)*sign)*n-.5
    points[k++]=1+z*cs-x*sn
    points[k++]=c.getX(i);points[k++]=c.getY(i);points[k++]=c.getZ(i)
    const a=v.getX(i),b=v.getY(i),d=v.getZ(i)
    const flip=d*cs-a*sn<0?-1:1
    points[k++]=(a*cs+d*sn)*flip
    points[k++]=b*sign*flip
    points[k++]=(d*cs-a*sn)*flip
  }
  const idx=g.index.array
  for(let i=0;i<idx.length;i+=3){
    const a=idx[i]*9,b=idx[i+1]*9,c=idx[i+2]*9
    const x0=points[a],x1=points[b],x2=points[c],y0=points[a+1],y1=points[b+1],y2=points[c+1]
    const det=(y1-y2)*(x0-x2)+(x2-x1)*(y0-y2)
    if(Math.abs(det)<1e-8)continue
    const left=Math.max(1,Math.ceil(Math.min(x0,x1,x2))),right=Math.min(n-2,Math.max(x0,x1,x2))
    const top=Math.max(1,Math.ceil(Math.min(y0,y1,y2))),bottom=Math.min(n-2,Math.max(y0,y1,y2))
    for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++){
      const u=((y1-y2)*(x-x2)+(x2-x1)*(y-y2))/det
      const v=((y2-y0)*(x-x2)+(x0-x2)*(y-y2))/det,w=1-u-v
      if(u<0||v<0||w<0)continue
      const k=8*(y*n+x)
      buf[k+7]++
      const depth=points[a+2]*u+points[b+2]*v+points[c+2]*w
      if(depth<buf[k])continue
      buf[k]=depth
      for(let h=1;h<7;h++)buf[k+h]=points[a+2+h]*u+points[b+2+h]*v+points[c+2+h]*w
    }
  }
  let filled=0
  for(let k=0;k<buf.length;k+=8)if(buf[k+7]){
    // Nearby needles hide some of the sky and darken the core. At
    // coarse levels never mix a black background into the pigments.
    const light=.48+.52/Math.sqrt(buf[k+7])
    for(let j=1;j<=3;j++)buf[k+j]*=light
    buf[k]=1
    filled++
  }
  return filled/(n*n)
}

// Keep the running sums premultiplied by *true* coverage. Each level
// gets its own fitted cutoff, never a correction on top of a correction.
function shrink(buf,n){
  const stride=n*8
  for(let y=0,k=0;y<n;y+=2)for(let x=0;x<n;x+=2){
    const j=y*stride+x*8
    for(let a=j;a<j+7;a++)buf[k++]=(buf[a]+buf[a+8]+buf[a+stride]+buf[a+stride+8])*.25
    k++
  }
}

// A small tile can keep the right total area yet lose the axis
// joining the tip to the tree. Reserve about one texel along the
// projected stem, or a pair when the leader sheets coincide.
function spineMask(buf,n,points,turn,down,paired){
  if(!points||n<8||n>64)return
  const cs=Math.cos(turn),sn=Math.sin(turn)
  const mask=new Uint8Array(n*n)
  let x0,y0
  for(const p of points){
    const x1=(.5+across*(p.x*cs+p.z*sn))*n-.5
    const y1=(.5+along*(p.y-.5)*(down?1:-1))*n-.5
    if(y0!==undefined&&y1!==y0){
      const last=Math.min(n-1,Math.floor(Math.max(y0,y1)))
      for(let y=Math.max(0,Math.ceil(Math.min(y0,y1)));y<=last;y++){
        const u=x0+(x1-x0)*(y-y0)/(y1-y0)
        const x=Math.round(u),j=y*n+x
        if(x>=0&&x<n&&buf[8*j])mask[j]=255
        // Near an edge the filter straddles two texels. Usually a
        // fractional contribution in the second one is enough.
        const step=Math.sign(u-x)
        if(!step||x+step<0||x+step>=n||!buf[8*(j+step)])continue
        if(paired&&x>=0&&x<n&&buf[8*j]){
          // Where the crossed sheets coincide, keep both central
          // samples and soften the edge into their colour padding.
          mask[j+step]=255
          if(x-step>=0&&x-step<n)mask[j-step]=byte(.4)
          if(x+2*step>=0&&x+2*step<n)mask[j+2*step]=byte(.4)
        }else mask[j+step]=byte(.8*Math.abs(u-x))
      }
    }
    x0=x1;y0=y1
  }
  return mask
}

function fit(buf,n,area,mask){
  const hist=new Uint32Array(256)
  // Deduct the reserved texels from the same coverage target. Leave
  // the actual sums alone so smaller levels still get the true mean.
  let left=area*n*n,cut=255
  for(let j=0;j<n*n;j++){
    if(mask&&mask[j]>=128)left--
    else hist[byte(buf[j*8])]++
  }
  for(;cut>1;cut--)if((left-=hist[cut])<=0)break
  return Math.min(2.8,Math.max(.72,128/cut))
}

function writeTile(buf,n,area,x0,y0,layer,mask,paired=false){
  const {pigment,normal,width}=layer
  // Below one pixel per shoot use the mean. Boosting that last
  // texel would turn a grazing sample into a completely solid tile.
  const gain=n===1?1:fit(buf,n,area)
  const adjusted=mask?fit(buf,n,area,mask):gain
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    let j=(y*n+x)*8
    // Keep the same pigment and normal padding even if the adjusted
    // cutoff rounds a nearly transparent texel down to zero.
    const original=byte(buf[j]*gain),k=4*((y0+y)*width+x0+x)
    // Only the paired spine has a soft edge in the colour padding.
    const alpha=mask&&(original||paired)?Math.max(byte(buf[j]*adjusted),mask[y*n+x]):original
    if(!original){
      // Carry the nearest valid colour across the filter footprint.
      if(x&&buf[j-8])j-=8
      else if(x<n-1&&buf[j+8])j+=8
      else if(y&&buf[j-n*8])j-=n*8
      else if(y<n-1&&buf[j+n*8])j+=n*8
      else continue
    }
    const count=buf[j]
    pigment[k]=srgb(buf[j+1]/count)
    pigment[k+1]=srgb(buf[j+2]/count)
    pigment[k+2]=srgb(buf[j+3]/count)
    pigment[k+3]=alpha
    const a=buf[j+4],b=buf[j+5],c=Math.max(buf[j+6],count*.17)
    const scale=.5/Math.hypot(a,b,c)
    normal[k]=byte(.5+scale*a)
    normal[k+1]=byte(.5+scale*b)
    normal[k+2]=byte(.5+scale*c)
    normal[k+3]=255
  }
}

function texture(levels,key){
  const mips=levels.map(({width,height,...row})=>{
    if(key!=='alpha')return {data:row[key],width,height}
    const data=new Uint8Array(width*height)
    for(let i=0;i<data.length;i++)data[i]=row.pigment[4*i+3]
    return {data,width,height}
  })
  const {data,width,height}=mips[0]
  const t=new DataTexture(data,width,height)
  t.name='Spray '+key
  t.mipmaps=mips
  if(key==='pigment')t.colorSpace=SRGBColorSpace
  if(key==='alpha')t.format=RedFormat
  t.minFilter=LinearMipmapLinearFilter
  t.magFilter=LinearFilter
  t.anisotropy=4
  t.generateMipmaps=false
  t.needsUpdate=true
  return t
}

export function imprintLevels({tiles,pendant=[],spines=[],imprint:size,keepLeaders},geometry,axes){
  const {w,h}=sprayGrid({tiles,pendant})
  if(![64,128,256,512].includes(size)||w*size>4096||h*size>4096)
    throw RangeError('Invalid spray imprint size')
  const levels=[]
  for(let width=w*size,height=h*size;;width=Math.max(1,width>>1),height=Math.max(1,height>>1)){
    const pigment=new Uint8Array(width*height*4),normal=new Uint8Array(pigment.length)
    new Uint32Array(normal.buffer).fill(0xffff8080)
    levels.push({width,height,pigment,normal})
    if(width===1&&height===1)break
  }
  const n=size*4,buf=new Float32Array(n*n*8)
  const tail=new Float32Array(w*h*8)
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const style=tiles[y][x],turn=.62*Math.sin((x+y*w)*2.51+.29)
    const down=pendant.includes(style),keep=spines.includes(style)
    const axis=keep?axes?.get(style):null
    if(keep&&!(axis?.length>=2))throw RangeError('Missing spray spine for '+style)
    const area=project(geometry(style),n,turn,down,buf)
    for(let s=n,i=-2;s>1;){
      shrink(buf,s)
      s>>=1
      if(++i<0)continue
      const paired=keepLeaders&&style==='leader'&&s<=16
      const mask=spineMask(buf,s,axis,turn,down,paired)
      writeTile(buf,s,area,x*s,y*s,levels[i],mask,paired)
    }
    tail.set(buf.subarray(0,8),(y*w+x)*8)
  }
  // Below a texel per tile the footprint can cross several tiles.
  // Sum their actual area, including the last row on odd-sized grids.
  for(let i=Math.log2(size)+1;i<levels.length;i++){
    const layer=levels[i],{width,height}=layer
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const x0=Math.floor(x*w/width),y0=Math.floor(y*h/height)
      const x1=Math.floor((x+1)*w/width),y1=Math.floor((y+1)*h/height)
      buf.fill(0,0,8)
      for(let j=y0;j<y1;j++)for(let k=x0;k<x1;k++)
        for(let c=0;c<7;c++)buf[c]+=tail[(j*w+k)*8+c]
      for(let c=0;c<7;c++)buf[c]/=(x1-x0)*(y1-y0)
      if(buf[0])writeTile(buf,1,buf[0],x,y,layer)
    }
  }
  return levels
}

export function sprayImprint(levels){
  const map=texture(levels,'pigment'),normalMap=texture(levels,'normal')
  let alpha
  const shadowAlpha=()=>alpha??=texture(levels,'alpha')
  return {map,normalMap,shadowAlpha,dispose(){map.dispose();normalMap.dispose();alpha?.dispose()}}
}
