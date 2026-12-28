import {share} from './lightning.js'

// The channel of a flash that reaches the ground. Where it strikes and how
// it is shaped follow from the flash's own name and the height of the
// land, so every player sees the same one, and a game can let the strike do
// something. Places are metres, heights count from wherever "height" does.
const TRUNK=7,LIMBS=7,LIMB=5,TWIGS=6,TWIG=4
// Pieces of eight numbers: both ends, and how strong the light is at each.
// The first come from the trunk, from the cloud down.
export const PIECES={trunk:2**TRUNK,all:2**TRUNK+LIMBS*2**LIMB+TWIGS*2**TWIG}

// Heights over the datum from a grid of a game's land, level around it.
export function landHeight(land,datum=0){
  if(!land)return ()=>0
  const {heights,nx,nz,origin,cell}=land
  return (x,z)=>{
    const u=(x-origin[0])/cell-.5,v=(z-origin[1])/cell-.5
    if(!(u>=0&&v>=0&&u<=nx-1&&v<=nz-1))return 0
    const i=Math.min(nx-2,Math.floor(u)),j=Math.min(nz-2,Math.floor(v)),a=u-i,b=v-j,k=j*nx+i
    return (heights[k]*(1-a)+heights[k+1]*a)*(1-b)+(heights[k+nx]*(1-a)+heights[k+nx+1]*a)*b-datum
  }
}

// From where heights count when nobody says so. A game whose valley lies
// 1,200 m up in its own numbers means the ground there, and one whose land
// is near zero means zero.
export function landLevel(land){
  if(!land)return 0
  const {heights}=land,some=[]
  for(let i=0,step=Math.floor(heights.length/4096)|1;i<heights.length;i+=step)some.push(heights[i])
  const low=some.sort((a,b)=>a-b)[Math.floor(some.length/20)]
  return Math.abs(low)<300?0:Math.round(low/10)*10
}

// It comes down anywhere under the storm. Near the ground whatever stands
// highest draws it, so ridges and tops are hit more often than hollows.
export function footOf(f,height){
  const around=(x,z,far,k)=>{
    const turn=share(f.h,50+k)*2*Math.PI,r=Math.sqrt(share(f.h,70+k))*far
    return [x+Math.cos(turn)*r,z+Math.sin(turn)*r,r]
  }
  const [x0,z0]=around(f.x,f.z,1500,0)
  let best=[x0,height(x0,z0),z0],most=best[1]
  for(let k=1;k<16;k++){
    const [x,z,r]=around(x0,z0,350,k),y=height(x,z)
    if(y-r*.3>most){most=y-r*.3;best=[x,y,z]}
  }
  return best
}

// PIECES.all pieces between the flash and its foot. "roots" says for each
// branch, in order, at which piece of the trunk it hangs.
export function channel(f,foot,out=new Float32Array(PIECES.all*8),roots=[]){
  let at=0
  const apart=(p,q)=>Math.hypot(p[0]-q[0],p[1]-q[1],p[2]-q[2])
  // A line that kinks at every scale. Each bend has its own number, so a
  // coarse part never depends on the finer ones.
  function line(p,q,levels,amount,name){
    const points=[p]
    const split=(a,b,level,node)=>{
      if(!level)return points.push(b)
      const l=apart(a,b)*amount,r=k=>(share(f.h,name+node*3+k)*2-1)*l
      const m=[(a[0]+b[0])/2+r(0),(a[1]+b[1])/2+r(1)*.45,(a[2]+b[2])/2+r(2)]
      split(a,m,level-1,node*2);split(m,b,level-1,node*2+1)
    }
    split(p,q,levels,1)
    return points
  }
  const add=(points,strength)=>{
    for(let i=1;i<points.length;i++,at+=8)out.set([...points[i-1],...points[i],strength((i-1)/(points.length-1)),strength(i/(points.length-1))],at)
  }
  // A branch leaves at an angle, heads down and fades to nothing.
  function branch(p,levels,name,reach,strong){
    const room=p[1]-foot[1],r=k=>share(f.h,name+k),turn=r(0)*2*Math.PI,down=.35+.5*r(1),long=reach*(.35+.65*r(2))*room+40
    const flat=long*Math.sqrt(1-down*down),q=[p[0]+Math.cos(turn)*flat,p[1]-Math.min(long*down,room*.92),p[2]+Math.sin(turn)*flat]
    const points=line(p,q,levels,.17,name+10),own=strong*(.45+.55*r(3))
    add(points,s=>own*(1-s)**.7)
    return {points,own}
  }
  const trunk=line([f.x,f.y,f.z],foot,TRUNK,.15,1000)
  add(trunk,()=>1)
  const limbs=[]
  for(let k=0;k<LIMBS;k++){
    const i=Math.floor((.12+.74*(k+share(f.h,120+k))/LIMBS)*(trunk.length-1))
    limbs.push(branch(trunk[i],LIMB,3000+k*200,.6,.5))
    roots.push({from:PIECES.trunk+k*2**LIMB,to:PIECES.trunk+(k+1)*2**LIMB,at:i})
  }
  for(let k=0;k<TWIGS;k++){
    const {points,own}=limbs[k],s=.25+.4*share(f.h,140+k)
    branch(points[Math.floor(s*(points.length-1))],TWIG,5000+k*200,.3,own*(1-s)**.7*.8)
    const from=PIECES.trunk+LIMBS*2**LIMB+k*2**TWIG
    roots.push({from,to:from+2**TWIG,at:roots[k].at})
  }
  return out
}
