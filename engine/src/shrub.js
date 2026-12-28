import {BufferGeometry,DataTexture,DoubleSide,Float32BufferAttribute,LinearMipmapLinearFilter,
  LinearFilter,MeshStandardMaterial,Vector3} from "../node_modules/three/build/three.webgpu.js"
import {leafMaterial} from './render/leaf.js'

const tau=Math.PI*2
const horizontal=a=>new Vector3(Math.cos(a),0,Math.sin(a))
const lerp=(a,b,t)=>a.map((x,i)=>x+(b[i]-x)*t)

// A small linear reflectance multiplier shared across every leaf. Bake
// the midrib and lateral veins once so they filter away in the distance.
function veins(){
  const w=128,h=256,data=new Uint8Array(w*h*4)
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const t=(y+.5)/h,s=Math.abs((x+.5)/w*2-1)
    const phase=(t-.18*s-.09*s*s)*6.5+(x<w/2?.09:0)
    const ridge=Math.exp(-Math.pow((phase-Math.round(phase))*19,2))
    const rib=Math.exp(-Math.pow(s/(.016+.026*(1-t)),2))
    const light=63*rib+36*ridge*(1-s)
    const f=202+8*Math.sin(phase*tau)+7*Math.cos(22*t+s*5)-17*s
    data.set([Math.min(255,f+light),Math.min(255,f+.60*light),f-.25*light,255],4*(y*w+x))
  }
  const map=new DataTexture(data,w,h)
  map.magFilter=LinearFilter
  map.minFilter=LinearMipmapLinearFilter
  map.generateMipmaps=true
  map.needsUpdate=true
  return map
}

function surface(){
  const positions=[],colours=[],uvs=[],indices=[]
  return {
    add(p,c,u=0,v=0){
      positions.push(p.x,p.y,p.z)
      colours.push(...c)
      uvs.push(u,v)
      return positions.length/3-1
    },
    tri(a,b,c){indices.push(a,b,c)},
    finish(){
      const g=new BufferGeometry()
      g.setAttribute('position',new Float32BufferAttribute(positions,3))
      g.setAttribute('color',new Float32BufferAttribute(colours,3))
      g.setAttribute('uv',new Float32BufferAttribute(uvs,2))
      g.setIndex(indices)
      g.computeVertexNormals()
      g.computeBoundingBox()
      return g
    }
  }
}

// Shoots climb in y. Taper a narrow green or woody tube along the
// centreline. A leaf or lateral grows from the very same line segments.
function shoot(out,points,radius,wood){
  const n=points.length-1
  for(let j=0;j<=n;j++){
    const t=j/n,r=radius*(1-.76*t)
    const tint=lerp(wood?[.11,.061,.028]:[.091,.15,.022],[.245,.31,.046],t)
    for(let k=0;k<3;k++){
      const i=out.add(points[j].clone().addScaledVector(horizontal(k*tau/3),r),tint)
      if(!j)continue
      const a=i-3,b=k===2?a-2:a+1
      out.tri(a,i,b)
      out.tri(i,b+3,b)
    }
  }
}

// Bend both margins towards the light and droop along the midrib.
// The distant hexagon keeps the base, tip, area and direction of each
// blade. Never thin a random subset or re-roll the twigs for a new view.
function blade(fine,coarse,origin,heading,incline,roll,droop,length,width,colour){
  const along=horizontal(heading).multiplyScalar(Math.cos(incline))
  along.y=Math.sin(incline)
  const across=horizontal(heading+Math.PI/2).applyAxisAngle(along,roll)
  const up=across.clone().cross(along)
  function put(out,t,s){
    const p=origin.clone().addScaledVector(along,t*length).addScaledVector(across,s*width*.5)
      .addScaledVector(up,length*(droop*t*(.42-t)+.055*Math.abs(s)))
    return out.add(p,colour,.5+.44*s,t)
  }
  const base=put(fine,0,0),tip=put(fine,1,0)
  const mid=put(fine,.48,0)
  for(const s of [-1,1]){
    let a=base
    for(const b of [put(fine,.17,.72*s),put(fine,.42,s),put(fine,.71,.77*s),put(fine,.87,.38*s),tip]){
      if(s===1)fine.tri(mid,a,b)
      else fine.tri(mid,b,a)
      a=b
    }
  }
  const start=put(coarse,0,0),end=put(coarse,1,0)
  const a=put(coarse,.25,.98),b=put(coarse,.7,.83)
  const c=put(coarse,.25,-.98),d=put(coarse,.7,-.83)
  coarse.tri(start,a,c)
  coarse.tri(c,a,b)
  coarse.tri(c,b,d)
  coarse.tri(d,b,end)
}

