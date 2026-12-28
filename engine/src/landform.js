// Landform helpers for procedural height fields. Pure arithmetic, so
// the same code can run at startup today and inside a terrain cook later.

const tau=2*Math.PI
export const smooth=(a,b,x)=>{
  const t=Math.min(1,Math.max(0,(x-a)/(b-a)))
  return t*t*(3-2*t)
}

// Fall-line gullies. Each lattice cell owns one pivot. Around a pivot the
// field is a cosine whose phase advances along `dir`, so passing the
// contour direction gives ridges and gullies that run straight downhill.
// Feeding the derivative of one octave into the direction of the next
// makes the channels branch, as in Clay John's "Eroded Terrain Noise".
// The compact kernel reaches 1.25 cells. Pivots stay in the middle half
// of their cell, so a 3 x 3 search sees every pivot within reach and the
// nearest one is always closer than that: the field has no seams.
// Writes [value in -1..1, d/dx, d/dz] in cell units. The derivative is
// of the phase alone, which is what steers the following octave.
export function gullies(seed=1){
  const hash=(i,j)=>{
    let h=Math.imul(i,374761393)^Math.imul(j,668265263)^Math.imul(seed,362437)
    h=Math.imul(h^(h>>>13),1274126177)
    return (h^(h>>>16))>>>0
  }
  return (x,z,dx,dz,out)=>{
    const ix=Math.floor(x),iz=Math.floor(z),fx=x-ix,fz=z-iz
    let v=0,gx=0,gz=0,total=0
    for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++){
      const h=hash(ix+i,iz+j)
      const px=fx-i-.25-(h&65535)/131072,pz=fz-j-.25-(h>>>16)/131072
      const k=1-(px*px+pz*pz)/1.5625
      if(k<=0)continue
      const w=k*k,phase=(px*dx+pz*dz)*tau
      const s=-Math.sin(phase)*tau*w
      v+=Math.cos(phase)*w;gx+=s*dx;gz+=s*dz;total+=w
    }
    out[0]=v/total;out[1]=gx/total;out[2]=gz/total
    return out
  }
}

// Cut gullies into one sample of a slope. `g` is the gradient of the
// smooth surface in metres per metre. Each octave is [cell metres, depth
// metres, seed]. Returns the metres to remove, never negative, and adds
// the gradient of the cut to `g` so a later stage sees the eroded slope.
const scratch=[0,0,0]
export function carve(x,z,g,octaves,fields){
  let cut=0
  for(let i=0;i<octaves.length;i++){
    const [cell,depth]=octaves[i]
    const slope=Math.hypot(g[0],g[1])
    if(slope<.04||depth<=0)continue
    const hold=smooth(.1,.48,slope)
    fields[i](x/cell,z/cell,-g[1]/slope,g[0]/slope,scratch)
    const amount=depth*hold*.5
    cut+=amount*(1-scratch[0])
    g[0]+=amount*scratch[1]/cell
    g[1]+=amount*scratch[2]/cell
  }
  return cut
}

// Alternate benches and steps without moving a level by more than
// strength * band / tau. The slope is scaled between 1 - strength and
// 1 + strength, so resistant beds stand as low cliffs above softer ones.
export const benches=(h,band,strength,phase=0)=>
  strength*band/tau*Math.sin(tau*(h+phase)/band)

// Knot index pairs at least `span` either side of each knot, so a
// stencil covers the same ground in a dense survey and a coarse one.
export function straddle(K,span){
  const n=K.length,lo=new Int32Array(n),hi=new Int32Array(n)
  for(let i=0,a=0,b=0;i<n;i++){
    while(K[a+1]<=K[i]-span)a++
    while(b<n-1&&K[b]<K[i]+span)b++
    lo[i]=Math.min(a,Math.max(0,i-1));hi[i]=Math.max(b,Math.min(n-1,i+1))
  }
  return [lo,hi]
}

// Masks from a rectilinear grid with uneven spacing: X and Z are knot
// positions and H is row-major, H[j*nx+i]. Returns per-knot arrays:
//   slope     rise over run of the surface across `span` metres
//   hollow    mean neighbour height minus the knot, over the spacing.
//             Positive in gullies and bowls, negative on spurs
//   scree     0..1 where debris from steeper ground uphill would rest
export function relief(X,Z,H,{span=13,repose=[.42,.56,.74,.9],source=[.78,1.08],reach=5}={}){
  const nx=X.length,nz=Z.length,n=nx*nz
  const slope=new Float32Array(n),hollow=new Float32Array(n),scree=new Float32Array(n)
  const gx=new Float32Array(n),gz=new Float32Array(n)
  const [xl,xr]=straddle(X,span),[zl,zr]=straddle(Z,span)
  for(let j=0;j<nz;j++)for(let i=0;i<nx;i++){
    const o=j*nx+i,a=xl[i],b=xr[i],c=zl[j],d=zr[j]
    const dx=X[b]-X[a],dz=Z[d]-Z[c]
    gx[o]=(H[j*nx+b]-H[j*nx+a])/dx
    gz[o]=(H[d*nx+i]-H[c*nx+i])/dz
    slope[o]=Math.hypot(gx[o],gz[o])
    const mean=(H[j*nx+a]+H[j*nx+b]+H[c*nx+i]+H[d*nx+i])*.25
    hollow[o]=(mean-H[o])/(.25*(dx+dz))
  }
  for(let j=0;j<nz;j++)for(let i=0;i<nx;i++){
    const o=j*nx+i,s=slope[o]
    const rest=smooth(repose[0],repose[1],s)*(1-smooth(repose[2],repose[3],s))
    if(rest<=0)continue
    // Climb the fall line. Debris needs a steeper face above it.
    let u=i,v=j,steepest=0
    for(let k=0;k<reach;k++){
      const q=v*nx+u,m=Math.hypot(gx[q],gz[q])
      if(m<.02)break
      const du=Math.round(gx[q]/m),dv=Math.round(gz[q]/m)
      const nu=du>0?xr[u]:du<0?xl[u]:u,nv=dv>0?zr[v]:dv<0?zl[v]:v
      if(nu===u&&nv===v)break
      u=nu;v=nv
      steepest=Math.max(steepest,slope[v*nx+u])
    }
    scree[o]=rest*smooth(source[0],source[1],steepest)
  }
  return {slope,hollow,scree,gx,gz}
}
