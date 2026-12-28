import * as T from "../node_modules/three/build/three.webgpu.js"
import {attribute,cameraViewMatrix,mix,normalWorldGeometry,positionGeometry,smoothstep,vec2,vec3} from "../node_modules/three/build/three.tsl.js"
import {liquidNoise} from './liquid-surface.js'

// A height field cannot describe a stream leaving a ledge with air
// underneath. Read the two shores of each sharp drop once at load time.
// The result is for drawing a stationary flow. No writes to the region.
// Rebuild when the course of the stream changes.
//
// One crossing per flowing column. Link crossings side by side only
// while both ends of the drop agree. Dry islands separate two falls.
export function waterfallBands(region,{kind=1,minDrop=.45,minFlux=.012,minWidth=.38,reach=1}={}){
  if(!Number.isInteger(kind)||kind<1||kind>255||
     ![minDrop,minFlux,minWidth,reach].every(n=>Number.isFinite(n)&&n>0))
    throw RangeError('Invalid waterfall settings')
  const {origin,width:w,height:h,cell,bed,depth,flowX,flowZ}=region
  const height=c=>(bed[c]+depth[c])*.001
  const wet=c=>region.kind[c]===kind&&depth[c]>0
  const edge=Math.min(.18,cell*.55,minDrop*.5)
  const result=[]
  for(const [dx,dz] of [[1,0],[0,1],[-1,0],[0,-1]]){
    const length=dx?w:h,width=dx?h:w,stride=dx+w*dz
    const offset=(dx<0||dz>0?w-1:0)+(dz<0||dx<0?h-1:0)*w
    const along=dx?flowX:flowZ,across=dx?flowZ:flowX
    const bands=[]
    let previous=[]
    for(let j=0;j<width;j++){
      const row=offset+j*(dx*w-dz)
      const current=[]
      for(let i=1;i<length-1;i++){
        const c=row+i*stride
        if(!wet(c))continue
        const top=height(c)
        if(top-height(c+stride)<edge)continue
        // Reject cliffs beside water. Require actual transport towards
        // the edge. Average discharge (m2/s) instead of trusting the
        // speed in the last few millimetres of a shallow cell.
        let flux=0,cross=0,n=0
        for(let a=0;a<Math.min(4,i+1);a++){
          const k=c-a*stride
          if(!wet(k)||Math.abs(height(k)-top)>edge)break
          flux+=along[k]*(dx+dz)*depth[k]*1e-6
          cross+=across[k]*depth[k]*1e-6
          n++
        }
        if(flux<minFlux*n||flux<Math.abs(cross)||(dz&&flux===Math.abs(cross)))continue
        flux/=n
        let k=c+stride,steps=1
        while(i+steps+1<length&&height(k)-height(k+stride)>=edge){k+=stride;steps++}
        if(!wet(k)||top-height(k)<minDrop)continue
        const bottom=height(k)
        // Use the critical speed at the lip as a scale for throwing
        // water outwards. Stop at the first obstruction or next drop.
        const span=Math.sqrt(2*(top-bottom)/9.81)*Math.cbrt(9.81*flux)*reach
        const last=Math.min(length-1-i,Math.ceil(span/cell+.5))
        let end=steps
        while(end<last&&wet(k+stride)&&Math.abs(height(k+stride)-bottom)<edge){k+=stride;end++}
        const distance=Math.max((steps-.3)*cell,Math.min(span,end*cell))
        const x=origin[0]+(c%w+.5+dx*.5)*cell
        const z=origin[1]+(Math.floor(c/w)+.5+dz*.5)*cell
        const sample={x,z,top,bottom,distance,flux}
        let band=previous.find(b=>{
          const p=b.samples.at(-1)
          return Math.abs(top-p.top)<minDrop*.7&&Math.abs(bottom-p.bottom)<minDrop*.7&&
            Math.abs(dx*(x-p.x)+dz*(z-p.z))<=2*cell
        })
        if(!band){
          band={dx,dz,cell,samples:[]}
          bands.push(band)
        }else previous.splice(previous.indexOf(band),1)
        band.samples.push(sample)
        current.push(band)
        i+=steps-1
      }
      previous=current
    }
    for(const b of bands)if(b.samples.length*cell>=minWidth)result.push(b)
  }
  return result
}

