export const hash=(x,z,s)=>{
  let h=Math.imul(x,0x27d4eb2d)^Math.imul(z,0x165667b1)^Math.imul(s,0x9e3779b1)
  h=Math.imul(h^h>>>15,0x2c1b3c6d);h=Math.imul(h^h>>>12,0x297a2d39)
  return (h^h>>>15)>>>0
}
const R=.7071067811865476,GX=[1,-1,0,0,R,-R,R,-R],GZ=[0,0,1,-1,R,R,-R,-R]

// A tile visits many points in one noise cell, often interleaved
// with other octaves. Remember one cell per seed slot in 8 KiB.
// Check the entire key so another world or octave can only evict it.
const cells=new Float64Array(256*4).fill(NaN)

// Gradient noise, about -0.7..0.7, with its slope: o[0] the value, o[1] and o[2] d/dx and d/dz.
export function noise(x,z,seed,o){
  const ix=Math.floor(x),iz=Math.floor(z),fx=x-ix,fz=z-iz
  const u=fx*fx*fx*(fx*(fx*6-15)+10),v=fz*fz*fz*(fz*(fz*6-15)+10)
  const i=(seed&255)*4
  if(cells[i]!==ix||cells[i+1]!==iz||cells[i+2]!==seed){
    cells[i]=ix
    cells[i+1]=iz
    cells[i+2]=seed
    // Each corner chooses one of eight gradients.
    cells[i+3]=((hash(ix,iz,seed)&7)<<9)|((hash(ix+1,iz,seed)&7)<<6)|
      ((hash(ix,iz+1,seed)&7)<<3)|(hash(ix+1,iz+1,seed)&7)
  }
  const bits=cells[i+3]|0
  const a=bits>>9,b=bits>>6&7,c=bits>>3&7,d=bits&7
  const na=GX[a]*fx+GZ[a]*fz,nb=GX[b]*(fx-1)+GZ[b]*fz,nc=GX[c]*fx+GZ[c]*(fz-1),nd=GX[d]*(fx-1)+GZ[d]*(fz-1),k=na-nb-nc+nd
  const value=na+u*(nb-na)+v*(nc-na)+u*v*k
  if(!o)return value
  const du=30*fx*fx*(fx*(fx-2)+1),dv=30*fz*fz*(fz*(fz-2)+1)
  o[0]=value
  o[1]=GX[a]+u*(GX[b]-GX[a])+v*(GX[c]-GX[a])+u*v*(GX[a]-GX[b]-GX[c]+GX[d])+du*(nb-na+v*k)
  o[2]=GZ[a]+u*(GZ[b]-GZ[a])+v*(GZ[c]-GZ[a])+u*v*(GZ[a]-GZ[b]-GZ[c]+GZ[d])+dv*(nc-na+u*k)
  return o[0]
}
