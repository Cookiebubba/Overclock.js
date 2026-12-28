import {reserveTexture} from './render/three-adapter.js'
import * as T from "../node_modules/three/build/three.webgpu.js"
import {texture,uniform} from "../node_modules/three/build/three.tsl.js"

const next=()=>new Promise(resolve=>requestAnimationFrame(resolve))

// Allocate the real texture once. A pending array never enters a live bind
// group until all its slices and their mip chains have been submitted.
async function upload(r,t,bytes,valid){
  const b=r.backend
  if(!b.isWebGPUBackend){r.initTexture(t);return}
  const {data,width:w,depth}=t.image
  const texture=reserveTexture(r,t)
  for(let z=0;z<depth;z++){
    const stride=w*4
    const step=Math.max(1,Math.floor(bytes/stride))
    for(let y=0;y<w;y+=step){
      await next()
      if(!valid())return
      const height=Math.min(w-y,step)
      const row=data.subarray((z*w+y)*stride,(z*w+y+height)*stride)
      b.device.queue.writeTexture({texture,origin:[0,y,z]},row,{bytesPerRow:stride},[w,height,1])
    }
  }
  // r187 builds every layer's chain in one call (r180 took one layer).
  b.generateMipmaps(t)
  await b.device.queue.onSubmittedWorkDone()
}

export async function arrays(path,initial,roads,r,own,settings){
  const worker=new Worker(new URL('./atlas-worker.js',import.meta.url),{type:'module'})
  const pending=new Map()
  let id=0,epoch=0,dead=false
  function finish(error){
    dead=true
    worker.terminate()
    for(const {reject} of pending.values())reject(error)
    pending.clear()
  }
  own({dispose:()=>finish(Error('Atlas released'))})
  worker.onerror=e=>finish(Error(e.message))
  worker.onmessage=({data})=>{
    const pair=pending.get(data.id)
    if(!pair)return
    pending.delete(data.id)
    if(data.error)pair.reject(Error(data.error))
    else pair.resolve(data.arrays)
  }
  async function pack(size){
    const raw=await new Promise((resolve,reject)=>{
      if(dead){reject(Error('Atlas worker unavailable'));return}
      pending.set(++id,{resolve,reject})
      worker.postMessage({id,path:new URL(path,document.baseURI).href,size,mask:roads?.mask.image})
    })
    return raw.map(data=>{
      const t=new T.DataArrayTexture(data,size,size,data.length/(4*size**2))
      t.wrapS=t.wrapT=T.RepeatWrapping
      t.generateMipmaps=true
      t.minFilter=T.LinearMipmapLinearFilter
      t.magFilter=T.LinearFilter
      t.anisotropy=4
      t.needsUpdate=true
      return t
    })
  }
  const maps=await pack(initial)
  const nodes=[...maps],refs=[new Set(),new Set()]
  const width=uniform(initial)
  Object.assign(nodes,{width,read(i,st){
    const node=texture(nodes[i],st)
    refs[i].add(new WeakRef(node))
    return node
  }})
  own({dispose(){epoch++;for(const t of maps)t.dispose()}})
  let target=initial,request=Promise.resolve()
  function resize(size){
    if(size===target)return request
    target=size
    const token=++epoch
    const valid=()=>!dead&&token===epoch
    request=(async()=>{
      if(size===width.value)return
      const next=await pack(size)
      try{
        for(const t of next)if(valid())await upload(r,t,settings.streaming.bytes,valid)
        if(!valid())return
        width.value=size
        for(let i=0;i<2;i++){
          const old=maps[i]
          maps[i]=nodes[i]=next[i]
          for(const ref of refs[i]){
            const node=ref.deref()
            if(node)node.value=next[i]
            else refs[i].delete(ref)
          }
          old.dispose()
        }
      }finally{for(const t of next)if(!maps.includes(t))t.dispose()}
    })()
    return request
  }
  return {maps,nodes,width,resize}
}