// Build across the flow, with equal intervals of *flight time*. A metre
// at the top takes longer to cross than a metre near the pool. Attach
// a short lead-in to hide the grid's last half cell at the brink.
export function waterfallGeometry(bands,{fringe=false}={}){
  const xyz=[],index=[],flow=[],out=[]
  for(const {samples,dx,dz,cell} of bands){
    const size=samples.length*cell
    const height=Math.max(...samples.map(p=>p.top-p.bottom))
    const time=Math.sqrt(2*height/9.81)
    const cols=Math.ceil(size/.0625),rows=Math.ceil(time/.036)
    const layer=fringe?1:0
    const seed=samples[0].x*1.351+samples[0].z*2.147+layer*1.67
    for(let i=0;i<=cols;i++){
      const across=i*size/cols
      const u=Math.max(0,Math.min(samples.length-1,across/cell-.5))
      const j=Math.floor(u),a=samples[j],b=samples[Math.min(j+1,samples.length-1)]
      const f=u-j,l=k=>a[k]+(b[k]-a[k])*f
      const run=l('distance'),flux=l('flux'),top=l('top'),drop=top-l('bottom')
      const t=Math.sqrt(2*drop/9.81),offset=across-(u+.5)*cell
      const x=l('x')-dz*offset,z=l('z')+dx*offset
      const phase=across+seed
      const flute=.5*Math.sin(phase*12)+.24*Math.sin(phase*29)+.26*Math.cos(phase*5)
      const edge=Math.min(1,Math.min(size-across,across)/Math.min(.38,size*.4))
      // Neighbouring ropes draw closer together or open a slot.
      const slot=.5+.5*Math.cos(phase*4.3+Math.sin(phase*7.2))
      const density=Math.min(1,Math.cbrt(flux/.5))*(.12+.88*edge)
      for(let r=-2;r<=rows;r++){
        const v=r/rows
        const fall=Math.max(0,v)
        const width=fall*Math.min(.66,.16*run+.022*drop)
        const spread=fringe?width*1.6+.07:width
        const h=r<0?top+.056+.056*r:top+.056-(drop+.19)*fall*fall
        const s=r<0?cell*r:run*fall+spread*(.44*flute+layer*.64)
        const side=(fringe?.16:.08)*spread*Math.sin(phase*22)+width*(across/size-.5)*.28
        const k=xyz.length/3
        xyz.push(x+dx*s-dz*side,h,z+dz*s+dx*side)
        flow.push(phase,r<0?cell*r*t/run:t*fall,fall,density*(1-slot**3*.65*Math.sqrt(fall)))
        out.push(dx,dz,.02+spread*.42)
        if(i>0&&r>-2){
          const n=rows+3
          index.push(k-n-1,k-1,k,k-n-1,k,k-n)
        }
      }
    }
  }
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute(xyz,3))
  geometry.setAttribute('fallFlow',new T.Float32BufferAttribute(flow,4))
  geometry.setAttribute('fallOut',new T.Float32BufferAttribute(out,3))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  geometry.computeBoundingSphere()
  geometry.boundingSphere.radius+=.65
  return geometry
}

// An opaque, broken centre that can reflect in the pool. The thinner
// spray around it lets the rock show through. Both use the same grain
// and clock as the foam on the water.
export function waterfallMesh(bands,surface,{fringe=false}={}){
  const clock=surface?.transmission?.clock
  if(!clock)throw TypeError('Falling water requires a daylight water surface')
  const geometry=waterfallGeometry(bands,{fringe})
  const material=new T.MeshStandardNodeMaterial({
    side:T.DoubleSide,transparent:fringe,depthWrite:!fringe,roughness:.61
  })
  material.forceSinglePass=true
  const {node:grain,periods}=liquidNoise()
  const flow=attribute('fallFlow','vec4'),out=attribute('fallOut','vec3')
  const down=flow.y.sub(clock)
  const along=vec2(flow.x,down)
  const loose=grain.sample(along.mul(vec2(2.4,3.5)).div(periods)).level(0).xz.sub(.5).mul(out.z)
  const drift=out.xy.mul(loose.x).add(vec2(out.y.negate(),out.x).mul(loose.y).mul(.48))
  material.positionNode=positionGeometry.add(vec3(drift.x,0,drift.y))
  const sheet=grain.sample(vec2(flow.x.mul(2.8),down.mul(2)).div(periods)).xz
  const rope=grain.sample(vec2(flow.x.mul(11),down.mul(13)).add(sheet.mul(1.6)).div(periods)).xz
  const spray=grain.sample(vec2(flow.x.mul(38),down.mul(57)).add(rope.mul(1.65)).div(periods)).xz
  const bubbles=sheet.x.mul(.42).add(rope.x.mul(.37)).add(spray.x.mul(.21))
  const gaps=grain.sample(vec2(flow.x.mul(2.2),down.mul(.75)).div(periods)).z
  const tension=flow.w.mul(.5).add(bubbles).add(gaps.sub(.5).mul(.98)).sub(flow.z.mul(.17))
  if(fringe){
    material.opacityNode=smoothstep(.45,1.04,tension).mul(.45).mul(smoothstep(0,.26,flow.z))
  }else material.maskNode=tension.greaterThan(.655)
  const fine=grain.sample(vec2(flow.x.mul(66),down.mul(160)).add(spray.mul(2.7)).div(periods)).x
  const foam=smoothstep(.25,.8,bubbles.add(fine.sub(.5).mul(.88)).add(spray.y.sub(.5).mul(.42)).add(flow.z.mul(.08)))
  material.colorNode=mix(vec3(.035,.08,.115),vec3(.54,.63,.68),foam)
  const rough=vec3(rope.x,spray.y,rope.y).sub(.5)
  const normal=normalWorldGeometry.mul(.69).add(vec3(0,.53,0)).add(rough.mul(1.48)).normalize()
  material.normalNode=cameraViewMatrix.transformDirection(normal)
  const mesh=new T.Mesh(geometry,material)
  mesh.name=fringe?'waterfall veil':'waterfall'
  mesh.userData.noBounds=mesh.userData.noDag=mesh.userData.noField=true
  mesh.receiveShadow=true
  if(fringe)mesh.renderOrder=-90
  return mesh
}

