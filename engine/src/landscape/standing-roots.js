import {finishIndexedSurface} from '../indexed-surface.js'
import {BufferGeometry,Float32BufferAttribute,Vector3} from "../../node_modules/three/build/three.module.js"
import {hash} from './noise.js'
import {treeStride} from './forest.js'
import {sampleCollar} from './root-collar.js'
import {nearby} from './nearby.js'

const turn=Math.PI*2
const range=(x,a,b)=>Number.isFinite(x)&&x>=a&&x<=b
const clamp=t=>Math.max(0,Math.min(1,t))
const smooth=t=>{const q=clamp(t);return q*q*(3-2*q)}

// Root radii are fractions of tree height, scaled by relative girth.
// Run is measured in trunk radii. Exposure describes how much earth
// has worn away. Each tree has its own age, heading and forks.
export function rootProfile({radius,run=4.2,exposure=.52,arms=6,size=1,wrap=1,fit=false}={}){
  if(typeof fit!=='boolean'||!range(radius,.001,.06)||!range(run,2,9)||!range(exposure,0,1)||
    !Number.isInteger(arms)||!range(arms,3,12)||!range(size,.12,6)||!Number.isInteger(wrap)||!range(wrap,1,8))
    throw RangeError('Invalid root profile')
  return {radius,run,exposure,arms,size,wrap}
}

// Work in the placed tree's frame. Round the intersection in the
// radial direction, leaving a small overlap under the bark. Follow the
// original grain through the join before bending it out along the root.
function shoulder({collar,x,y,z,yaw,girth,scale,foot,size,heading,width},surface,free){
  const sin=Math.sin(yaw),cos=Math.cos(yaw)
  const sample=[]
  const band=Math.min(foot*.52,width*1.31)
  let start
  return (i,px,py,pz,crest,distance,u,light)=>{
    const angle=Math.atan2(px-x,pz-z)
    const a=angle+turn*Math.round((heading-angle)/turn)-yaw
    const h=(py-y)/scale
    sampleCollar(collar,a,h,sample)
    const r=sample[0]*girth*scale,d=Math.hypot(px-x,pz-z)-r
    const t=clamp((d+band)/(2*band))
    const offset=.885*band*(1-t)**2*smooth((d+2*band)/band)
    const dx=px+offset*Math.sin(angle),dz=pz+offset*Math.cos(angle)
    const w=smooth((d+offset)/(foot*.61))
    if(start===undefined)start=crest
    free.push(smooth((d+offset)/(.12*foot)))
    const along=(start-y-distance+.245*foot)/(size*scale)
    const across=sample[1]+(u-sample[1])*w
    const nx=sample[2],ny=sample[3],nz=sample[4]
    if(w<1)surface.push(i,(nx*cos+nz*sin)/girth,ny,(nz*cos-nx*sin)/girth,1-w)
    light*=.85
    return [dx,dz,across,h/size+(along-h/size)*w,
      sample[5]*(1-w)+light*.96*w,sample[6]*(1-w)+light*w,sample[7]*(1-w)+light*.91*w]
  }
}

// Fit bark to the root's surface. Each edge gives a desired change in
// UV, in metres of scan. Project crosswise edges onto and across the
// grain so a steep side does not take its colour from the ridge.
function grain(p,uv,start,n,steps,size,free){
  const w=n+1,count=w*(steps+1),pitch=1/size
  const links=new Float64Array(count*5)
  function edge(i,j,slot,u,v,len){
    const a=i*5,b=j*5
    const weight=1/Math.max(.00001,len)
    links[a+slot]=weight
    links[a+2]-=weight*u*pitch;links[b+2]+=weight*u*pitch
    links[a+3]-=weight*v*pitch;links[b+3]+=weight*v*pitch
    links[a+4]+=weight;links[b+4]+=weight
  }
  const along=new Vector3(),across=new Vector3(),temp=new Vector3()
  for(let i=0;i<count;i++){
    const k=(start+i)*3
    if(i+w<count){
      along.fromArray(p,k+3*w).sub(temp.fromArray(p,k))
      const len=along.length()
      edge(i,i+w,0,0,-len,len)
    }
    if(i%w<n){
      along.fromArray(p,i+w<count?k+3*w:k).sub(temp.fromArray(p,i<w?k:k-3*w)).normalize()
      across.fromArray(p,k+3).sub(temp.fromArray(p,k))
      const len=across.length(),v=across.dot(along)
      edge(i,i+1,1,-Math.sqrt(Math.max(0,len*len-v*v)),-v,len)
    }
  }
  // Anchor the bark against the trunk. Relax from the measured edge
  // lengths to share the small errors where the section changes shape.
  for(let pass=0;pass<18;pass++)for(let i=0;i<count;i++){
    if(!free[i])continue
    const a=i*5,b=(start+i)*2
    const left=i%w?links[a-4]:0,up=i>=w?links[a-5*w]:0
    const right=links[a+1],down=links[a],sum=links[a+4]
    for(let c=0;c<2;c++){
      const j=b+c
      let q=links[a+2+c]
      if(left)q+=left*uv[j-2]
      if(right)q+=right*uv[j+2]
      if(up)q+=up*uv[j-w*2]
      if(down)q+=down*uv[j+w*2]
      uv[j]+=(q/sum-uv[j])*free[i]*1.32
    }
  }
}

