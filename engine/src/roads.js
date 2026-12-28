import * as T from "../node_modules/three/build/three.webgpu.js"
import {vec2,vec3,positionWorld,texture,smoothstep,mix,float} from "../node_modules/three/build/three.tsl.js"

// A quadratic fillet at each corner leaves long approaches and bridge
// decks straight. No overshoot at sharp turns or very uneven knot spacing.
export function centreLine(points,width){
  const p=[]
  for(const v of points){
    if(!Array.isArray(v)||v.length!==2||!v.every(n=>Number.isFinite(n)&&Math.abs(n)<1e6))return []
    const a=new T.Vector2(...v)
    if(!p.length||p.at(-1).distanceTo(a)>.001)p.push(a)
  }
  if(p.length<2)return []
  const result=[p[0]]
  for(let i=1;i+1<p.length;i++){
    const b=p[i],prev=p[i-1],next=p[i+1]
    const radius=Math.min(width*.82,prev.distanceTo(b)*.42,next.distanceTo(b)*.42)
    const a=b.clone().lerp(prev,radius/b.distanceTo(prev))
    const c=b.clone().lerp(next,radius/b.distanceTo(next))
    const steps=Math.max(3,Math.ceil(radius*3))
    for(let j=0;j<=steps;j++){
      const t=j/steps
      result.push(a.clone().multiplyScalar((1-t)**2).addScaledVector(b,2*t*(1-t)).addScaledVector(c,t*t))
    }
  }
  result.push(p.at(-1))
  return result
}

const smooth=(a,b,x)=>T.MathUtils.smoothstep(x,a,b)
const clamp=t=>Math.max(0,Math.min(1,t))
export function roadField(map,preset,layerSize){
  const paths=map.ground?.paths
  if(!Array.isArray(paths)||!paths.length)return
  const [x0,x1,z0,z1]=map.bounds??[-50,50,-50,50]
  const w=x1-x0,h=z1-z0
  if(!Number.isFinite(w+h)||Math.min(w,h)<=0)return
  const limit=({ultra:2048,high:1536,medium:768,low:384})[preset]??768
  const scale=Math.min(32,limit/Math.max(w,h))
  const nx=layerSize??Math.ceil(w*scale),nz=layerSize??Math.ceil(h*scale),sx=nx/w,sz=nz/h
  let bytes,lateral,distance
  for(const path of paths){
    const knots=Array.isArray(path)?path:path?.points
    const width=path?.width??3.25
    if(!Array.isArray(knots)||!Number.isFinite(width)||width<.5||width>16)continue
    const p=centreLine(knots,width)
    if(!p.length)continue
    bytes??=new Uint8Array(nx*nz*4)
    lateral??=new Float32Array(nx*nz)
    distance??=new Float32Array(nx*nz)
    const radius=width*.5,reach=radius+.72,ids=[]
    let total=0
    for(let i=1;i<p.length;i++){
      const a=p[i-1],b=p[i],dx=b.x-a.x,dz=b.y-a.y
      const length=Math.hypot(dx,dz)
      if(length<1e-6)continue
      const l=Math.max(0,Math.floor((Math.min(a.x,b.x)-reach-x0)*sx))
      const r=Math.min(nx,Math.ceil((Math.max(a.x,b.x)+reach-x0)*sx))
      const t=Math.max(0,Math.floor((Math.min(a.y,b.y)-reach-z0)*sz))
      const f=Math.min(nz,Math.ceil((Math.max(a.y,b.y)+reach-z0)*sz))
      for(let z=t;z<f;z++)for(let x=l;x<r;x++){
        const u=x0+(x+.5)/sx-a.x,v=z0+(z+.5)/sz-a.y
        const q=clamp((u*dx+v*dz)/(length*length))
        const d2=(u-q*dx)**2+(v-q*dz)**2,k=z*nx+x
        if(d2>=reach*reach||distance[k]&&d2>=lateral[k]**2)continue
        if(!distance[k])ids.push(k)
        lateral[k]=(dx*v-dz*u<0?-1:1)*Math.sqrt(d2)
        distance[k]=1+total+q*length
      }
      total+=length
    }
    for(const k of ids){
      const s=distance[k]-1,side=lateral[k],d=Math.abs(side),i=k*4
      distance[k]=0
      const trail=.084*Math.sin(s*1.1)+.047*Math.sin(s*.39)+.018*Math.cos(s*3.8)
      const wheel=Math.abs(Math.abs(side-trail)-Math.min(radius*.46,.72))
      const ends=smooth(0,1.2,Math.min(s,total-s))
      const axle=path?.wheels===false||width<1.9?0:ends*(1-smooth(.024,.264,wheel))
      const foot=1-smooth(.07,radius*.58,Math.abs(side-.7*trail))
      const edge=smooth(.54,.93,d/radius)*(1-smooth(radius,radius+.7,d))
      const drive=1-smooth(radius*.66,radius+.24,d)
      // Union the traffic channels separately. At intersections the
      // busier road erases the dirty verge of the other.
      bytes[i]=Math.max(bytes[i],Math.round(255*drive))
      bytes[i+1]=Math.max(bytes[i+1],Math.round(255*axle))
      bytes[i+2]=Math.max(bytes[i+2],Math.round(255*edge))
      bytes[i+3]=Math.max(bytes[i+3],Math.round(255*foot*ends))
    }
  }
  if(!bytes)return
  for(let i=0;i<bytes.length;i+=4)bytes[i+2]=Math.round(bytes[i+2]*(1-bytes[i]/255))
  // The ward packs this field in a repeating array. Clear its outside
  // texels so a verge cannot wrap onto the opposite side at a map seam.
  if(layerSize){
    bytes.fill(0,0,nx*4)
    bytes.fill(0,(nz-1)*nx*4)
    for(let z=1;z<nz-1;z++){
      bytes.fill(0,z*nx*4,z*nx*4+4)
      bytes.fill(0,(z+1)*nx*4-4,(z+1)*nx*4)
    }
  }
  const mask=new T.DataTexture(bytes,nx,nz)
  mask.magFilter=T.LinearFilter
  mask.minFilter=T.LinearMipmapLinearFilter
  mask.generateMipmaps=true
  mask.needsUpdate=true
  return {mask,origin:[x0,z0],extent:[w,h]}
}

