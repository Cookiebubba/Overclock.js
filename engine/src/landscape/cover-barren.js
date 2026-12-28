// Ground cover reads the child habitat even when the height blends
// with the parent. A block is bare only if every bilinear footprint
// must fail the same test in cvSite. Include both edges of each block.
export function barrenCover(slots,columns,tile){
  const n=Math.min(32,tile),stride=tile/n,side=tile+1
  const pages=new Array(slots)
  function bare(a,x,z){
    let rock=true,snow=true,overlap=true,shore=true
    for(let j=z;j<=z+stride;j++)for(let i=x,k=(j*side+i)*4;i<=x+stride;i++,k+=4){
      const r=a[k+1],s=a[k+2]
      if(r!==255)rock=false
      if(s!==255)snow=false
      // Leave a full byte of slack at a mixed rock and snow boundary.
      if(r+s<256)overlap=false
      if(a[k+3]<250)shore=false
      if(!rock&&!snow&&!overlap&&!shore)return false
    }
    return true
  }
  function write(slot,control){
    const prior=pages[slot]
    let flags=null
    if(Number.isInteger(stride)&&control?.length===side*side*4){
      for(let z=0;z<n;z++){
        let mask=0
        for(let x=0;x<n;x++)if(bare(control,x*stride,z*stride))mask|=1<<x
        if(mask){
          if(!flags)flags=prior?.fill(0)??new Uint32Array(n)
          flags[z]=mask
        }
      }
    }
    pages[slot]=flags
  }
  function test(p,i,x,z,size,jitter){
    const flags=pages[(p[i+4]+columns*p[i+5])/side]
    if(!flags)return false
    const ox=p[i+6],oz=p[i+7],step=p[i+12]*stride
    // Include the entire jitter and clump reach and allow for
    // float32 rounding at a large origin. cvSite folds roots back at
    // the tile edge and cvHabitat clamps a sample to the tile. A
    // whole unshifted cell must be in this tile before we can clip.
    const pad=jitter+Math.max(1,Math.abs(ox),Math.abs(oz),Math.abs(x),Math.abs(z),tile*p[i+12])*1e-5
    if(!(x>=ox&&z>=oz&&x+size<=ox+n*step&&z+size<=oz+n*step))return false
    const x0=Math.max(0,Math.floor((x-ox-pad)/step)),x1=Math.min(n-1,Math.floor((x-ox+size+pad)/step))
    const z0=Math.max(0,Math.floor((z-oz-pad)/step)),z1=Math.min(n-1,Math.floor((z-oz+size+pad)/step))
    // Build an inclusive mask, including column 31. Both sides of
    // the comparison below are signed 32-bit results of bitwise AND.
    const mask=(-1<<x0)&(-1>>>(31-x1))
    for(let j=z0;j<=z1;j++)if((flags[j]&mask)!==mask)return false
    return true
  }
  return {write,test}
}
