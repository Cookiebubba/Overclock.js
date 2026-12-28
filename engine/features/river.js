// A river along a surveyed course, cooked to rest by the engine's liquid
// simulation (src/liquid-cook.js) on the real ground. No GPU and no Three
// in here, so it also runs in Node.
//
// The time to cook a box of ground goes with its cells and with how long the
// water takes to cross it, so a 2 km course in one box takes many minutes.
// At rest every stretch of a river carries the same flow, so the course is
// cut into stretches, each cooked in its own small box from a spring of that
// flow: the spring stands `lead` metres above the stretch and the water runs
// off the box some way below it. What lies outside the stretch (the
// run-in and the run-out) is then dried, but for `lap` metres either side,
// so neighbours overlap and the surface has no gap.

// points: [[x,z,...], ...] running downstream, about evenly spaced.
// The cuts are put where the bed falls most within `seek` of evenly spaced
// ones: over a fall the water does not feel what lies below it. The open end
// of a box draws the water down some way up, further the flatter the bed, so
// the run-out goes on until the bed lies `fall` metres lower (more than the
// water is deep), from `tail` to `reach` metres.
export function riverStretches(points,ground,{length=90,lead=24,tail=16,fall=2.5,reach=110,half=14,cell=.5,seek=30}={}){
  const at=[0]
  for(let k=1;k<points.length;k++)at.push(at[k-1]+Math.hypot(points[k][0]-points[k-1][0],points[k][1]-points[k-1][1]))
  const total=at.at(-1),count=Math.max(1,Math.round((total-lead-tail)/length)),each=(total-lead-tail)/count,out=[]
  const bed=d=>{const k=Math.max(0,Math.min(points.length-1,at.findIndex(a=>a>=d)));return ground(points[k][0],points[k][1])}
  const cuts=Array.from({length:count+1},(_,n)=>{
    const middle=lead+n*each
    if(n===0||n===count)return middle
    let best=-Infinity,cut=middle
    for(let d=middle-seek;d<=middle+seek;d+=1){const drop=bed(d-1)-bed(d+6)-Math.abs(d-middle)*.002;if(drop>best){best=drop;cut=d}}
    return cut
  })
  for(let n=0;n<count;n++){
    const from=cuts[n],to=cuts[n+1]
    let run=tail
    while(run<reach&&to+run<total&&bed(to)-bed(to+run)<fall)run+=2
    const own=points.filter((_,k)=>at[k]>=from-lead&&at[k]<=to+run)
    let x0=Infinity,x1=-Infinity,z0=Infinity,z1=-Infinity
    for(const [x,z] of own){x0=Math.min(x0,x);x1=Math.max(x1,x);z0=Math.min(z0,z);z1=Math.max(z1,z)}
    // On one grid for all, so overlapping sheets have the same corners.
    const snap=v=>Math.floor(v/cell)*cell
    const origin=[snap(x0-half),snap(z0-half)]
    const spring=points[at.findIndex(a=>a>=from-lead+6)]
    out.push({n,from,to,head:from-lead,origin,width:Math.ceil((x1+half-origin[0])/cell),height:Math.ceil((z1+half-origin[1])/cell),
      spring:[spring[0],spring[1]],course:points.map((p,k)=>[p[0],p[1],at[k]]).filter(p=>p[2]>=from-lead-20&&p[2]<=to+run+20),
      first:n===0,last:n===count-1})
  }
  return out
}

// The bed of a stretch's region from the ground, then a first guess of the
// water across `wide`: `fill` metres over the bed of the middle line, or over
// the highest bed further down where that stands higher (a pool behind its
// sill, which would otherwise take many minutes to fill).
export function layBed(region,stretch,ground,{fill=0,wide=12,raise=null}={}){
  const {width,height,cell,origin}=region
  for(let j=0,c=0;j<height;j++)for(let i=0;i<width;i++,c++)region.bed[c]=Math.round(ground(origin[0]+(i+.5)*cell,origin[1]+(j+.5)*cell)*1000)
  const bare=raise?region.bed.slice():null
  raise?.(region)
  let solid=0
  // What was raised is never below the ground it stands in.
  if(bare)for(let c=0;c<bare.length;c++){if(region.bed[c]<bare[c])region.bed[c]=bare[c];else if(region.bed[c]>bare[c]+50)solid++}
  const sill=stretch.course.map(p=>ground(p[0],p[1]))
  for(let k=sill.length-2;k>=0;k--)sill[k]=Math.max(sill[k],sill[k+1])
  if(fill>0)for(let j=0,c=0;j<height;j++)for(let i=0;i<width;i++,c++){
    const q=station(stretch.course,origin[0]+(i+.5)*cell,origin[1]+(j+.5)*cell)
    if(q.away>wide/2)continue
    const d=Math.round((Math.max(ground(q.x,q.z),sill[q.next])+fill)*1000)-region.bed[c]
    if(d>0){region.depth[c]=d;region.kind[c]=1}
  }
  // Every edge of a box is open, and in a flat pool the spring would run
  // off upstream too: a wall across its head until the cook is done.
  const walled=[]
  for(let j=0,c=0;j<height;j++)for(let i=0;i<width;i++,c++){
    const q=station(stretch.course,origin[0]+(i+.5)*cell,origin[1]+(j+.5)*cell)
    if(q.along<stretch.head+2){walled.push([c,region.bed[c]]);region.bed[c]+=20000;region.depth[c]=0;region.kind[c]=0}
  }
  region.touch()
  return {solid,open(){for(const [c,y] of walled)region.bed[c]=y}}
}

// The nearest point of a course to x, z: how far along it and away from it.
function station(course,x,z){
  let best=Infinity,out=null
  for(let k=1;k<course.length;k++){
    const [ax,az,a]=course[k-1],[bx,bz,b]=course[k],dx=bx-ax,dz=bz-az
    const t=Math.max(0,Math.min(1,((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz||1))),px=ax+dx*t,pz=az+dz*t,d=Math.hypot(x-px,z-pz)
    if(d<best){best=d;out={x:px,z:pz,along:a+(b-a)*t,away:d,next:k}}
  }
  return out
}

// Dry what a stretch's neighbours answer for. Returns the wet cells left
// and, for the report, those that lie in the overlap.
export function trimStretch(region,stretch,{lap=1.5}={}){
  const {width,height,cell,origin}=region
  let wet=0,volume=0
  for(let j=0,c=0;j<height;j++)for(let i=0;i<width;i++,c++){
    if(!region.kind[c])continue
    const s=station(stretch.course,origin[0]+(i+.5)*cell,origin[1]+(j+.5)*cell).along
    if((s<stretch.from-lap&&!stretch.first)||(s>stretch.to+lap&&!stretch.last)){region.depth[c]=0;region.kind[c]=0;region.flowX[c]=region.flowZ[c]=0;region.foam[c]=0}
    else{wet++;volume+=region.depth[c]*cell*cell/1000}
  }
  region.touch()
  return {wet,volume}
}
