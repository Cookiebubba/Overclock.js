import {hash,noise} from './noise.js'

const tau=Math.PI*2
export const debrisSize=3
const valid=(v,a,b)=>Number.isFinite(v)&&v>=a&&v<=b

export function debrisSettings({needles=340,twigs=2,fall,reach=6}={}){
  if(!valid(reach,2,16)||!valid(needles,0,1200)||!valid(twigs,0,16)||!fall||typeof fall!=='object')
    throw RangeError('Invalid forest debris')
  for(const [key,{length,width,pair}] of Object.entries(fall)){
    if(!Array.isArray(length)||length.length!==2||!valid(length[0],.006,.16)||!valid(length[1],length[0],.16)||
        !valid(width,.0003,.005)||!valid(pair,0,1))throw RangeError('Invalid needle profile for '+key)
  }
  return {needles,twigs,fall,reach}
}

// The texture carries old litter. Draw individual needles and twig
// forks where the canopy is still dropping them. One page owns each
// piece by its foot. Pieces are free to extend onto the next page.
function bed(soil){
  const position=[],normal=[],color=[],index=[],burial=[]
  let needles=0,pairs=0,twigs=0,forks=0
  function vertex(x,y,z,nx,ny,nz,r,g,b){
    const scale=1/Math.sqrt(nx*nx+ny*ny+nz*nz)
    position.push(x,y,z)
    normal.push(nx*scale,ny*scale,nz*scale)
    color.push(r,g,b)
    burial.push(Math.max(.003,y-soil(x,z)+.004))
  }

  function bundle(x,z,profile,draw){
    const yaw=tau*draw(2),pair=draw(3)<profile.pair
    const length=profile.length[0]+draw(4)*(profile.length[1]-profile.length[0])
    const spread=.076+.48*draw(5),width=profile.width*(.38+.26*draw(6))
    const y=soil(x,z)+width*(.37+draw(7))
    const light=.019+.182*draw(8)**1.87,green=.319+.349*draw(9)
    if(pair)pairs++
    for(let i=0;i<=(pair?1:0);i++){
      needles++
      const a=yaw+i*spread,dx=Math.sin(a),dz=Math.cos(a),k=20+i*8
      const curl=(draw(k)-.5)*.39,tip=.93+.12*draw(k+1)
      const rise=length*(.016+.107*draw(k+2))
      const twist=draw(k+3)-.5
      const end=soil(x+tip*length*dx,z+tip*length*dz)+width*(draw(k+4)*3-.51)
      const slope=(end-y)/(length*tip)
      for(let j=0;j<=3;j++){
        const t=j/3,s=t*tip*length,hump=4*t*(1-t)
        const bend=curl*hump*length*.51
        const cx=x+dx*s+dz*bend,cz=z+dz*s-dx*bend
        const cy=y+t*(end-y)+rise*hump
        const w=width*(j===0?.76:j===3?.061:1)
        const b=light*(j===0?.48:j===3?.57:j===1?1.2:1)
        const pitch=-(slope+rise*4*(1-2*t)/length)
        const row=position.length/3
        for(let sign=-1;sign<=1;sign+=2){
          const tilt=twist*(t*2-.57),d=sign*w,across=.63*sign-tilt
          const c=b*(1+.14*sign)
          vertex(cx+dz*d,cy+tilt*d,cz-dx*d,across*dz+dx*pitch,1,-across*dx+dz*pitch,c,c*green,c*.155)
        }
        if(j)index.push(row-2,row,row-1,row-1,row,row+1)
      }
    }
  }

  function stick(x,z,draw){
    twigs++
    const colour=.025+.136*draw(3)**2,warm=.46+.26*draw(4)
    function grow(x,z,y,yaw,length,base,k){
      const n=k?4:6,steps=k?4:9,spine=[]
      const phase=tau*draw(k+6)
      const bend=.61*(draw(k+7)-.5),lift=base*(.7+2.3*draw(k+8))
      for(let i=0;i<=steps;i++){
        const t=i/steps,angle=yaw+bend*t+.125*Math.sin(t*8+phase)+.21*(draw(k+11+i)-.5)
        const dx=Math.sin(angle),dz=Math.cos(angle)
        if(i){x+=dx*length/steps;z+=dz*length/steps}
        const radius=base*(1-t*.64)*(.87+.27*draw(k+21+i))
        const cy=soil(x,z)+.65*radius+lift*Math.sin(Math.PI*t)*(.2+.8*Math.cos(phase+8*t))
        const h=k?cy+(y-cy)*(1-t)**4:cy
        spine.push([x,z,h,angle,radius])
        const r=position.length/3
        const shade=colour*(.62+.51*draw(k+31+i))
        for(let j=0;j<n;j++){
          const theta=tau*j/n+.25*phase
          const s=Math.sin(theta),c=Math.cos(theta)
          const d=radius*(.88+.24*draw(k+41+j+6*i))
          const tone=shade*(.81+.36*s)*(.7+.72*draw(k+101+j))*(i===steps?2:1)
          vertex(x+c*d*dz,h+s*d,z-c*d*dx,c*dz,s,-c*dx,tone,tone*warm,tone*.32)
          if(i){
            const a=r+j,b=r+(j+1)%n
            index.push(a-n,b-n,a,a,b-n,b)
          }
        }
        if(!i||i===steps)for(let j=1;j<n-1;j++){
          if(i)index.push(r,r+j,r+j+1)
          else index.push(r,r+j+1,r+j)
        }
      }
      if(!k){
        const count=Math.floor(draw(5)*3.87)
        forks+=count
        for(let i=0;i<count;i++){
          const q=125+i*6
          const [u,v,h,a,r]=spine[2+Math.floor((i+draw(q))*6/count)]
          const angle=a+(draw(q+1)>.5?-1:1)*(.48+.95*draw(q+2))
          grow(u,v,h,angle,length*(.107+.41*draw(q+3)),r*.59,150*(i+1))
        }
      }
    }
    const length=.087+.59*draw(10)**2
    grow(x,z,0,tau*draw(2),length,(.0021+length*.017)*(.66+.58*draw(9)),0)
  }
  function finish(){
    if(!needles&&!twigs)return []
    const Index=position.length/3>65535?Uint32Array:Uint16Array
    return [{asset:'litter',needles,pairs,twigs,forks,
      position:new Float32Array(position),normal:new Float32Array(normal),index:new Index(index),
      color:new Float32Array(color),burial:new Float32Array(burial)}]
  }
  return {bundle,stick,finish}
}

