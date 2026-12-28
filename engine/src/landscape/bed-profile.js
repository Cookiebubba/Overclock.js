// Uniform cubic B-splines share their value and both derivatives at
// each knot. Curvature controls the amount collected in a hollow.
function slope(t,a,b,c,d){
  return .5*(1-t)*(1-t)*(b-a)+(.5+t-t*t)*(c-b)+.5*t*t*(d-c)
}

function bend(t,a,b,c,d){
  return (1-t)*(a-2*b+c)+t*(b-2*c+d)
}

// Cache fixed grid samples by the full integer pair. A collision can
// evict work but cannot change the value at a site. Passing over an
// area in rows needs a few whole rows at once: tiles of four metre
// cells are 330 samples of the loose stone wide. The step from row to
// row spreads the rows of a block of any shape over the ring, so that
// it holds 34 rows of 338 samples as well as 89 rows of 131.
const count=16384,stride=3739
export function gridSamples(load){
  let xs,zs,heights
  return function site(i,j){
    const k=i+Math.imul(j,stride)&count-1
    if(!heights){
      heights=new Float64Array(count).fill(NaN)
      xs=new Int32Array(count)
      zs=new Int32Array(count)
    }
    if(xs[k]!==i||zs[k]!==j||Number.isNaN(heights[k])){
      heights[k]=load(i,j)
      xs[k]=i
      zs[k]=j
    }
    return heights[k]
  }
}

// A fixed sampling of the bed under the vegetation and snow. No
// neighbouring pages are needed. Cache a ring of samples per worker.
// The returned height, gradient and curvature last until the next call.
export function bedProfile(span,height){
  const out={rock:0,dx:0,dz:0,curve:0}
  const site=gridSamples((i,j)=>height(i*span,j*span,span*.41))
  // Nearby points need exactly the same 4 by 4 neighbourhood.
  // Avoid checking sixteen ring tags until a knot is crossed.
  const samples=new Float64Array(16)
  let column=NaN,row=NaN

  return (x,z)=>{
    const i=Math.floor(x/span),j=Math.floor(z/span)
    const u=x/span-i,v=z/span-j
    const a=(1-u)*(1-u)*(1-u)/6,b=(4+u*u*(3*u-6))/6,d=u*u*u/6,c=1-a-b-d
    const e=(1-v)*(1-v)*(1-v)/6,f=(4+v*v*(3*v-6))/6,h=v*v*v/6,g=1-e-f-h
    if(i!==column||j!==row){
      for(let r=0;r<4;r++)for(let c=0;c<4;c++)samples[4*r+c]=site(i+c-1,j+r-1)
      column=i
      row=j
    }
    const a0=samples[0],b0=samples[1],c0=samples[2],d0=samples[3]
    const a1=samples[4],b1=samples[5],c1=samples[6],d1=samples[7]
    const a2=samples[8],b2=samples[9],c2=samples[10],d2=samples[11]
    const a3=samples[12],b3=samples[13],c3=samples[14],d3=samples[15]
    const z0=a*a0+b*b0+c*c0+d*d0,z1=a*a1+b*b1+c*c1+d*d1
    const z2=a*a2+b*b2+c*c2+d*d2,z3=a*a3+b*b3+c*c3+d*d3
    const x0=e*a0+f*a1+g*a2+h*a3,x1=e*b0+f*b1+g*b2+h*b3
    const x2=e*c0+f*c1+g*c2+h*c3,x3=e*d0+f*d1+g*d2+h*d3
    const rock=e*z0+f*z1+g*z2+h*z3
    const dx=slope(u,x0,x1,x2,x3)/span,dz=slope(v,z0,z1,z2,z3)/span
    const curve=bend(u,x0,x1,x2,x3)+bend(v,z0,z1,z2,z3)
    out.rock=rock;out.dx=dx;out.dz=dz;out.curve=curve
    return out
  }
}