function grow(seed,{height,radius,stems,leafLength,leafWidth,base,tip},bark,leaf){
  const rand=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296)
  const wood=surface(),fine=surface(),coarse=surface()
  let leaves=0
  for(let i=0;i<stems;i++){
    const a=tau*(i+rand()*.75)/stems,r=Math.sqrt(.02+.98*rand())
    const reach=r*radius*.7,tall=height*(.94-.32*r*r)*(.76+.28*rand())
    const turn=rand()-.5
    const nodes=[]
    for(let j=0;j<=6;j++){
      const t=j/6
      const point=horizontal(a+t*turn).multiplyScalar(reach*(.18+1.2*t-.38*t*t))
      point.y=tall*t
      nodes.push(point)
    }
    shoot(wood,nodes,height*.006,true)
    for(let j=2;j<=6;j++){
      const origin=nodes[j]
      const heading=a+(j%2?1:-1)*(.28+rand()*1.6)
      const spread=radius*(.19+.23*rand())*(j===6?.45:1)
      const rise=height*(.12+.13*rand())
      const mid=origin.clone().addScaledVector(horizontal(heading+(rand()-.5)*.54),spread*.67)
      mid.y+=rise*.41
      const end=origin.clone().addScaledVector(horizontal(heading),spread)
      end.y+=rise
      shoot(wood,[origin,mid,end],height*.0029,false)
      const n=6+Math.floor(rand()*4)
      const phase=heading+rand()*Math.PI
      const tint=.56+.4*rand()
      for(let k=0;k<n;k++){
        const t=(k+1)/n
        const p=t<.5?origin.clone().lerp(mid,t*2):mid.clone().lerp(end,t*2-1)
        const az=phase+k*2.83+(rand()-.5)*.58
        const inclination=-.48+.9*t+rand()*.83
        const len=leafLength*(.73+.44*rand())*(1-.36*t**4)
        const v=Math.min(1,p.y/height*.55+.4*t+.15*rand())
        const shade=tint+.25*rand()
        const colour=lerp(base,tip,v*v).map(c=>c*shade)
        blade(fine,coarse,p,az,inclination,rand()-.5,.08+.43*rand(),len,
          len*leafWidth*(.86+.25*rand()),colour)
        leaves++
      }
    }
  }
  const stem={geometry:wood.finish(),material:bark}
  return {leaves,levels:[fine,coarse].map(s=>[stem,{geometry:s.finish(),material:leaf}])}
}

// Plain species settings. Metres except for the leaf width/length ratio.
// Returns plantStand variants. Geometry and materials stay with the caller.
export function shrubVariants({seed=1,variants=3,height=.5,radius=.32,stems=9,
  leafLength=.046,leafWidth=.59,base=[.067,.176,.026],tip=[.34,.56,.083],translucent=true,indirect=false}={}){
  if(!Number.isInteger(seed)||seed<0||seed>0xffffffff||
    !Number.isInteger(variants)||variants<1||variants>32||!Number.isInteger(stems)||stems<1||stems>64||
    ![height,radius,leafLength,leafWidth].every(x=>Number.isFinite(x)&&x>0)||
    [base,tip].some(c=>!Array.isArray(c)||c.length!==3||!Array.from(c).every(x=>Number.isFinite(x)&&x>=0&&x<=1))||
    typeof translucent!=='boolean'||typeof indirect!=='boolean'||indirect&&!translucent)throw RangeError('Invalid shrub settings')
  const bark=new MeshStandardMaterial({vertexColors:true,roughness:.82})
  bark.name='Shoots'
  const pigment=new MeshStandardMaterial({map:veins(),vertexColors:true,roughness:.57,side:DoubleSide})
  pigment.name='Leaf blades'
  const leaf=translucent?leafMaterial(pigment,{filter:[.69,.82,.47],indirect}):pigment
  const shape={height,radius,stems,leafLength,leafWidth,base,tip}
  return Array.from({length:variants},(_,i)=>grow((seed+Math.imul(i,0x9e3779b9))>>>0,shape,bark,leaf))
}
