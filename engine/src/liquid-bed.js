// The ground under a liquid region, read from a scene's triangles.
//
// A liquid region (liquid-stack.js) is a height field: liquid lies on a
// bed and runs to the lower neighbour. This fills the bed from geometry
// (the same plain arrays the scene cook takes), so liquid lies in the
// hollows that are really there and stops at what really stands in its
// way: a house, a kerb, a boulder is a cell whose bed is high, and the
// simulation needs no other idea of "solid".
//
// Looking straight down, a cell takes the height of the surface under its
// centre. A wall or a railing thinner than a cell passes between centres,
// so every cell a triangle crosses also keeps the highest point of the
// triangle inside it; where that is more than `step` above the centre's
// height something stands in the cell, and the cell takes that height.
// Slopes gentler than `step` in a cell keep the centre's height, so a
// channel does not get narrower than it is.
//
// What is overhead is not ground. `above` is a height (or a function of
// x, z) over which geometry is ignored; `headroom` finds it without being
// told: the lowest surface that faces up in each cell (counter-clockwise
// from its front, as the renderer has it) is taken as the floor, and what is
// more than `headroom` above it is ignored (a roof, a bridge deck, a tree's
// crown), while what rises from below it through that height (a wall, a
// trunk) is solid to that height. Solids sunk deep into the ground have
// their floor where their top is, so give `above` from the ground's own
// height where one is known.
//
// No GPU, no clock, no files; integers out (mm), the same on every machine
// for the same floats in.

const EPS=1e-9

// Clip a polygon (x, y, z triples in `a`, `n` corners) to x or z on one
// side of `k`; returns the corner count written to `b`.
function clip(a,n,b,axis,k,keepBelow){
  let m=0
  for(let i=0;i<n;i++){
    const p=i*3,q=((i+1)%n)*3
    const pv=a[p+axis],qv=a[q+axis]
    const pin=keepBelow?pv<=k+EPS:pv>=k-EPS,qin=keepBelow?qv<=k+EPS:qv>=k-EPS
    if(pin){b[m*3]=a[p];b[m*3+1]=a[p+1];b[m*3+2]=a[p+2];m++}
    if(pin!==qin){
      const t=(k-pv)/(qv-pv)
      b[m*3]=a[p]+(a[q]-a[p])*t;b[m*3+1]=a[p+1]+(a[q+1]-a[p+1])*t;b[m*3+2]=a[p+2]+(a[q+2]-a[p+2])*t;m++
    }
  }
  return m
}

