import * as T from "../node_modules/three/build/three.webgpu.js"
import {Fn,vec2,mix,storage,wgslFn,texture} from "../node_modules/three/build/three.tsl.js"

// Three r180 requests WebGPU's defaults even when the adapter can bind
// more resources. Ask for a small headroom on each limit independently.
const textures='maxSampledTexturesPerShaderStage',samplers='maxSamplersPerShaderStage'
export async function materialLimits(gpu,powerPreference,cap){
  if(!gpu||cap===16)return
  let adapter
  try{adapter=await gpu.requestAdapter({powerPreference})}catch{return}
  if(!adapter)return
  const result={}
  for(const key of [textures,samplers]){
    const value=Math.min(cap,adapter.limits[key])
    if(value>16)result[key]=value
  }
  return result
}
export function bindingBudget(device){
  if(!device)return
  const {limits}=device
  return {textures:limits[textures],samplers:limits[samplers],
    compact:Math.min(limits[textures],limits[samplers])<20}
}

// Both layers use the same survey bounds, filtering and mip levels.
// The query API continues to read the original two CPU arrays.
export function weatherLayers(mask,wet){
  const {width,height,data}=mask.image
  const paint=wet.image.data
  if(width!==wet.image.width||height!==wet.image.height||data.length!==2*paint.length)
    throw Error('Mismatched street fields')
  const bytes=new Uint8Array(data.length*2)
  bytes.set(data)
  for(let i=0,j=data.length;i<paint.length;i+=2,j+=4){
    bytes[j]=paint[i]
    bytes[j+1]=paint[i+1]
  }
  const t=new T.DataArrayTexture(bytes,width,height,2)
  t.name='Street deposits and rain exposure'
  t.magFilter=mask.magFilter
  t.minFilter=mask.minFilter
  t.generateMipmaps=true
  t.needsUpdate=true
  return t
}

// Pack the four 8-bit survey masks into one word per texel. A three-word
// header per mip permits rectangular maps and odd dimensions. Use the
// same half-texel convention as normalized clamp-to-edge texture reads.
export function roadMips({width,height,data}){
  const levels=[]
  let words=0
  for(let w=width,h=height;;w=Math.max(1,w>>1),h=Math.max(1,h>>1)){
    levels.push({w,h,start:words})
    words+=w*h
    if(w===1&&h===1)break
  }
  const header=3*levels.length
  const packed=new Uint32Array(words+header)
  const out=new Uint8Array(packed.buffer,4*header)
  out.set(data)
  for(let i=0;i<levels.length;i++){
    const {w,h,start}=levels[i]
    packed.set([w,h,start+header],3*i)
    if(!i)continue
    const src=levels[i-1]
    let dst=4*start
    for(let y=0;y<h;y++){
      const y0=Math.floor(y*src.h/h),y1=Math.floor((y+1)*src.h/h)
      for(let x=0;x<w;x++){
        const x0=Math.floor(x*src.w/w),x1=Math.floor((x+1)*src.w/w)
        const n=(x1-x0)*(y1-y0)
        for(let k=0;k<4;k++){
          let sum=0
          for(let j=y0;j<y1;j++)for(let u=x0;u<x1;u++)sum+=out[4*(src.start+j*src.w+u)+k]
          out[dst++]=Math.round(sum/n)
        }
      }
    }
  }
  return {packed,last:levels.length-1}
}
const unpack=wgslFn('fn unpackLane(word: u32) -> vec4<f32> { return unpack4x8unorm(word); }')
function roadReader(image,backend,own){
  const {packed,last}=roadMips(image)
  const attribute=new T.StorageBufferAttribute(packed,1)
  const words=storage(attribute,'uint',attribute.count).toReadOnly()
  own({dispose(){if(backend.has(attribute))backend.destroyAttribute(attribute)}})
  return Fn(([coord])=>{
    const st=coord.mul(vec2(image.width,image.height))
    const footprint=st.dFdx().length().max(st.dFdy().length())
    const lod=footprint.max(1).log2().min(last).toVar()
    const sample=level=>{
      const i=level.toInt().mul(3).toInt()
      const w=words.element(i).toInt().toVar()
      const h=words.element(i.add(1).toInt()).toInt().toVar()
      const base=words.element(i.add(2).toInt()).toInt().toVar()
      const size=vec2(w,h)
      const p=coord.mul(size).sub(.5).clamp(vec2(0),size.sub(1)).toVar()
      const a=p.floor().toVar(),b=a.add(1).min(size.sub(1)).toVar(),f=p.fract()
      const row=y=>{
        const index=base.add(y.toInt().mul(w))
        const texel=x=>unpack(words.element(index.add(x.toInt()).toInt()))
        return mix(texel(a.x),texel(b.x),f.x)
      }
      return mix(row(a.y),row(b.y),f.y)
    }
    const level=lod.floor()
    return mix(sample(level),sample(level.add(1).min(last)),lod.fract())
  })
}

export function compactFields(renderer,own,silt,roads){
  const b=renderer?.backend
  if(!silt||!bindingBudget(b?.device)?.compact)return
  if(roads)roads.read=roadReader(roads.mask.image,b,own)
  if(silt?.wet){
    const layers=own(weatherLayers(silt.mask,silt.wet))
    silt.read=(uv,layer)=>texture(layers,uv).depth(layer)
  }
}
