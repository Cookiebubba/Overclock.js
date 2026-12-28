// Browser worker and Node share this transform for glTF-style material maps.
// Inputs are RGBA8 pixels in source image order (top row first, which is the
// glTF texture orientation). The output chain is largest level first.
const linear=Float32Array.from({length:256},(_,i)=>{
  const x=i/255
  return x<=.04045?x/12.92:((x+.055)/1.055)**2.4
})
const srgb=x=>x<=.0031308?x*12.92:1.055*x**(1/2.4)-.055
export const materialRoles=['color','normal','data','orm']

function checkSize(width,height){
  for(const n of [width,height])
    if(!Number.isInteger(n)||n<1||n>8192)throw RangeError('Expected dimensions from 1 to 8192')
}
export function levelSizes(width,height){
  checkSize(width,height)
  const out=[]
  for(let w=width,h=height;;w=Math.max(1,w>>1),h=Math.max(1,h>>1)){
    out.push([w,h])
    if(w===1&&h===1)return out
  }
}
export function chainBytes(width,height){
  return levelSizes(width,height).reduce((n,[w,h])=>n+w*h*4,0)
}

// Box filter one channel in place. Works for rectangles down to 1×1.
function reduce(a,w,h){
  const w2=Math.max(1,w>>1),h2=Math.max(1,h>>1),dx=w>1?1:0,dy=h>1?w:0
  if((w>1&&w%2)||(h>1&&h%2)){
    // Odd edges straddle output texels. Count the overlap in integer
    // units of 1/w2 and 1/h2 so the last row and column contribute too.
    for(let y=0;y<h2;y++)for(let x=0;x<w2;x++){
      const left=x*w,right=left+w,top=y*h,bottom=top+h
      let sum=0
      for(let j=Math.floor(top/h2);j*h2<bottom;j++){
        const rows=Math.min(bottom,(j+1)*h2)-Math.max(top,j*h2)
        for(let i=Math.floor(left/w2);i*w2<right;i++){
          const cols=Math.min(right,(i+1)*w2)-Math.max(left,i*w2)
          sum+=a[j*w+i]*cols*rows
        }
      }
      a[y*w2+x]=sum/(w*h)
    }
    return
  }
  for(let y=0;y<h2;y++)for(let x=0;x<w2;x++){
    const p=(y*(h>1?2:1))*w+x*(w>1?2:1)
    a[y*w2+x]=.25*(a[p]+a[p+dx]+a[p+dy]+a[p+dx+dy])
  }
}

// Unit normals per texel, then averaged per level. The shortened mean is the
// Toksvig-style measure of lost detail, used to widen roughness in 'orm'.
function normalChannels(pixels,n){
  const x=new Float32Array(n),y=new Float32Array(n),z=new Float32Array(n)
  for(let i=0;i<n;i++){
    const a=pixels[4*i]/127.5-1,b=pixels[4*i+1]/127.5-1,c=pixels[4*i+2]/127.5-1
    const d=Math.sqrt(a*a+b*b+c*c)||1
    x[i]=a/d;y[i]=b/d;z[i]=c/d
  }
  return [x,y,z]
}

// role: color (sRGB, reduced in linear light), normal (tangent XYZ,
// renormalized), data (independent linear channels), orm (glTF
// occlusion/roughness/metal; roughness absorbs a same-size normal map's
// variance). Alpha is always reduced linearly.
export function materialMips(role,pixels,width,height,normal){
  if(!materialRoles.includes(role))throw Error('Unknown material role '+role)
  const sizes=levelSizes(width,height),n=width*height
  if(pixels?.length!==n*4)throw Error('Mismatched map dimensions')
  if(normal&&(role!=='orm'||normal.length!==n*4))throw Error('Mismatched normal map')
  const output=new Uint8ClampedArray(chainBytes(width,height))
  const channels=[0,1,2,3].map(c=>{
    const a=new Float32Array(n)
    for(let i=0;i<n;i++)a[i]=role==='color'&&c<3?linear[pixels[4*i+c]]:pixels[4*i+c]/255
    return a
  })
  const [nx,ny,nz]=role==='normal'?normalChannels(pixels,n):normal?normalChannels(normal,n):[]
  let base=0
  for(const [i,[w,h]] of sizes.entries()){
    for(let j=0;j<w*h;j++){
      const o=base+4*j
      if(nx){
        const d=Math.max(1e-6,Math.sqrt(nx[j]*nx[j]+ny[j]*ny[j]+nz[j]*nz[j]))
        if(role==='normal'){
          output[o]=127.5*(nx[j]/d+1)
          output[o+1]=127.5*(ny[j]/d+1)
          output[o+2]=127.5*(nz[j]/d+1)
        }else{
          output[o]=255*channels[0][j]
          output[o+1]=255*Math.min(1,Math.sqrt(channels[1][j]**2+Math.max(0,1-d)*.3))
          output[o+2]=255*channels[2][j]
        }
      }else for(let c=0;c<3;c++)output[o+c]=255*(role==='color'?srgb(channels[c][j]):channels[c][j])
      output[o+3]=255*channels[3][j]
    }
    base+=4*w*h
    if(i<sizes.length-1)for(const a of nx?[...channels,nx,ny,nz]:channels)reduce(a,w,h)
  }
  return output
}
