// Cook-side glTF texture extraction. The cooked GLB keeps geometry, skins,
// animation and extras byte for byte but references package texture keys
// instead of images, so the runtime never decodes or uploads a source image.
import {mkdirSync,readFileSync,writeFileSync,existsSync,renameSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {importMaterials,rgbaKTX,imageSize,materialExtent} from './material-import.js'
import {materialRoles} from './material-mips.js'
import {openChrome} from './import-browser.js'

const JSON_CHUNK=0x4e4f534a,BIN_CHUNK=0x004e4942

export function readGLB(bytes){
  const b=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  if(b.readUInt32LE(0)!==0x46546c67||b.readUInt32LE(4)!==2||b.readUInt32LE(8)!==b.length)throw Error('Invalid GLB')
  let json,bin=null
  for(let i=12;i<b.length;){
    const length=b.readUInt32LE(i),type=b.readUInt32LE(i+4),data=b.subarray(i+8,i+8+length)
    if(type===JSON_CHUNK)json=JSON.parse(data.toString('utf8'))
    else if(type===BIN_CHUNK&&!bin)bin=data
    i+=8+length
  }
  if(!json)throw Error('GLB without JSON')
  return {json,bin}
}

export function writeGLB(json,bin){
  const pad=(buf,fill)=>Buffer.concat([buf,Buffer.alloc((4-buf.length%4)%4,fill)])
  const j=pad(Buffer.from(JSON.stringify(json),"utf8"),0x20)
  const parts=[Buffer.from([0,0,0,0,0,0,0,0]),j]
  parts[0].writeUInt32LE(j.length,0);parts[0].writeUInt32LE(JSON_CHUNK,4)
  if(bin){
    const b=pad(bin,0),head=Buffer.alloc(8)
    head.writeUInt32LE(b.length,0);head.writeUInt32LE(BIN_CHUNK,4)
    parts.push(head,b)

  }
  const header=Buffer.alloc(12)
  header.writeUInt32LE(0x46546c67,0);header.writeUInt32LE(2,4)
  header.writeUInt32LE(12+parts.reduce((n,p)=>n+p.length,0),8)
  return Buffer.concat([header,...parts])
}

// glTF slots and the Three material properties GLTFLoader would assign.
export const textureSlots={
  baseColorTexture:{path:['pbrMetallicRoughness','baseColorTexture'],targets:['map'],srgb:true},
  metallicRoughnessTexture:{path:['pbrMetallicRoughness','metallicRoughnessTexture'],targets:['roughnessMap','metalnessMap'],srgb:false},
  normalTexture:{path:['normalTexture'],targets:['normalMap'],srgb:false},
  occlusionTexture:{path:['occlusionTexture'],targets:['aoMap'],srgb:false},
  emissiveTexture:{path:['emissiveTexture'],targets:['emissiveMap'],srgb:true}
}
const at=(object,path)=>path.reduce((o,k)=>o?.[k],object)

function slotTransform(ref){
  const ext=ref.extensions?.KHR_texture_transform
  if((ext?.texCoord??ref.texCoord??0)!==0)throw Error('Only UV0 is supported')
  if(Object.keys(ref.extensions??{}).some(k=>k!=='KHR_texture_transform'))throw Error('Unsupported texture slot extension')
  if(!ext)return
  const {offset=[0,0],scale=[1,1],rotation=0}=ext
  const pair=a=>Array.isArray(a)&&a.length===2&&a.every(Number.isFinite)
  if(!pair(offset)||!pair(scale)||!Number.isFinite(rotation))throw Error('Invalid glTF texture transform')
  if(offset[0]||offset[1]||scale[0]!==1||scale[1]!==1||rotation)return {offset,scale,rotation}
}

// One record per used material slot, with the source image to cook.
export function materialTextures(json){
  const out=[]
  for(const [material,def] of (json.materials??[]).entries())for(const [slot,{path,srgb}] of Object.entries(textureSlots)){
    const ref=at(def,path)
    if(!ref)continue
    const texture=json.textures?.[ref.index]
    if(!texture||texture.source===undefined||texture.extensions)throw Error('Unsupported texture in material '+material)
    const image=json.images[texture.source]
    out.push({material,name:def.name,slot,srgb,uvTransform:slotTransform(ref),image:texture.source,uri:image.uri,bufferView:image.bufferView,
      mimeType:image.mimeType,sampler:json.samplers?.[texture.sampler]??{}})
  }
  return out
}

export function imageBytes({json,bin},index,readURI){
  const image=json.images[index]
  if(image.uri!==undefined){
    if(image.uri.startsWith('data:'))return Buffer.from(image.uri.slice(image.uri.indexOf(',')+1),'base64')
    return readURI(decodeURIComponent(image.uri))
  }
  const view=json.bufferViews[image.bufferView]
  if(!bin||(view.buffer??0)!==0)throw Error('Unsupported image buffer')
  return bin.subarray(view.byteOffset??0,(view.byteOffset??0)+view.byteLength)
}

// keys(record) returns the package key for each record. Embedded image
// views are removed and every 'bufferView' index in the document remapped.
export function cookedGLB(bytes,keys){
  const glb=readGLB(bytes),json=structuredClone(glb.json)
  // Dropping the original texture table would leave extension maps dangling.
  for(const def of json.materials??[])for(const [extension,props] of Object.entries(def.extensions??{})){
    if(Object.keys(props).some(key=>key.endsWith('Texture')))throw Error('Unsupported texture in '+extension)
  }
  const records=materialTextures(json)
  for(const record of records){
    const def=json.materials[record.material],{path,targets}=textureSlots[record.slot]
    const ref=at(def,path)
    const cooked=def.extras?.cookedTextures??{}
    const entry={key:keys(record),srgb:record.srgb,wrapS:record.sampler.wrapS??10497,wrapT:record.sampler.wrapT??10497}
    const {minFilter,magFilter}=record.sampler
    if(minFilter!==undefined)entry.minFilter=minFilter
    if(magFilter!==undefined)entry.magFilter=magFilter
    if(record.uvTransform)entry.uvTransform=record.uvTransform
    if(!/^[a-z0-9][a-z0-9._-]*$/i.test(entry.key))throw Error('Invalid texture key '+entry.key)
    for(const target of targets)cooked[target]=entry
    if(record.slot==='normalTexture'&&ref.scale!==undefined)cooked.normalScale=ref.scale
    if(record.slot==='occlusionTexture'&&ref.strength!==undefined)cooked.aoStrength=ref.strength
    def.extras={...def.extras,cookedTextures:cooked}
    if(path.length===1)delete def[path[0]]
    else delete def[path[0]][path[1]]
  }
  const dropped=new Set((json.images??[]).map(i=>i.bufferView).filter(v=>v!==undefined))
  delete json.images;delete json.textures;delete json.samplers
  let bin=glb.bin
  if(dropped.size){
    const remap=new Map(),views=[],parts=[]
    let offset=0
    for(const [i,view] of json.bufferViews.entries()){
      if(dropped.has(i))continue
      if((view.buffer??0)!==0)throw Error('Unsupported multi-buffer GLB')
      const data=bin.subarray(view.byteOffset??0,(view.byteOffset??0)+view.byteLength)
      const pad=(16-offset%16)%16
      if(pad)parts.push(Buffer.alloc(pad))
      offset+=pad
      remap.set(i,views.length)
      views.push({...view,byteOffset:offset})
      parts.push(data)
      offset+=data.length
    }
    json.bufferViews=views
    bin=Buffer.concat(parts)
    json.buffers[0].byteLength=bin.length
    const walk=o=>{
      if(!o||typeof o!=='object')return
      for(const [k,v] of Object.entries(o)){
        if(k==='bufferView'&&typeof v==='number'){
          if(!remap.has(v))throw Error('Image view referenced elsewhere')
          o[k]=remap.get(v)
        }else walk(v)
      }
    }
    for(const [k,v] of Object.entries(json))if(k!=='bufferViews')walk(v)
  }
  for(const key of ['extensionsUsed','extensionsRequired'])if(json[key]){
    json[key]=json[key].filter(e=>e!=='KHR_texture_transform')
    if(!json[key].length)delete json[key]
  }
  return {bytes:writeGLB(json,bin),records}
}

// Distinguish images, samplers and ORM chains filtered with different normals.
const roles={baseColorTexture:'color',normalTexture:'normal',metallicRoughnessTexture:'orm',occlusionTexture:'orm',emissiveTexture:'color'}
export function skinInputs(file,name,readURI){
  if(!/^[a-z0-9][a-z0-9._-]*$/i.test(name))throw Error('Invalid skin name '+name)
  const glb=readGLB(file),records=materialTextures(glb.json)
  const images=new Map(),counts={}
  const cooked=cookedGLB(file,r=>{
    // GLTFLoader uses linear magnification and trilinear minification
    // for an omitted sampler. An explicit equivalent can share the map.
    const role=roles[r.slot],{wrapS=10497,wrapT=10497,minFilter=9987,magFilter=9729}=r.sampler
    // Roughness can only follow the normal's variance at matching UVs.
    const uv=JSON.stringify(r.uvTransform)
    const normal=role==='orm'?records.find(n=>n.material===r.material&&n.slot==='normalTexture'&&
      JSON.stringify(n.uvTransform)===uv):null
    const id=[role,r.image,normal?.image,wrapS,wrapT,minFilter,magFilter,uv].join('/')
    if(images.has(id))return images.get(id).key
    const n=counts[role]=(counts[role]??0)+1
    const key=name+'-'+role+(n>1?'-'+n:'')
    const bytes=imageBytes(glb,r.image,readURI)
    const normalBytes=normal?imageBytes(glb,normal.image,readURI):null
    images.set(id,{key,role,srgb:r.srgb,bytes,normalBytes})
    return key
  })
  return {bytes:cooked.bytes,images:[...images.values()]}
}

const hash=data=>createHash('sha256').update(data).digest('hex')
const recipe=hash(Buffer.concat([
  readFileSync(new URL('./material-mips.js',import.meta.url)),
  readFileSync(new URL('./material-worker.js',import.meta.url)),
  readFileSync(new URL('./material-import.js',import.meta.url))
]))
function publish(path,bytes){
  const tmp=path+'.'+randomUUID()+'.tmp'
  writeFileSync(tmp,bytes)
  renameSync(tmp,path)
}

// Bake {name,file} GLB models together into out/<name>.glb and out/textures.json.
// Supports core PBR slots, PNG/JPEG, UV0 and KHR_texture_transform. Use the
// original files as inputs each time. Bind the catalog with characterMaps.
export async function cookSkins(models,options){
  const {out}=options
  const names=new Set(models.map(m=>m.name.toLowerCase()))
  if(names.size!==models.length)throw Error('Duplicate skin name')
  const paths=new Set(models.map(m=>resolve(m.file).toLowerCase()))
  if(models.some(m=>paths.has(resolve(out,m.name+'.glb').toLowerCase())))throw Error('Separate source GLBs from cooked output')
  const list=[]
  function* maps(){
    for(const {name,file} of models){
      const {bytes,images}=skinInputs(readFileSync(file),name,uri=>readFileSync(join(dirname(file),uri)))
      publish(join(out,name+'.glb'),bytes)
      list.push({file:name+'.glb',bytes:bytes.length,textures:images.map(i=>i.key)})
      yield* images
    }
  }
  return {...await cookImages(maps(),options),models:list}
}

// Cook standalone {name,file,role,normal?} PNG/JPEG files into a catalog
// for openTexturePackage. role is color, normal, data or orm. For orm,
// normal can name a matching tangent normal file for roughness filtering.
export async function cookMaterials(maps,options){
  function* images(){
    for(const {name,file,role,normal} of maps){
      if(!materialRoles.includes(role)||(normal&&role!=='orm'))throw Error('Invalid material role for '+name)
      yield {key:name,role,srgb:role==='color',bytes:readFileSync(file),normalBytes:normal?readFileSync(normal):null}
    }
  }
  return cookImages(images(),options)
}

// Both cooks default to paged BC7 with an RGBA8 fallback. Only a cold
// image decode needs Chrome. A supplied browser stays open for the caller.
async function cookImages(images,{out,cache='.cache/textures',sources=join(cache,'sources'),
  targets=['bc7','rgba8'],max=2048,browser,openBrowser,chrome,port=0}){
  mkdirSync(sources,{recursive:true})
  mkdirSync(out,{recursive:true})
  if(!targets.length||targets.some(t=>!['bc7','rgba8'].includes(t)))throw Error('Invalid texture targets')
  const families=new Map(targets.map(t=>[t,[]])),pending=new Map(),keys=new Set()
  for(const item of images){
    const {key,role,bytes,normalBytes}=item
    if(!/^[a-z0-9][a-z0-9._-]*$/i.test(key)||keys.has(key))throw Error('Invalid texture key '+key)
    keys.add(key)
    const size=imageSize(bytes),content=[recipe,role,hash(bytes),normalBytes?hash(normalBytes):null]
    // Share a decode across targets whenever the resulting pixels match.
    for(const [target,inputs] of families){
      const block=target==='bc7'?4:1
      const extent=materialExtent(...size,{max,block})
      const id=hash(JSON.stringify([...content,...extent]))
      const source=join(sources,id+'.ktx2')
      inputs.push({name:key,source,semantic:role==='color'?'color':'surface'})
      if(!existsSync(source))pending.set(source,{item,block})
    }
  }
  if(pending.size){
    const reader=browser??await (openBrowser?openBrowser():openChrome({profileRoot:cache,...chrome}))
    try{
      // One map per page bounds decoded input memory.
      for(const [source,{item,block}] of pending){
        const images=[item.bytes],job={input:0,role:item.role,max,block}
        if(item.normalBytes){images.push(item.normalBytes);job.normal=1}
        const [{chain,width,height}]=await importMaterials(reader,images,[job],{port})
        publish(source,rgbaKTX(chain,width,height,item.srgb))
      }
    }finally{if(!browser)await reader.close()}
  }
  const {cookTextures}=await import('./cook-textures.js')
  const catalog={version:1,targets:{}}
  for(const [target,inputs] of families){
    const {manifest}=await cookTextures(inputs,{cache,directory:join(out,target),target,
      jobs:4,compress:true,split:true})
    catalog.targets[target]=manifest
  }
  publish(join(out,'textures.json'),JSON.stringify(catalog)+'\n')
  return {catalog,inputs:families.get('bc7')??families.get('rgba8')}
}
