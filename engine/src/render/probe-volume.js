import {Data3DTexture,LinearFilter,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {Fn,If,float,texture3D,uniform,vec3,smoothstep,mix} from "../../node_modules/three/build/three.tsl.js"
import {volumeSize,pitch,farPitch,probeCell} from '../lighting/transport.js'

// One in-flight request bounds latency and the worker transfer pool.
// The texture stays at its old world position until matching data arrives.
export function probeVolume(rows,worker=new Worker(new URL('../lighting/probe-worker.js',import.meta.url),{type:'module'})){
  const boxes=rows instanceof Float32Array?rows:new Float32Array(rows)
  const [w,h,d]=volumeSize,pixels=new Uint8Array(4*w*h*d)
  // One binding for both cascades: RGB + validity, then X/Y/Z pairs of
  // signed face moments. All visibility lookups land on texel centres.
  const atlas=new Uint8Array(pixels.length*8)
  const map=new Data3DTexture(atlas,w,h,d*8)
  map.minFilter=map.magFilter=LinearFilter
  map.needsUpdate=true
  const center=uniform(new Vector3()),outer=uniform(new Vector3()),enabled=uniform(1)
  let desired,farCell,busy=true,stopped=false,previous,remaining=0
  const stats={updates:0,stale:0,rays:0,hits:0,reusedRays:0,cacheBytes:0,uploads:0,shadows:0,ms:0,peakMs:0,lit:0,bytes:atlas.byteLength}
  function store({values,moments},offset){
    let changed=false
    for(let i=0;i<values.length;i++){
      if(atlas[offset+i]!==values[i])changed=true
      atlas[offset+i]=values[i]
      if(moments)for(let axis=0;axis<3;axis++){
        const j=offset+(axis+1)*pixels.length+i
        const v=moments[(i>>2)*12+4*axis+(i&3)]
        if(atlas[j]!==v)changed=true
        atlas[j]=v
      }
    }
    return changed
  }
  worker.onerror=event=>{
    stats.error=event.message||'Probe worker stopped'
    dispose()
  }
  worker.onmessage=({data})=>{
    if(stopped)return
    busy=false
    if(data.field){
      Object.assign(stats,{field:data.field,buildMs:data.buildMs})
      return
    }
    if(!desired.every((v,i)=>v===data.cell[i])||data.far&&!farCell.every((v,i)=>v===data.far.cell[i])){stats.stale++;return}
    center.value.fromArray(data.cell).multiplyScalar(pitch)
    pixels.set(data.values)
    let changed=store(data,0)
    if(data.far){
      outer.value.fromArray(data.far.cell).multiplyScalar(farPitch)
      changed=store(data.far,4*pixels.length)||changed
    }
    if(changed){
      map.needsUpdate=true
      stats.uploads++
    }
    stats.cacheBytes=data.stats.cacheBytes
    stats.reusedRays+=data.stats.reusedRays
    stats.updates++
    stats.ms+=data.elapsed
    stats.lastMs=data.elapsed
    stats.peakMs=Math.max(stats.peakMs,data.elapsed)
    for(const k of ['rays','hits','shadows'])stats[k]+=data.stats[k]
    stats.lit=0
    stats.energy=0
    for(let i=0;i<pixels.length;i+=4){
      if(pixels[i]+pixels[i+1]+pixels[i+2]>0)stats.lit++
      stats.energy+=(pixels[i]**2+pixels[i+1]**2+pixels[i+2]**2)/65025
    }
  }
  worker.postMessage({boxes},[boxes.buffer])
  function update(position,lights,env,budget=4,farBudget=1){
    if(stopped)return
    desired=probeCell(position)
    farCell=probeCell(position,farPitch)
    if(busy)return
    if(env){
      const signature=JSON.stringify([desired,farCell,lights,env])
      if(previous!==signature){
        previous=signature
        remaining=Math.ceil(w*h*d/Math.min(budget,farBudget))*5
      }
      if(!remaining){stats.lastMs=0;return}
      remaining--
    }
    busy=true
    worker.postMessage({cell:desired,farCell,lights,budget,farBudget,env})
  }
  function sample(p,visibility=false){
    return Fn(()=>{
      const result=vec3(0).toVar()
      for(const [origin,scale,slab] of [[outer,farPitch,4],[center,pitch,0]]){
        const delta=p.sub(origin).div(scale).toVar()
        const q=delta.abs().sub(vec3(2,0,2))
        const fade=smoothstep(0,1,q.x.max(q.y).max(q.z)).oneMinus().toVar()
        If(fade.greaterThan(0).and(enabled.greaterThan(0)),()=>{
          const pos=delta.add(vec3(3,1,3)).toVar()
          const at=(cell,layer)=>texture3D(map,cell.add(.5).add(vec3(0,0,layer.mul(d))).div(vec3(w,h,d*8))).level(0).toVar()
          if(!visibility){
            const light=at(pos,float(slab))
            result.assign(mix(result,light.rgb.mul(light.rgb),fade))
            return
          }
          const sum=vec3(0).toVar(),total=float(0).toVar(),f=pos.fract().toVar()
          for(let i=0;i<8;i++){
            const corner=pos.floor().add(vec3(i&1,(i>>1)&1,i>>2)).toVar()
            const ray=pos.sub(corner).toVar(),a=ray.abs()
            const axis=a.x.greaterThanEqual(a.y.max(a.z)).select(float(0),a.y.greaterThanEqual(a.z).select(float(1),float(2))).toVar()
            const sign=axis.equal(0).select(ray.x,axis.equal(1).select(ray.y,ray.z))
            const depth=at(corner,axis.add(slab+1))
            const m=sign.lessThan(0).select(depth.zw,depth.xy).toVar()
            const variance=m.y.sub(m.x.mul(m.x)).max(.001).toVar()
            const gap=ray.length().mul(.5).sub(m.x).sub(.025).max(0)
            const trust=variance.div(variance.add(gap.mul(gap))).pow(3)
            const light=at(corner,float(slab))
            const weight=(i&1?f.x:f.x.oneMinus()).mul(i&2?f.y:f.y.oneMinus()).mul(i&4?f.z:f.z.oneMinus())
              .mul(light.a).mul(trust).toVar()
            sum.addAssign(light.rgb.mul(light.rgb).mul(weight))
            total.addAssign(weight)
          }
          result.assign(mix(result,sum.div(total.max(.12)),fade))
        })
      }
      return result
    })()
  }
  function dispose(){
    if(stopped)return
    stopped=true
    worker.terminate()
    map.dispose()
  }
  return {sample,update,dispose,enabled,stats:()=>({...stats,center:center.value.toArray()})}
}