// A small patch of roots sharing one bark. Follow the actual ground
// along the path. The spine is keyed to the tree, so generating an
// adjacent patch or changing the camera cannot move a branch.
function makePatch(asset,ground,soil,refine){
  const position=[],index=[],uv=[],color=[],burial=[],seams=[],surface=[]
  const strength=refine?[]:null
  let trees=0,limbs=0

  function tree(x,z,height,girth,yaw,profile,nominal=height,collar,baseY){
    const {radius,run,exposure,arms,size,wrap}=profile
    const foot=Math.min(.92,radius*height*girth)
    const treeScale=height/(collar?.height??nominal)
    const turnIn=Math.max(-.85,1-.27*wrap)
    if(foot<.058)return
    trees++
    const seed=hash(Math.round(x*4096),Math.round(z*4096),ground.recipe.seed+1171)
    const draw=(i,k)=>hash(i,k,seed+819)/4294967296
    const count=arms+Math.floor(draw(0,1)*3)-1
    const washout=clamp(exposure+.68*(draw(0,2)-.5))
    const stain=.63+.23*draw(0,3)

    function grow(key,origin,heading,length,thick,fork){
      limbs++
      const pick=i=>draw(key,i)
      const arc=pick(1)*1.42-.71,phase=pick(2)*turn
      const free=[]
      const fit=collar&&!fork?shoulder({collar,x,y:baseY,z,yaw,girth,scale:treeScale,foot,size,heading,width:thick},surface,free):null
      const rise=fork?0:foot*(fit?.81+.45*pick(3):.53+.28*pick(3))
      const n=fork?7:fit?20:13,steps=fork?8:fit?32:16
      const swerve=.17+.29*pick(4),side=pick(5)>.5?1:-1
      const start=position.length/3,centres=[]
      const shade=stain*(.79+.32*pick(6))
      const offset=fork?pick(7):fit?sampleCollar(collar,heading-yaw,foot*.5/treeScale,[])[1]:
        wrap*((heading-yaw)/turn-.25)
      const along=fork?pick(8):0
      let distance=0
      let cx=origin.x,cz=origin.z
      const width=thick*(fork?.75:1)
      for(let i=0;i<=steps;i++){
        const t=i/steps
        const sway=arc*t+swerve*Math.sin(phase+t*9)*Math.sin(Math.PI*t)
        const a=heading+(fit?(sway+.05*(pick(30+i)-.5))*smooth(t*4):sway+.13*(pick(30+i)-.5))
        const dx=Math.sin(a),dz=Math.cos(a)
        if(i){
          cx+=dx*length/steps
          cz+=dz*length/steps
        }
        // A buttress flares down the stem and out along the root. Keep
        // the buried first ring narrow and broaden over the shoulder.
        const radial=Math.hypot(cx-x,cz-z)/foot
        const join=fork?0:fit?(1-clamp((radial-.24)/1.88))**2:smooth((1.93-radial)/1.56)
        const r=width*(.088+.912*(1-t)**1.43)*(1+.12*Math.cos(16*t+phase))*
          (1+join*(.79*smooth(radial/.82)-.28))
        const base=soil(cx,cz)
        const fold=Math.sin(phase+t*9)*.31+Math.cos(t*17+arc)*.19
        const lift=(washout-.55+fold)*width*.84
        let cy=base+rise*join*.37+lift*(1-t)-Math.max(.055,width*.81)*t**7
        if(fork)cy+=(origin.y-cy)*(1-t)**7
        const flare=1+.44*join
        const crest=cy+r*flare+rise*join*.4
        const p={x:cx,y:cy,z:cz,a,r,crest}
        if(i){
          const prev=centres[i-1]
          distance+=Math.hypot(cx-prev.x,crest-prev.crest,cz-prev.z)
        }
        centres.push(p)
        const row=position.length/3
        const v=fork?along-distance/size:(foot*1.59-distance)*nominal/height/size
        for(let j=0;j<=n;j++){
          const angle=((j%n)/n-.5)*turn+Math.PI/2
          const s=Math.sin(angle),c=Math.cos(angle)
          const scale=r*(1+.068*Math.cos(angle*3+t*6+phase)+.109*Math.sin(angle*4-t*7)+(fit?.047:.137)*(pick(100+i*n+j%n)-.5))
          const y=cy+scale*s*flare+rise*join*.4*Math.max(0,s)**2
          const across=scale*c*(1-(.18+.25*join)*s)
          // Wrap across the root and measure the other axis *along*
          // it. A vertical trunk projection smears horizontal wood.
          // Put the UV split underneath. Carry the stem's angular
          // phase up the ridge, easing to a full wrap at the first bend.
          const ring=.5-j/n
          const u=fit?offset+ring*width/foot*wrap*1.2:
            offset+ring-Math.sin(ring*turn)*join*turnIn/turn+arc*t*.14
          const light=(shade+join*(.9-shade))*(.5+.5*clamp((y-base)/(.89*width)))*(.85+.15*s)
          const px=cx+dz*across,pz=cz-dx*across
          if(fit){
            const [fx,fz,fu,fv,red,green,blue]=fit(row+j,px,y,pz,crest,distance,u,light)
            position.push(fx,y,fz)
            uv.push(fu,fv)
            color.push(red,green,blue)
            burial.push(Math.max(.02,y-base+Math.hypot(fx-cx,fz-cz)*1.3+.06))
          }else{
            position.push(px,y,pz)
            uv.push(u,v)
            color.push(light*.96,light,light*.91)
            burial.push(Math.max(.02,y-base+Math.abs(across)*1.3+.06))
          }
          if(strength){
            // Thin forks and buried faces need almost no raised bark.
            const depth=smooth((y-base+.074)/.118)*smooth((r-.009)/.051)
            strength.push(treeScale*(.6+.4*girth)*depth*(fork?.64:smooth((radial-.27)/.37)))
          }
          if(j<n&&i){
            const k=row+j,b=k-n-1
            index.push(b,b+1,k,k,b+1,k+1)
          }
        }
        seams.push([row,row+n])
      }
      if(fit)grain(position,uv,start,n,steps,size*treeScale,free)
      // Both ends close inside another solid or below the surface.
      for(const end of [0,steps]){
        const row=start+end*(n+1)
        for(let j=1;j<n-1;j++){
          if(end)index.push(row,row+j,row+j+1)
          else index.push(row,row+j+1,row+j)
        }
      }
      if(!fork){
        const branches=1+Math.floor(pick(9)*2.45)
        for(let j=0;j<branches;j++){
          const k=10+j*4
          const root=centres[(4+Math.floor((j+pick(k))*9/branches))*(steps/16)]
          const angle=root.a+side*(j%2?-1:1)*(.42+pick(k+1)*.84)
          grow(key*8+j,root,angle,length*(.23+.37*pick(k+2)),root.r*(.61+.41*pick(k+3)),true)
        }
      }
    }
    for(let i=0;i<count;i++){
      const key=32+i
      const a=yaw+turn*(i+.61*draw(key,24))/count
      const r=foot*(.257+.226*draw(key,25))
      const start={x:x+Math.sin(a)*foot*.18,z:z+Math.cos(a)*foot*.18}
      grow(key,start,a,foot*run*(.61+.49*draw(key,26)),r,false)
    }
  }
  function finish(){
    if(!trees)return null
    const g=new BufferGeometry()
    g.setAttribute('position',new Float32BufferAttribute(position,3))
    g.setIndex(index)
    finishIndexedSurface(g)
    const normal=g.attributes.normal,a=new Vector3(),b=new Vector3()
    for(let k=0;k<surface.length;k+=5){
      const i=surface[k]
      a.fromBufferAttribute(normal,i).lerp(b.fromArray(surface,k+1).normalize(),surface[k+4]).normalize()
      normal.setXYZ(i,a.x,a.y,a.z)
    }
    for(const [i,j] of seams){
      a.fromBufferAttribute(normal,i).add(b.fromBufferAttribute(normal,j)).normalize()
      normal.setXYZ(i,a.x,a.y,a.z)
      normal.setXYZ(j,a.x,a.y,a.z)
    }
    return {asset,trees,limbs,...strength&&{strength:new Float32Array(strength)},position:g.attributes.position.array,index:g.index.array,normal:normal.array,
      uv:new Float32Array(uv),color:new Float32Array(color),burial:new Float32Array(burial)}
  }
  return {tree,finish}
}

