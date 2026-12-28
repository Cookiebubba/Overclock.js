import {lightArray} from './light-buffers.js'
import * as T from "../node_modules/three/build/three.webgpu.js"
import {If,wgslFn,float,storage} from "../node_modules/three/build/three.tsl.js"
import {bakeLamps,casters} from './lamp-bake.js'

// Reserve a one-pixel skirt within every face for cross-edge bilinear
// filtering. The depth pass renders slightly more than a right angle.
export function lampShadows(preset,capacity){
  const direct=typeof preset==='number'
  const n=direct?preset:({low:32,medium:40,ultra:96}[preset]??64)
  if(!Number.isSafeInteger(n)||n<8||n%8||!Number.isSafeInteger(capacity)||capacity<1||
    capacity*6>2048||capacity*n*n*6>2**24)throw RangeError('Invalid shadow capacity')
  const slots=Array.from({length:capacity},()=>new T.Vector4())
  const fit=lightArray(slots)
  const lookup=wgslFn(`
fn lampDirection(ray:vec3f,slot:f32)->vec4f{
  let axis=abs(ray);
  let x=axis.x>=max(axis.y,axis.z);
  let y=axis.y>=axis.z;
  let face=select(select(4.,2.,y),0.,x);
  let q=select(select(ray.xyz,ray.xzy,y),ray.zyx,x);
  let sheet=slot*6.+face+select(1.,0.,q.z>0.);
  let p=clamp(q.xy/max(abs(q.z),.00001),vec2f(-1.),vec2f(1.))*${(n-2)/2}.+vec2f(${n/2-.5});
  let base=(sheet*${n}.+floor(p.y))*${n}.+floor(p.x);
  return vec4f(fract(p),length(ray),base);
}`)
  const compare=wgslFn(`
fn apertureTest(uv:vec3f,a:u32,b:u32,c:u32,d:u32)->f32{
  let packed=vec4u(a,b,c,d);
  let obscurity=vec4f(packed&vec4u(255u))/255.;
  let local=vec4f((packed>>vec4u(8u))&vec4u(255u))/255.;
  let depth=vec4f(packed>>vec4u(16u))/4095.;
  let penumbra=${direct?'uv.z*'+(1.25/n)+'+.006':'uv.z*.028+.016'};
  let block=smoothstep(local+vec4f(.005),local+vec4f(.055),vec4f(uv.z))*obscurity;
  let shadow=smoothstep(depth+vec4f(penumbra),depth+vec4f(penumbra*3.),vec4f(uv.z));
  // Some light is scattered by the pane and the air around the lamp.
  // Preserve hard contact beneath the base as this wider lobe grows.
  let diffuse=.285*smoothstep(.34,1.57,uv.z);
  let transfer=(vec4f(1.)-(.964-diffuse)*block)*(vec4f(1.)-${direct?'':'.93*'}shadow);
  let line=mix(transfer.xz,transfer.yw,uv.x);
  return mix(line.x,line.y,uv.y);
}`)
  let backend,buffer,cache,info,prepare
  function clear(){
    info=prepare=undefined
    slots.forEach(v=>v.set(0,0,0,-1))
  }
  clear()
  function load(renderer,town,lights,settings){
    if(!renderer?.backend.isWebGPUBackend)return
    backend=renderer.backend
    const sources=lights.filter(l=>l.pane).slice(0,capacity)
    if(!sources.length)return
    if(!cache){
      buffer=new T.StorageBufferAttribute(capacity*n*n*6,1,Uint32Array)
      buffer.name='Lantern visibility'
      backend.createStorageAttribute(buffer)
      cache=storage(buffer,'uint',buffer.count).toReadOnly()
    }
    prepare=()=>{
      const start=performance.now()
      const meshes=casters(town.root,town.distant,town.emitting,town.casterOptions)
      prepare=undefined
      const baked=bakeLamps(backend.device,backend.get(buffer).buffer,n,sources,meshes,renderer)
      sources.forEach((l,i)=>{l.slot=i})
      info={...baked,casters:meshes.length,count:sources.length,resolution:n,bytes:buffer.array.byteLength,submitMs:Math.round((performance.now()-start)*100)/100}
    }
    if(settings.lampShadows)prepare()
  }
  function assign(index,light,active){
    if(active&&prepare)prepare()
    const slot=slots[index],p=light.pane
    if(active&&p&&light.slot!==undefined)
      slot.set(p[0]-light.pos.x,p[1]-light.pos.y,p[2]-light.pos.z,light.slot)
    else slot.w=-1
  }
  function sample(ray,slot){
    const coord=lookup(ray,slot).toVar()
    const at=coord.w.toInt()
    return compare(coord.xyz,cache.element(at),cache.element(at.add(1)),
      cache.element(at.add(n)),cache.element(at.add(n+1)))
  }
  function apply(index,delta,visibility){
    if(!cache)return visibility
    const lamp=fit.element(index)
    const v=float(visibility).toVar()
    If(lamp.w.greaterThanEqual(0),()=>{
      v.mulAssign(sample(delta.add(lamp.xyz).negate(),lamp.w))
    })
    return v
  }
  return {load,clear,apply,assign,sample,get info(){return info},dispose(){
    clear()
    if(buffer)backend.destroyAttribute(buffer)
    cache=buffer=backend=undefined
  }}
}
