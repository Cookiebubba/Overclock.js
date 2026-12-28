// Lattice noise with analytic derivatives for terrain synthesis. Pure
// arithmetic on world coordinates: the same position gives the same
// value in every tile, which is what keeps tile edges seamless.

// Value noise in -1..1 on the integer lattice with a quintic fade.
// Writes [value, d/dx, d/dz].
export function lattice(seed=1){
  const hash=(i,j)=>{
    let h=Math.imul(i,374761393)^Math.imul(j,668265263)^Math.imul(seed,2246822519)
    h=Math.imul(h^(h>>>13),1274126177)
    return ((h^(h>>>16))>>>0)/2147483648-1
  }
  return (x,z,out)=>{
    const ix=Math.floor(x),iz=Math.floor(z),fx=x-ix,fz=z-iz
    const a=hash(ix,iz),b=hash(ix+1,iz),c=hash(ix,iz+1),d=hash(ix+1,iz+1)
    const u=fx*fx*fx*(fx*(fx*6-15)+10),v=fz*fz*fz*(fz*(fz*6-15)+10)
    const du=30*fx*fx*(fx-1)*(fx-1),dv=30*fz*fz*(fz-1)*(fz-1)
    const k1=b-a,k2=c-a,k3=a-b-c+d
    out[0]=a+k1*u+k2*v+k3*u*v
    out[1]=du*(k1+k3*v)
    out[2]=dv*(k2+k3*u)
    return out
  }
}

// Ridged sum: each octave is 1 - |noise|, squared, so crests are sharp
// lines and hollows are round. An octave adds less where the octaves
// before it already made the ground steep, which leaves smooth aprons
// below broken crests instead of even roughness everywhere. The
// damping follows Quilez, "Value noise derivatives" (2008), and de
// Carpentier, "Scape: procedural basics" (2008), both cited from memory.
// `octaves` is [[cell metres, amplitude metres], ...]. Each octave is
// turned 37 degrees from the last so creases do not line up.
// Writes [height about zero in metres, d/dx, d/dz].
export function ridged(seed,octaves,damping=1.6){
  const fields=octaves.map((_,i)=>lattice(seed+i*17)),n=[0,0,0]
  const turn=octaves.map((_,i)=>[Math.cos(i*.6458),Math.sin(i*.6458)])
  return (x,z,out)=>{
    let h=0,gx=0,gz=0
    for(let i=0;i<octaves.length;i++){
      const [cell,amp]=octaves[i],[c,s]=turn[i]
      fields[i]((x*c-z*s)/cell,(x*s+z*c)/cell,n)
      const r=1-Math.abs(n[0]),sign=n[0]<0?1:-1
      // d(r*r) = 2 r dr, turned back into world axes.
      const k=2*r*sign/cell,dx=k*(n[1]*c+n[2]*s),dz=k*(-n[1]*s+n[2]*c)
      const hold=amp/(1+damping*(gx*gx+gz*gz))
      h+=hold*(r*r-.42);gx+=hold*dx;gz+=hold*dz
    }
    out[0]=h;out[1]=gx;out[2]=gz
    return out
  }
}