// liquidBed(region, options) -> {add, finish}
//   add(positions, indices, matrix?)   triangles (indices may be null:
//            every three positions), placed by a column-major 4 x 4.
//   finish() writes region.bed and returns {cells, covered (cells with
//            geometry), walls (cells raised to what stands in them), none
//            (cells left as they were), low, high (metres)}.
// Options:
//   above     height, or (x, z) => height, over which geometry is ignored.
//   headroom  metres above each cell's lowest surface to ignore geometry
//             from (0: off). With both, the lower of the two holds.
//   step      a cell is raised to the highest geometry in it when that is
//             more than this above the height under its centre (default:
//             the cell size, so slopes up to 45 degrees are plain ground).
export function liquidBed(region,{above=Infinity,headroom=0,step=region.cell}={}){
  const w=region.width,h=region.height,n=w*h,s=region.cell,ox=region.origin[0],oz=region.origin[1]
  const parts=[]
  const v=new Float64Array(9),pa=new Float64Array(30),pb=new Float64Array(30)
  // Each triangle of every part, in world space, over the cells of its box.
  const each=visit=>{
    for(const {positions,indices,matrix:m} of parts){
      // A mirroring matrix turns the winding round.
      const mirror=m?m[0]*(m[5]*m[10]-m[6]*m[9])-m[4]*(m[1]*m[10]-m[2]*m[9])+m[8]*(m[1]*m[6]-m[2]*m[5])<0:false
      const count=indices?indices.length:positions.length/3
      for(let t=0;t<count;t+=3){
        for(let k=0;k<3;k++){
          const p=(indices?indices[t+k]:t+k)*3,x=positions[p],y=positions[p+1],z=positions[p+2]
          if(m){v[k*3]=m[0]*x+m[4]*y+m[8]*z+m[12];v[k*3+1]=m[1]*x+m[5]*y+m[9]*z+m[13];v[k*3+2]=m[2]*x+m[6]*y+m[10]*z+m[14]}
          else{v[k*3]=x;v[k*3+1]=y;v[k*3+2]=z}
        }
        // A triangle that only touches a cell's edge is not in it (one with no
        // width, a wall seen from above, is in the cell it starts in).
        const xa=(Math.min(v[0],v[3],v[6])-ox)/s,xb=(Math.max(v[0],v[3],v[6])-ox)/s,za=(Math.min(v[2],v[5],v[8])-oz)/s,zb=(Math.max(v[2],v[5],v[8])-oz)/s
        const i0=Math.max(0,Math.floor(xa)),i1=Math.min(w-1,xb>xa?Math.ceil(xb)-1:Math.floor(xb))
        const j0=Math.max(0,Math.floor(za)),j1=Math.min(h-1,zb>za?Math.ceil(zb)-1:Math.floor(zb))
        if(i1<i0||j1<j0)continue
        // The plane's height over x, z, for the centre samples.
        const ax=v[3]-v[0],az=v[5]-v[2],bx=v[6]-v[0],bz=v[8]-v[2],det=ax*bz-az*bx
        const flat=Math.abs(det)>1e-12
        for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
          const x0=ox+i*s,z0=oz+j*s
          pa.set(v)
          let m2=clip(pa,3,pb,0,x0,false);if(m2<1)continue
          m2=clip(pb,m2,pa,0,x0+s,true);if(m2<1)continue
          m2=clip(pa,m2,pb,2,z0,false);if(m2<1)continue
          m2=clip(pb,m2,pa,2,z0+s,true);if(m2<1)continue
          let lo=Infinity,hi=-Infinity
          for(let k=0;k<m2;k++){const y=pa[k*3+1];if(y<lo)lo=y;if(y>hi)hi=y}
          let centre=NaN
          if(flat){
            const cx=x0+s/2-v[0],cz=z0+s/2-v[2],u=(cx*bz-cz*bx)/det,q=(ax*cz-az*cx)/det
            if(u>=-EPS&&q>=-EPS&&u+q<=1+EPS)centre=v[1]+u*(v[4]-v[1])+q*(v[7]-v[1])
          }
          visit(j*w+i,lo,hi,centre,(det<0)!==mirror)
        }
      }
    }
  }
  return {
    add(positions,indices=null,matrix=null){parts.push({positions,indices,matrix})},
    finish(){
      const cap=new Float64Array(n)
      if(typeof above==='function')for(let j=0,c=0;j<h;j++)for(let i=0;i<w;i++,c++)cap[c]=above(ox+(i+.5)*s,oz+(j+.5)*s)
      else cap.fill(above)
      if(headroom>0){
        const low=new Float64Array(n).fill(Infinity)
        each((c,lo,hi,centre,up)=>{if(up&&centre<low[c]&&centre<cap[c])low[c]=centre})
        for(let j=0,c=0;j<h;j++)for(let i=0;i<w;i++,c++){
          let floor=low[c]
          // A cell with a wall and no floor under its centre: its neighbours' floor.
          if(floor===Infinity){
            floor=-Infinity
            for(let b=Math.max(0,j-1);b<=Math.min(h-1,j+1);b++)for(let a=Math.max(0,i-1);a<=Math.min(w-1,i+1);a++){
              const f=low[b*w+a];if(f<Infinity&&f>floor)floor=f
            }
            if(floor===-Infinity)continue
          }
          cap[c]=Math.min(cap[c],floor+headroom)
        }
      }
      const mid=new Float64Array(n).fill(-Infinity),top=new Float64Array(n).fill(-Infinity)
      each((c,lo,hi,centre)=>{
        const k=cap[c]
        if(lo>=k)return
        if(hi>k)hi=k
        if(hi>top[c])top[c]=hi
        if(centre<k&&centre>mid[c])mid[c]=centre
      })
      let covered=0,walls=0,none=0,low=Infinity,high=-Infinity
      for(let c=0;c<n;c++){
        if(top[c]===-Infinity){none++;continue}
        covered++
        let y=mid[c]
        if(y===-Infinity||top[c]-y>step){if(y!==-Infinity)walls++;y=top[c]}
        if(y<low)low=y;if(y>high)high=y
        region.bed[c]=Math.round(y*1000)
      }
      region.touch()
      return {cells:n,covered,walls,none,low,high}
    }
  }
}

// The bed of `region` from cooked-scene input: `meshes` ({positions,
// indices}) and `instances` ({mesh, matrix}), as cookMeshes and
// collectMeshes have them. `accept(instance, index)` leaves some out
// (foliage, the liquid's own old mesh).
export function bedFromMeshes(region,meshes,instances,{accept=null,...options}={}){
  const bed=liquidBed(region,options)
  const x0=region.origin[0],z0=region.origin[1],x1=x0+region.width*region.cell,z1=z0+region.height*region.cell
  const boxes=new Map()
  let used=0
  instances.forEach((inst,k)=>{
    if(accept&&!accept(inst,k))return
    const mesh=meshes[inst.mesh]
    if(!mesh)return
    // Leave out what lies wholly beside the region: its box, placed.
    let b=boxes.get(mesh)
    if(!b){
      b=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity]
      const p=mesh.positions
      for(let i=0;i<p.length;i+=3)for(let a=0;a<3;a++){if(p[i+a]<b[a])b[a]=p[i+a];if(p[i+a]>b[a+3])b[a+3]=p[i+a]}
      boxes.set(mesh,b)
    }
    const m=inst.matrix
    let ax=Infinity,bx=-Infinity,az=Infinity,bz=-Infinity
    for(let c=0;c<8;c++){
      const x=b[c&1?3:0],y=b[c&2?4:1],z=b[c&4?5:2]
      const wx=m?m[0]*x+m[4]*y+m[8]*z+m[12]:x,wz=m?m[2]*x+m[6]*y+m[10]*z+m[14]:z
      if(wx<ax)ax=wx;if(wx>bx)bx=wx;if(wz<az)az=wz;if(wz>bz)bz=wz
    }
    if(bx<x0||ax>x1||bz<z0||az>z1)return
    used++
    bed.add(mesh.positions,mesh.indices,m)
  })
  return {...bed.finish(),instances:used}
}