// In the pool, give the regular water surface an impact strength and
// distance from the nearest torrent. Use the resting height to keep
// foam out of a different body, e.g. just up a step. Index the small
// landing zones so that a large river is still linear to prepare.
export function waterfallImpacts(geometry,bands){
  const bins=new Map()
  const add=(x,z,r,site)=>{
    for(let j=Math.floor((z-r)/4);j<=Math.floor((z+r)/4);j++)for(let i=Math.floor((x-r)/4);i<=Math.floor((x+r)/4);i++){
      const k=i+','+j
      if(!bins.has(k))bins.set(k,[])
      bins.get(k).push(site)
    }
  }
  for(const {dx,dz,samples} of bands)for(const p of samples){
    const x=p.x+dx*p.distance,z=p.z+dz*p.distance
    const size=Math.min(2.8,.48+.6*Math.sqrt(p.flux*(p.top-p.bottom)))
    add(x,z,size,{x,z,size,y:p.bottom})
  }
  const v=geometry.getAttribute('position'),data=new Float32Array(v.count*2)
  for(let i=0;i<v.count;i++){
    const x=v.getX(i),z=v.getZ(i)
    const sites=bins.get(Math.floor(x/4)+','+Math.floor(z/4))
    if(!sites)continue
    let most=0,radial=0
    for(const p of sites){
      if(Math.abs(v.getY(i)-p.y)>.32)continue
      const d2=(x-p.x)**2+(z-p.z)**2
      const amount=1-d2/(p.size*p.size)
      if(amount>most){most=amount;radial=d2}
    }
    data[2*i]=most
    data[2*i+1]=Math.sqrt(radial)
  }
  // The height field also joins the pool to the ledge, creating
  // vertical stretched triangles inside the rock. Leave those out
  // where a free stream takes their place. Keep both level shores.
  bins.clear()
  for(const {samples,cell} of bands)for(const p of samples){
    const radius=2.25*cell
    add(p.x,p.z,radius,{...p,radius})
  }
  const source=geometry.index.array,keep=[]
  for(let i=0;i<source.length;i+=3){
    const a=source[i],b=source[i+1],c=source[i+2]
    const top=Math.max(v.getY(a),v.getY(b),v.getY(c)),bottom=Math.min(v.getY(a),v.getY(b),v.getY(c))
    if(top-bottom>.26){
      const x=(v.getX(a)+v.getX(b)+v.getX(c))/3,z=(v.getZ(a)+v.getZ(b)+v.getZ(c))/3
      const sites=bins.get(Math.floor(x/4)+','+Math.floor(z/4))
      if(sites?.some(p=>p.top>bottom&&p.bottom<top&&(x-p.x)**2+(z-p.z)**2<p.radius**2))continue
    }
    keep.push(a,b,c)
  }
  geometry.setIndex(keep)
  return geometry.setAttribute('fallImpact',new T.Float32BufferAttribute(data,2))
}
