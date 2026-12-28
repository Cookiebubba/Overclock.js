const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]

// Volume of a closed triangle mesh under the plane n.x=d (n of length 1).
// Each triangle is clipped to the plane and joined to a point on it, so the
// cut face needs no triangles of its own.
export function volumeBelow(positions,index,n,d){
  const count=index?index.length:positions.length/3
  const at=i=>{const k=(index?index[i]:i)*3;return [positions[k],positions[k+1],positions[k+2]]}
  // d=Infinity: the whole mesh.
  const o=d===Infinity?[0,0,0]:[n[0]*d,n[1]*d,n[2]*d]
  let six=0
  const tetra=(a,b,c)=>{
    const ax=a[0]-o[0],ay=a[1]-o[1],az=a[2]-o[2],bx=b[0]-o[0],by=b[1]-o[1],bz=b[2]-o[2],cx=c[0]-o[0],cy=c[1]-o[1],cz=c[2]-o[2]
    six+=ax*(by*cz-bz*cy)+ay*(bz*cx-bx*cz)+az*(bx*cy-by*cx)
  }
  const cut=(a,b,ha,hb)=>{const t=ha/(ha-hb);return [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t]}
  for(let i=0;i<count;i+=3){
    let a=at(i),b=at(i+1),c=at(i+2),ha=dot(a,n)-d,hb=dot(b,n)-d,hc=dot(c,n)-d
    const under=(ha<0)+(hb<0)+(hc<0)
    if(!under)continue
    if(under===3){tetra(a,b,c);continue}
    // Turn the triangle so that `a` is the corner alone on its side.
    for(let turn=0;turn<2&&(ha<0)===(under===1?false:true);turn++){[a,b,c]=[b,c,a];[ha,hb,hc]=[hb,hc,ha]}
    const ab=cut(a,b,ha,hb),ac=cut(a,c,ha,hc)
    if(under===1)tetra(a,ab,ac)
    else{tetra(ab,b,c);tetra(ab,c,ac)}
  }
  return six/6
}

// Unit directions on a grid over the sphere (octahedral map), and back.
const octahedral=(u,v)=>{
  const x=u*2-1,y=v*2-1,z=1-Math.abs(x)-Math.abs(y),t=Math.max(-z,0)
  const p=[x+(x>=0?-t:t),y+(y>=0?-t:t),z],l=Math.hypot(p[0],p[1],p[2])
  return [p[0]/l,p[1]/l,p[2]/l]
}
const toOctahedral=n=>{
  const l=Math.abs(n[0])+Math.abs(n[1])+Math.abs(n[2])
  let x=n[0]/l,y=n[1]/l
  if(n[2]<0){const ox=x;x=(1-Math.abs(y))*(ox>=0?1:-1);y=(1-Math.abs(ox))*(y>=0?1:-1)}
  return [x*.5+.5,y*.5+.5]
}

// Where the surface sits for any direction of "up" and any fill, for one
// closed mesh in its own space. Built once per container shape.
//   directions: grid size per side; fractions: fill steps; samples: heights
//   measured per direction.
// level(up,fill) -> d of the plane up.x=d with `fill` (0..1) of the volume
// under it. up: unit vector in the mesh's space.
export function liquidProfile(positions,index,{directions=16,fractions=16,samples=32}={}){
  const total=volumeBelow(positions,index,[0,1,0],Infinity)
  if(!(Math.abs(total)>0))throw Error('liquidProfile needs a closed mesh with volume')
  const side=directions+1,row=fractions+1,table=new Float32Array(side*side*row)
  const heights=new Float64Array(samples+1)
  for(let v=0;v<side;v++)for(let u=0;u<side;u++){
    const n=octahedral(u/directions,v/directions)
    let lo=Infinity,hi=-Infinity
    for(let i=0;i<positions.length;i+=3){const h=positions[i]*n[0]+positions[i+1]*n[1]+positions[i+2]*n[2];if(h<lo)lo=h;if(h>hi)hi=h}
    for(let s=0;s<=samples;s++)heights[s]=s===0?0:s===samples?1:volumeBelow(positions,index,n,lo+(hi-lo)*s/samples)/total
    const base=(v*side+u)*row
    for(let f=0,s=0;f<=fractions;f++){
      const want=f/fractions
      while(s<samples-1&&heights[s+1]<want)s++
      const span=heights[s+1]-heights[s],t=span>0?Math.min(Math.max((want-heights[s])/span,0),1):0
      table[base+f]=lo+(hi-lo)*(s+t)/samples
    }
  }
  const read=(u,v,fill)=>{
    const f=Math.min(Math.max(fill,0),1)*fractions,f0=Math.min(Math.floor(f),fractions-1),base=(v*side+u)*row
    return table[base+f0]+(table[base+f0+1]-table[base+f0])*(f-f0)
  }
  return {
    volume:Math.abs(total),table,directions,fractions,
    level(up,fill){
      const [x,y]=toOctahedral(up),gx=x*directions,gy=y*directions
      const u=Math.min(Math.floor(gx),directions-1),v=Math.min(Math.floor(gy),directions-1),tx=gx-u,ty=gy-v
      const a=read(u,v,fill),b=read(u+1,v,fill),c=read(u,v+1,fill),d=read(u+1,v+1,fill)
      return (a+(b-a)*tx)*(1-ty)+(c+(d-c)*tx)*ty
    },
  }
}