export function forestDebris(ground,canopy,settings,mat){
  const {needles,twigs,fall}=debrisSettings(settings)
  const size=debrisSize,seed=ground.recipe.seed+729
  const edge=-ground.manifest.origin[0]
  const keep=t=>Math.max(-edge,Math.min(edge,t))
  function page(px,pz){
    const left=px*size,top=pz*size
    const height=mat?.window(left-1,top-1,size+2).heightAt??ground.heightWindow(left-1,top-1,size+2)
    const patch=bed((x,z)=>height(keep(x),keep(z)))
    for(let j=top;j<top+size;j++)for(let i=left;i<left+size;i++){
      if(i< -edge||i>=edge||j< -edge||j>=edge)continue
      // Scatter in drifts within each square metre. Use separate
      // streams so changing the twig count never moves a needle.
      const cell=hash(i,j,seed)
      function scatter(total,wood){
        for(let m=0;m<total;m++){
          const draw=k=>hash(wood?-m-1:m,k,cell)/4294967296
          const x=i+draw(0),z=j+draw(1)
          const {space,litter,role}=canopy(x,z)
          if(!role||space<0||!Object.hasOwn(fall,role))continue
          const drift=.98+1.23*noise(x*2.1,z*2.1,seed)+1.04*noise(x*5.7,z*5.7,seed+1)
          if(draw(777)>=litter*Math.max(0,drift)*Math.min(total-m,1))continue
          if(wood)patch.stick(x,z,draw)
          else patch.bundle(x,z,fall[role],draw)
        }
      }
      scatter(needles,false)
      scatter(twigs,true)
    }
    return patch.finish()
  }
  return {size,page}
}
