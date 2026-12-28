import {Vector3} from "../node_modules/three/build/three.webgpu.js"

const tau=2*Math.PI
const clamp=x=>Math.max(0,Math.min(1,x))

function basis(axis){
  const up=Math.abs(axis.y)<.96?new Vector3(0,1,0):new Vector3(0,0,1)
  const u=new Vector3().crossVectors(axis,up).normalize()
  return [u,new Vector3().crossVectors(axis,u)]
}

// A long, stripped branch often retains one or two broken laterals.
// Follow a few changes of direction along its length. Preserve the
// same bend and joint on both sides of the texture cut.
function shaft(out,{joint,axis,r,length,sides,random,tip,twig,loss,tile,shards}){
  const {positions,indices,uv,colours,seams,grain}=out
  const [u,v]=basis(axis)
  const phase=tau*random(0,11),baseU=random(1,19),baseV=random(0,20)
  const exposed=clamp(length/(r*12)),curve=length*(twig ? .108 : .055)*exposed
  const sway=(random(2,30)-.5)*2,lift=(random(3,30)-.57)*1.7
  function centre(t){
    const y=Math.sin(t*Math.PI)
    return joint.clone().addScaledVector(axis,length*t)
      .addScaledVector(u,curve*(sway*y+.28*Math.sin(tau*1.43*t)))
      .addScaledVector(v,curve*(lift*y+.27*Math.sin(tau*1.8*t)))
  }
  const rim=Math.min(tip,length*.36),tear=random(0,4)*.97+.25
  // Old breaks stain and check. Keep a few lighter, recently torn ends.
  const age=clamp(.68*random(0,12)+.56*loss)
  const dark=1-.55*age,cut=.78-.66*age
  const edge=Array.from({length:sides},(_,k)=>{
    const angle=k/sides*tau
    const a=Math.cos(angle),b=Math.sin(angle)
    const split=clamp((random(k,14)-.8)*5)
    const slope=Math.sin(angle+phase)
    const worn=random(k,5)
    return {a,b,dir:u.clone().multiplyScalar(a).addScaledVector(v,b),
      size:.89+random(k,2)*.2+Math.sin(angle*3+phase)*.064,
      ragged:rim*tear*(.74*slope+.73*(random(k,13)-.4)+2.12*split),
      stripe:(.64+random(k,23)*.58)*(worn<.125?.14:1),
      peel:.2*slope+.42*worn+.28*random(k,17)}
  })
  const splitA=Math.cos(phase),splitB=Math.sin(phase),bias=random(7,12)*.46-.23
  let last
  // Offsets around the rim run along the grain. The dark cleft in
  // the middle ends behind the longest splinters. Give the end its
  // own texture coordinates so no wrap runs through the heart.
  function ring(t,width,light,ragged,peel,cap=false){
    const c=centre(clamp(t)).addScaledVector(axis,length*(t-clamp(t)))
    const start=positions.length/3
    seams.push([start,sides])
    for(let k=0;k<=sides;k++){
      const e=edge[k%sides],i=start+k
      const w=e.size*width
      const crack=(splitA*e.a+splitB*e.b)*w/tip+bias
      const cutLine=clamp(.5+crack*5)
      const core=cap?1-width/tip:0
      const z=e.ragged*ragged+rim*core*(cutLine-.5)*1.14
      const p=c.clone().addScaledVector(e.dir,w).addScaledVector(axis,z)
      if(core)p.addScaledVector(u,tip*.14*core)
      positions.push(p.x,p.y,p.z)
      if(cap)uv.push(baseU+e.a*w/tile,baseV+e.b*w/tile)
      else uv.push(baseU+k/sides*tau*r/tile,baseV+(length*t+z)/tile)
      const f=cap?1:clamp((peel+e.peel-.82)*3.6)
      const check=1-.86*clamp(1-Math.abs(crack)*9)
      const shade=light*(cap?cut*(.79+e.stripe*.21)*check:dark*e.stripe)
      colours.push(shade,shade*(.87+.11*f),shade*(.78+.17*f))
      grain.push(f,cap?w:-1)
      if(k&&last!==undefined)indices.push(last+k-1,last+k,i,last+k-1,i,i-1)
    }
    last=start
  }
  if(!twig){
    ring(-2.1*r/length,r*1.07,.22,0,-1)
    ring(-.2*r/length,r*1.32,.39,0,-1)
    ring(Math.min(.17,.39*r/length),r*1.16,.52,0,-1)
    ring(Math.min(.29,1.1*r/length),r*.98,.49,0,-.12)
  }else ring(-1.1*r/length,r*1.24,.58,0,1)
  const count=twig?4:Math.min(9,1+Math.ceil(length/.071))
  const start=twig?0:Math.min(.29,1.1*r/length)
  const peeled=twig ? .87 : random(6,41)*.49+loss*.35
  const radius=t=>r+(tip-r)*t
  for(let i=1;i<=count;i++){
    const t=start+(.83-start)*i/count
    ring(t,radius(t)*(1+random(i,8)*.125),.72+.15*random(i,6),t**4,peeled*t)
  }
  ring(.95,tip*1.035,.53,.91,peeled+.14)
  ring(1,tip,.65,1,peeled+.14)
  // Split the normals at the torn edge, preserving the identical
  // vertex positions where the cut surface meets the outer bark.
  last=undefined
  ring(1,tip,.53,1,0,true)
  if(!twig){
    ring(1+.08*rim/length,tip*.81,1.32,.76,0,true)
    ring(1-.1*rim/length,tip*.53,1.04,.38,0,true)
    ring(1-.22*rim/length,tip*.255,.82,.13,0,true)
  }
  const i=positions.length/3,c=centre(1).addScaledVector(axis,-.32*rim).addScaledVector(u,tip*.14)
  positions.push(c.x,c.y,c.z)
  colours.push(.45*cut,.34*cut,.25*cut)
  grain.push(1,0)
  uv.push(baseU,baseV)
  for(let k=0;k<sides;k++)indices.push(last+k,last+k+1,i)
  // Leave a few thin fibres proud of a close break. Bury the base
  // of each split deep enough to stay attached along the bent shaft.
  if(shards){
    const count=2+Math.floor(5*random(5,61))
    for(let j=0;j<count;j++){
      const k=Math.floor((j+random(j,62))*sides/count)
      const {dir,ragged}=edge[k]
      const radius=tip*(.28+.57*random(j,63))
      const root=centre(1-1.53*rim/length).addScaledVector(dir,radius*.86)
      const to=centre(1).addScaledVector(dir,radius*(.89+.34*random(j,64)))
        .addScaledVector(axis,ragged+.31*rim+.86*rim*random(j,65))
      const across=new Vector3().crossVectors(dir,axis)
      const w=tip*(.037+.096*random(j,66))
      const l=positions.length/3
      const bright=cut*(.97+.8*random(j,67))
      for(const [a,b,h] of [[1,0,0],[-1,0,0],[0,-.78,0],[.38,0,1],[-.48,0,.94],[0,-.28,.83]]){
        const p=root.clone().lerp(to,h).addScaledVector(across,a*w).addScaledVector(dir,b*w)
        positions.push(p.x,p.y,p.z)
        uv.push(baseU+(k*r+a*w)/tile,baseV+h*rim*3/tile)
        const light=bright*(.38+.62*h)*(1+.3*b)
        colours.push(light,light*.91,light*.76)
        grain.push(1,-1)
      }
      for(let k=0;k<3;k++){
        const a=l+k,b=l+(k+1)%3
        indices.push(a,b,a+3,b,b+3,a+3)
      }
      indices.push(l+3,l+4,l+5)
    }
  }
  return {centre,radius,u,v}
}