// The surface's swing. A container that speeds up leaves its liquid behind:
// the surface leans until its normal is along up*gravity+acceleration, and
// overshoots on a spring. Stepped at a fixed rate, so the same calls give
// the same floats on every machine.
//   frequency: slosh rate in Hz (a wide vessel is slower than a narrow one).
//   damping: share of critical damping. maxTilt: tangent of the steepest lean.
//   calm: seconds for agitation (foam, ripples) to fall by e.
// The whole state is getState(): a plain object, to send or to store.
export function liquidMotion({frequency=2.2,damping=.16,maxTilt=.75,gravity=9.81,up=[0,1,0],step=1/120,calm=1.4,stir=.35}={}){
  const w=Math.PI*2*frequency
  let tilt=[0,0,0],rate=[0,0,0],agitation=0,carry=0,position=null,velocity=[0,0,0]
  const flat=v=>{const along=dot(v,up);return [v[0]-up[0]*along,v[1]-up[1]*along,v[2]-up[2]*along]}
  const limit=()=>{const l=Math.hypot(tilt[0],tilt[1],tilt[2]);if(l>maxTilt)for(let i=0;i<3;i++){tilt[i]*=maxTilt/l;rate[i]=0}}
  const run=(dt,target)=>{
    carry+=dt
    while(carry>=step){
      carry-=step
      for(let i=0;i<3;i++){
        rate[i]+=(w*w*(target[i]-tilt[i])-2*damping*w*rate[i])*step
        tilt[i]+=rate[i]*step
      }
      limit()
      const energy=Math.hypot(rate[0],rate[1],rate[2])*stir
      agitation=Math.max(agitation*Math.exp(-step/calm),Math.min(energy,1))
    }
  }
  const motion={
    // Moves the container to `at` (its position in the world) over dt
    // seconds. The first call only places it.
    advance(dt,at){
      if(!(dt>0))return motion
      let target=[0,0,0]
      if(at&&position){
        const next=[(at[0]-position[0])/dt,(at[1]-position[1])/dt,(at[2]-position[2])/dt]
        target=flat([(next[0]-velocity[0])/dt/gravity,(next[1]-velocity[1])/dt/gravity,(next[2]-velocity[2])/dt/gravity])
        const l=Math.hypot(target[0],target[1],target[2])
        if(l>maxTilt)target=target.map(x=>x*maxTilt/l)
        velocity=next
      }
      if(at)position=[at[0],at[1],at[2]]
      run(dt,target)
      return motion
    },
    // A knock: a change of speed in m/s (a hit, a shake, a cork pulled).
    impulse(v){
      const k=flat(v)
      for(let i=0;i<3;i++)rate[i]+=k[i]*w/gravity
      return motion
    },
    // Unit normal of the surface in the world.
    normal(){
      const n=[up[0]+tilt[0],up[1]+tilt[1],up[2]+tilt[2]],l=Math.hypot(n[0],n[1],n[2])
      return [n[0]/l,n[1]/l,n[2]/l]
    },
    agitation:()=>agitation,
    getState:()=>({tilt:[...tilt],rate:[...rate],agitation,carry,position:position&&[...position],velocity:[...velocity]}),
    setState(s){
      tilt=[...s.tilt];rate=[...s.rate];agitation=s.agitation;carry=s.carry
      position=s.position&&[...s.position];velocity=[...s.velocity]
      return motion
    },
  }
  return motion
}

// The surface plane of a container in the world: [nx,ny,nz,d] with n.x=d.
//   normal: unit, in the world (liquidMotion().normal(), or just up).
//   matrix: the container's world matrix, 16 numbers, column-major; rigid
//   with one scale on all axes.
export function liquidPlane(profile,fill,normal,matrix,out=[0,0,0,0]){
  const m=matrix,s=Math.hypot(m[0],m[1],m[2])
  const local=[(m[0]*normal[0]+m[1]*normal[1]+m[2]*normal[2])/s,(m[4]*normal[0]+m[5]*normal[1]+m[6]*normal[2])/s,(m[8]*normal[0]+m[9]*normal[1]+m[10]*normal[2])/s]
  out[0]=normal[0];out[1]=normal[1];out[2]=normal[2]
  out[3]=profile.level(local,fill)*s+normal[0]*m[12]+normal[1]*m[13]+normal[2]*m[14]
  return out
}
