// Every ground triangle is bounded by two grid lines and a diagonal
// x + z = k * cell. The terrain along a straight line is linear between
// crossings. Test the crossings themselves, even on a sharply folded bed.
export function groundSection(ground,x0,z0,x1,z1){
  const cell=ground.manifest.finest,dx=x1-x0,dz=z1-z0
  if(![x0,z0,x1,z1,cell].every(Number.isFinite)||!(cell>0)||!(dx||dz)||
     Math.max(Math.abs(dx),Math.abs(dz))>4096*cell)
    throw RangeError('Invalid ground section')
  const times=[0,1]
  function cross(a,b){
    const min=Math.floor(Math.min(a,b)/cell),max=Math.ceil(Math.max(a,b)/cell)
    if(!Number.isSafeInteger(min)||!Number.isSafeInteger(max))throw RangeError('Invalid crossing')
    for(let i=min+1;i<max;i++)times.push((i*cell-a)/(b-a))
  }
  cross(x0,x1)
  cross(z0,z1)
  cross(x0+z0,x1+z1)
  times.sort((a,b)=>a-b)
  const samples=[]
  for(let i=0;i<times.length;i++){
    const t=times[i]
    if(t<0||t>1||i>0&&t===times[i-1])continue
    const x=t===1?x1:x0+dx*t,z=t===1?z1:z0+dz*t
    samples.push({t,height:ground.heightAt(x,z)})
  }
  return samples
}

// The lowest straight line above all supports at the balance point
// is the edge of the upper convex hull that crosses it. Samples can
// include clearance for a varying radius, or existing obstacles.
// This is a static placement rule. It never integrates a simulation.
export function restingSpan(samples,balance=.5){
  if(!(balance>0&&balance<1&&Number.isFinite(balance))||
     samples?.[0]?.t!==0||samples.at(-1)?.t!==1)
    throw RangeError('Expected a full span and an interior balance point')
  const hull=[]
  let previous=-1
  for(const p of samples){
    if(!Number.isFinite(p.t)||!Number.isFinite(p.height)||p.t<=previous)
      throw RangeError('Expected ordered supports')
    previous=p.t
    while(hull.length>=2){
      const a=hull.at(-2),b=hull.at(-1)
      if((b.height-a.height)*(p.t-b.t)>(p.height-b.height)*(b.t-a.t))break
      hull.pop()
    }
    hull.push(p)
  }
  let i=1
  while(hull[i].t<balance)i++
  const a=hull[i-1],b=hull[i]
  const rise=(b.height-a.height)/(b.t-a.t)
  const base=a.height-a.t*rise
  let gap=0
  for(const p of samples)gap=Math.max(gap,base+rise*p.t-p.height)
  return {base,tip:base+rise,gap,left:a.t,right:b.t}
}