export function standingRoots(ground,forest,settings,collars=[],refine=[]){
  const size=12
  const profiles=forest.models.map(({asset})=>Object.hasOwn(settings,asset)?rootProfile(settings[asset]):null)
  const separate=new Set(refine)
  const trees=nearby(forest.size,forest.page,16)
  const [lo,,hi]=ground.bounds
  const keep=x=>Math.max(lo,Math.min(hi,x))
  function page(px,pz){
    const x=px*size,z=pz*size
    const patches=new Map()
    let height
    function soil(a,b){
      height??=ground.heightWindow?.(x-6,z-6,size+12)??ground.heightAt
      return height(keep(a),keep(b))
    }
    trees.visit(x+size/2,z+size/2,size/2+.001,data=>{
      for(let i=0;i<data.length;i+=treeStride){
        const a=data[i],b=data[i+2],id=data[i+6]
        if(!profiles[id]||a<x||b<z||a>=x+size||b>=z+size)continue
        const {asset,height}=forest.models[id]
        if(settings[asset].fit&&!collars[id])throw Error('Missing root collar for '+asset)
        // Give a refinable tree its own draw. A nearby root can gain
        // detail without subdividing every tree on its page.
        const local=separate.has(asset),key=local?patches.size:asset
        if(!patches.has(key))patches.set(key,makePatch(asset,ground,soil,local))
        patches.get(key).tree(a,b,data[i+3],data[i+5],turn*data[i+4],profiles[id],height,collars[id],data[i+1])
      }
    })
    return Array.from(patches.values(),p=>p.finish()).filter(Boolean)
  }
  return {size,page}
}
