import {DataTexture,LinearFilter,LinearMipmapLinearFilter,RepeatWrapping,RGFormat} from "../../node_modules/three/build/three.webgpu.js"
import {readImage,packRG} from './linear-image.js'
import {workerTask} from '../worker-task.js'

// WebGPU's two-channel unorm is sufficient. Three reconstructs the normal
// Z from XY and reads roughness from G. Generate mips in linear space.
function linearTexture({data,width,height},name){
  const t=new DataTexture(data,width,height,RGFormat)
  t.name=name
  t.wrapS=t.wrapT=RepeatWrapping
  t.magFilter=LinearFilter
  t.minFilter=LinearMipmapLinearFilter
  t.generateMipmaps=true
  t.needsUpdate=true
  return t
}

// Load additional linear data for named materials in an existing export.
// The caller specifies the channel convention. Never infer gloss or bump
// from filenames. UVs are in glTF convention (top left, first UV set).
export async function surfaceDetail(root,rules,{resolve=x=>x,read=readImage,normalSize=1024,roughnessSize=512}={}){
  for(const n of [normalSize,roughnessSize])if(!Number.isSafeInteger(n)||n<1||n>8192)throw RangeError('Invalid detail size')
  const materials=new Set(),images=new Map(),bindings=[]
  const report={materials:0,normals:0,roughness:0,images:0,bytes:0,misses:[]}
  root.traverse(o=>{
    if(o.isMesh)for(const m of [o.material].flat())if(m?.isMeshStandardMaterial)materials.add(m)
  })
  function request(name,normal){
    if(name==null)return
    if(!name||typeof name!=='string')throw TypeError('Invalid texture name')
    const key=(normal?'normal:':'alpha:')+name
    if(!images.has(key))images.set(key,{name,normal})
    return images.get(key)
  }
  for(const m of materials){
    if(!Object.hasOwn(rules,m.name))continue
    const {normal,scale=[1,1],roughness,roughnessAlpha}=rules[m.name]
    if(!Array.isArray(scale)||scale.length!==2||!Array.from(scale).every(Number.isFinite)||
      roughness!=null&&(!Number.isFinite(roughness)||roughness<0||roughness>1))throw RangeError('Invalid material detail '+m.name)
    bindings.push({m,scale,roughness,xy:request(normal,true),alpha:request(roughnessAlpha,false)})
  }
  // Bound the number of full-resolution intermediate decodes.
  const queue=images.values()
  async function worker(){
    for(const job of queue){
      const {name,normal}=job
      try{
        const image=await read(resolve(name),normal?normalSize:roughnessSize)
        const pair=normal?packRG([image,0],[image,1]):packRG(null,[image,3])
        job.texture=linearTexture(pair,name)
      }catch(e){job.error=String(e.message??e)}
    }
  }
  await Promise.all(Array.from({length:Math.min(images.size,4)},worker))
  for(const job of images.values()){
    if(job.texture){report.images++;report.bytes+=job.texture.image.data.byteLength}
    else report.misses.push({file:job.name,error:job.error})
  }
  for(const {m,scale,roughness,xy,alpha} of bindings){
    if(xy?.texture){
      m.normalMap=xy.texture
      m.normalScale.fromArray(scale)
      report.normals++
    }
    if(alpha?.texture){
      m.roughnessMap=alpha.texture
      m.roughness=1
      report.roughness++
    }else if(roughness!=null)m.roughness=roughness
    m.needsUpdate=true
    report.materials++
  }
  return report
}

// Combine two opaque linear images without touching their resolution.
// Take the same channels and bottom-up UVs as separate TextureLoader maps.
export async function surfacePair(ao,roughness,spawn){
  const worker=spawn?spawn():new Worker(new URL('./linear-image-worker.js',import.meta.url),{type:'module'})
  const {pair}=await workerTask(worker,{ao,roughness})
  return linearTexture(pair,'Occlusion and roughness')
}