export function roadSample(roads,noise,atlas){
  if(!roads)return
  const p=positionWorld.xz
  const drift=texture(noise,p.mul(.236)).rg.sub(.5)
  const coord=p.add(drift.mul(.24)).sub(vec2(...roads.origin)).div(vec2(...roads.extent))
  const delta=coord.sub(.5).abs()
  const field=atlas?(atlas.read?atlas.read(0,coord):texture(atlas,coord)).depth(15):
    roads.read?roads.read(coord):texture(roads.mask,coord)
  const lane=field.mul(delta.x.max(delta.y).lessThan(.5).toFloat())
  return {lane,grit:texture(noise,p.mul(1.37)),beds:texture(noise,p.mul(.45))}
}

// Road strength and drainage are independent of the source stone texture.
// Keep these coefficients in sync with the VFX collision query.
export const levels=[-.065,.211,-.179,-.064]
export function roadFinish(road,strength,joint,growthScale){
  if(!road)return {shade:vec3(1),drain:float(0),rough:float(0)}
  const {lane,grit,beds}=road
  const [drive,wheel,edge,foot]=[lane.r,lane.g,lane.b,lane.a]
  const noise=beds.r.sub(.5).mul(.42).add(grit.g.sub(.5).mul(.51)).add(grit.b.sub(.5).mul(.32))
  const mud=smoothstep(.28,.74,edge.mul(.76).add(wheel.mul(.68)).add(noise).add(joint.mul(.32)))
    .mul(edge.add(wheel).mul(1.65).clamp()).mul(strength)
  const growth=smoothstep(.34,.92,edge.add(noise).add(joint.mul(.26)).add(beds.g.sub(.5)))
    .mul(edge).mul(strength).mul(growthScale)
  const polished=smoothstep(.08,.81,foot.add(noise)).mul(drive).mul(strength)
  const dirt=mix(vec3(1),vec3(.47,.285,.155).mul(grit.r.mul(1.28).add(.44)),mud)
  const shade=mix(dirt,vec3(.176,.235,.077).mul(grit.b.mul(1.67).add(.36)),growth)
    .mul(polished.mul(.28).add(1))
  const rough=mud.mul(.16).add(growth.mul(.19)).sub(polished.mul(.05))
  const drain=lane.r.mul(levels[0]).add(lane.g.mul(levels[1])).add(lane.b.mul(levels[2])).add(lane.a.mul(levels[3]))
  return {shade,drain:drain.mul(strength),rough}
}

// A procedural bed for maps that supply elevations and paths but no
// ground mesh. Project in metres so paths meet across the elevation grid.
export function roadBed({lane,grit,beds},base,enabled){
  const st=positionWorld.xz.add(beds.rg.sub(.5).mul(.047)).add(grit.rg.sub(.5).mul(.018))
  const grid=st.mul(vec2(3.6,4.76))
  const tile=vec2(grid.x.add(grid.y.floor().mul(.5)),grid.y)
  const hash=tile.floor().dot(vec2(.754877666,.56984029)).fract()
  const xy=tile.fract().sub(.5).abs()
  const radius=xy.x.pow(5).add(xy.y.pow(5)).pow(.2)
  const stone=smoothstep(.362,.496,radius.add(grit.b.sub(.5).mul(.044))).oneMinus()
  const coverage=lane.r.add(beds.r.sub(.5).mul(.49)).add(grit.g.sub(.5).mul(.32))
  const paved=smoothstep(.28,.81,coverage)
  const height=stone.mul(hash.mul(.19).add(.73)).mul(paved)
    .add(grit.g.mul(.16)).add(beds.b.mul(.08)).mul(enabled)
  const joint=stone.oneMinus().mul(paved).mul(enabled)
  const slab=vec3(.78,.833,.89).mul(hash.mul(.69).add(.71)).mul(grit.b.mul(.74).add(.63))
  const soil=mix(vec3(.49,.295,.165),vec3(.19,.24,.076),smoothstep(.32,.76,beds.r.add(grit.g.mul(.38))))
    .mul(grit.b.mul(1.15).add(.46)).mul(beds.g.mul(.8).add(.58))
  const shade=mix(soil,slab,paved)
  return {height,joint,color:base.mul(mix(vec3(1),shade,enabled))}
}
