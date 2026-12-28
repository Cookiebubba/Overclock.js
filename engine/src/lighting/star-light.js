import {DataTexture,FloatType,RGBAFormat,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {Fn,If,Loop,float,int,ivec2,vec3,fract,uniform,textureLoad,mix} from "../../node_modules/three/build/three.tsl.js"
import {grid,pad,starField,starFrame} from './star-field.js'
import {nightWeight} from './night.js'

// First row of bins starts after a short table of air transmission.
// The remaining texels store direction and strength, one per entry.
function map(air,{bins,points,entries}){
  const w=512,h=Math.ceil((128+bins.length+entries)/w)
  const values=new Float32Array(w*h*4)
  for(let i=0;i<128;i++)values.set(air.sun.sample(0,(i/127)**2),i*4)
  let next=128+bins.length
  for(let i=0;i<bins.length;i++){
    const list=bins[i]
    if(!list)continue
    const k=(128+i)*4
    values[k]=next;values[k+1]=list.length
    for(const id of list)values.set(points.subarray(id*4,id*4+4),4*next++)
  }
  const atlas=new DataTexture(values,w,h,RGBAFormat,FloatType)
  atlas.name='Night stars'
  atlas.needsUpdate=true
  return atlas
}

// Individual points appear on the visible sky. The diffuse sky and
// material environment already include the unresolved light. Filtering
// narrow points again into a much smaller cube would flash as they move.
export function starLight(own,air,settings,sunlight){
  const field=starField(settings)
  const atlas=own(map(air,field))
  const count=field.count
  const at=starFrame(settings),power=uniform(0)
  const axes=Array.from({length:3},()=>uniform(new Vector3()))
  function update(sun){
    const frame=at(sun.x,sun.y,sun.z)
    axes.forEach((axis,i)=>axis.value.fromArray(frame,i*3))
    power.value=settings.brightness*sunlight*nightWeight(sun.y)
  }
  const read=i=>textureLoad(atlas,ivec2(i.mod(512),i.div(512)))
  const sample=Fn(([dir,clear])=>{
    const result=vec3(0).toVar()
    // Include the angular footprint of a pixel in a small Gaussian.
    // Conserve light as the viewport or lens changes, with a floor
    // for the apparent size at high magnification.
    const dx=dir.dFdx(),dy=dir.dFdy()
    const width2=dx.dot(dx).add(dy.dot(dy)).mul(.21).add(.00034**2).min((pad/4)**2).toVar()
    If(power.greaterThan(0).and(dir.y.greaterThan(0)).and(clear.greaterThan(.001)),()=>{
      const p=vec3(...axes.map(axis=>dir.dot(axis))).toVar()
      const q=p.add(1).mul(grid*.5).floor().clamp(0,grid-1)
      const cell=read(int(q.z.mul(grid).add(q.y).mul(grid).add(q.x)).add(128)).toVar()
      Loop({start:0,end:int(cell.y),type:'int',condition:'<'},({i})=>{
        const point=read(int(cell.x).add(i)).toVar()
        const delta=p.sub(point.xyz)
        const d=delta.dot(delta).div(width2).toVar()
        If(d.lessThan(16),()=>{
          const tone=fract(point.x.mul(1429.91)).pow(3)
          const tint=mix(vec3(.71,.94,1.4),vec3(1.25,.92,.64),tone)
          result.addAssign(tint.mul(point.w).mul(d.mul(-.5).exp()))
        })
      })
      const u=dir.y.clamp().sqrt().mul(127)
      const idx=int(u.floor().min(126))
      const through=mix(read(idx),read(idx.add(1)),u.sub(float(idx))).rgb
      result.mulAssign(through.mul(clear).mul(power).mul(1.9e-8).div(width2))
    })
    return result
  })
  return {update,sample,count}
}
