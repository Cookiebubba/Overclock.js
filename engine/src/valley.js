import * as T from "../node_modules/three/build/three.webgpu.js"
import {centreLine} from './roads.js'

const {sin,cos,abs,sqrt,floor,imul}=Math
const smooth=T.MathUtils.smoothstep
const lerp=T.MathUtils.lerp
function hash(i,j,seed=0){
  let n=imul(i,1597334677)^imul(j,3812015801)^seed
  n=imul(n^n>>>16,0x7feb352d)
  n=imul(n^n>>>15,0x846ca68b)
  return ((n^n>>>16)>>>0)/4294967296
}
function noise(x,z){
  const i=floor(x),j=floor(z)
  const u=smooth(x-i,0,1),v=smooth(z-j,0,1)
  return lerp(lerp(hash(i,j),hash(i+1,j),u),lerp(hash(i,j+1),hash(i+1,j+1),u),v)-.5
}

// Keep fine variation near the walk, broad swells farther up the catchment.
// Ridge noise is warped at two scales to form spurs and hanging valleys.
export function heightAt(x,z){
  const d=sqrt(x*x+z*z)
  const bench=sin(.011*x+.019*z)*3.1+sin(.051*x-.009*z)*1.6+noise(x/24,z/24)*3
    +noise(x/6,z/6)*.42+noise(x/2,z/2)*.095
  if(d<70)return bench
  const u=x+noise(z/510,x/510)*154,v=z+noise(x/310,z/310)*76
  const hills=34+noise(x/160,z/160)*73+noise(x/66,z/66)*15+noise(x/39,z/39)*4
  let y=bench+hills*smooth(d,70,410)
  if(d<420)return y
  let h=0,k=1,f=1/1080
  for(let i=0;i<6;i++,f*=2.09,k*=.49){
    const n=1-abs(noise(84+u*f,v*f)*1.66)
    h+=k*n
  }
  const mass=1+noise(x/1490,z/1490)*.64
  y+=h*mass*(smooth(d,420,1500)*89+smooth(d,1550,3950)*341)
  return y
}

// Choose the next waypoint by balancing gradient, curvature and progress
// toward a few passes. Fit the same corner fillets as the town roads.
export function pathThrough(start,end,bearing,width=2.55){
  const knots=[]
  let slope=0,x=bearing(start)
  for(let z=start;z<=end;z+=8){
    knots.push([x,z])
    const y=heightAt(x,z)
    let best=Infinity,turn=0
    for(let j=-10;j<=10;j++){
      const dx=j*.5
      const h=heightAt(x+dx,z+8)
      const grade=(h-y)/8
      const cost=grade**2*180+(slope-dx)**2*.49+(bearing(z+8)-x-dx)**2*.63
      if(cost<best){best=cost;turn=dx}
    }
    x+=turn
    slope=turn
  }
  const path=centreLine(knots,width)
  const sample=z=>{
    let a=0,b=path.length-1
    while(b-a>1){
      const i=(a+b)>>1
      if(path[i].y<z)a=i
      else b=i
    }
    return lerp(path[a].x,path[b].x,T.MathUtils.clamp((z-path[a].y)/(path[b].y-path[a].y),0,1))
  }
  return {points:knots,width,wheels:false,sample}
}

export function trails(){
  return [
    pathThrough(-216,424,z=>8*sin(z*.045)+6*cos(z*.092+.6)-.052*z),
    pathThrough(-216,424,z=>29*sin(.026*z+1.1)+.18*z-20,1.65)
  ]
}

export function plant({side=2048,spacing=4,seed=37183},paths=trails()){
  if(!Number.isInteger(side)||side<8||side>2880||!Number.isFinite(spacing)||spacing<3||spacing>24)throw RangeError('Invalid woodland grid')
  const all=new Float32Array(side*side*4)
  let n=0
  for(let j=0;j<side;j++)for(let i=0;i<side;i++){
    const x=spacing*(i-side*.5+.06+.88*hash(i,j,seed))
    const z=spacing*(j-side*.5+.06+.88*hash(i,j,seed+7))
    if(abs(x)<120&&z>-216&&z<424&&paths.some(p=>abs(p.sample(z)-x)<.94+p.width*.61))continue
    const age=hash(i,j,seed+19)
    const stand=noise(x/42,z/42)
    if(stand+age*.38<-.117)continue
    const y=heightAt(x,z)
    if(y>1010+107*age)continue
    all[n++]=x;all[n++]=y;all[n++]=z
    all[n++]=(.72+.36*hash(i,j,seed+23))*(11+13*age+stand*6)*(1-.55*smooth(y,650,1100))
  }
  return all.subarray(0,n)
}

// Adjacent rings share endpoints. Odd boundary vertices lie on the
// matching coarse edge, so there are no cracks or vertical skirts.
export function terrainRing(level,segments=384){
  const spacing=.5*2**level
  const geom=new T.PlaneGeometry(segments*spacing,segments*spacing,segments,segments)
  geom.rotateX(-Math.PI/2)
  const positions=geom.attributes.position
  const indices=geom.index.array
  let count=0
  for(let j=0;j<=segments;j++)for(let i=0;i<=segments;i++){
    const k=i+j*(segments+1),x=positions.getX(k),z=positions.getZ(k)
    const dx=(j===0||j===segments)&&i%2?spacing:0
    const dz=(i===0||i===segments)&&j%2?spacing:0
    positions.setY(k,dx||dz?(heightAt(x-dx,z-dz)+heightAt(x+dx,z+dz))*.5:heightAt(x,z))
    if(j===segments||i===segments)continue
    if(level>0&&i>=segments/4&&i<segments*.75&&j>=segments/4&&j<segments*.75)continue
    const start=(j*segments+i)*6
    for(let f=0;f<6;f++)indices[count++]=indices[start+f]
  }
  geom.setIndex(new T.BufferAttribute(indices.slice(0,count),1))
  geom.computeVertexNormals()
  return geom
}