export function fracture(out,{joint,axis,exposed,r,random,sides,weathering},{tile=.31,reach=1,forks=.64,fine=3.7}){
  if(![tile,reach,forks,fine].every(Number.isFinite)||fine<0||tile<=0||reach<=0||reach>4||forks<0||forks>1)
    throw RangeError('Invalid fracture profile')
  const loss=weathering*random(3,15)**1.5
  const length=Math.max(r*(.36+.58*random(1,7)),exposed*reach*(1-loss))
  const tip=r*(.89-.15*random(8,3)-.38*clamp(length/(24*r)))
  const low=joint.y<fine
  const branch=shaft(out,{joint,axis,r,length,sides:low?sides:Math.max(6,Math.round(sides*.38)),
    random,tip,loss,tile,shards:low})
  out.knots.push({centre:joint.toArray(),radius:r})
  if(random(6,21)>=forks||length<7*r)return
  const n=Math.min(6,1+Math.floor(length/.142))
  const turn=random(3,20)*tau
  for(let j=0;j<n;j++){
    const angle=turn+j*2.4+random(j,10)*.71
    const t=.22+.57*(j+random(j,36))/n
    const dir=axis.clone().multiplyScalar(.24+.62*random(j,11))
      .addScaledVector(branch.u,Math.cos(angle)).addScaledVector(branch.v,Math.sin(angle)).normalize()
    const width=branch.radius(t)*(.16+.18*random(j,4))
    const span=Math.max(5*width,Math.min(.41,length*(.11+.52*random(j,27))))
    const at=branch.centre(t)
    shaft(out,{joint:at,axis:dir,r:width,length:span,sides:low?6:4,twig:true,
      random:(x,z)=>random(x,z+100+j*78),tip:width*(.18+.46*random(j,9)),loss,tile})
  }
}
