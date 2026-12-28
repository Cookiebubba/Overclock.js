import {detailPool} from './detail-pool.js'
import {openTexturePackage} from './texture-package.js'
import {deviceProfile} from './render/device-profile.js'
import {textureUploads} from './render/texture-uploads.js'
import {RepeatWrapping,ClampToEdgeWrapping,MirroredRepeatWrapping,Vector3,Sphere,Matrix3,
  NearestFilter,LinearFilter,NearestMipmapNearestFilter,LinearMipmapNearestFilter,
  NearestMipmapLinearFilter,LinearMipmapLinearFilter} from "../node_modules/three/build/three.webgpu.js"

// Cooked skins for actors. A cooked material carries userData.cookedTextures
// ({map:{key,srgb,wrapS,wrapT}, ...}) instead of images. attach() binds the
// coarse tails (levels 1…N) before the actor's first draw, so its program is
// final; promotion to level 0 later only swaps texture objects (same pipeline,
// new bind group). One allocation per map at a time: promotion copies the tail
// into the full chain and frees it; demotion copies levels 1…N back into a new
// tail before the full chain goes. One pool entry per map: demand is the
// projected screen density over the tail's texel density (area-weighted UV0).
const wraps={10497:RepeatWrapping,33071:ClampToEdgeWrapping,33648:MirroredRepeatWrapping}
const filters={9728:NearestFilter,9729:LinearFilter,9984:NearestMipmapNearestFilter,
  9985:LinearMipmapNearestFilter,9986:NearestMipmapLinearFilter,9987:LinearMipmapLinearFilter}
const densities=new WeakMap()

// Same convention as GLTFLoader's KHR_texture_transform. A rotated
// nonuniform scale must act before rotation, unlike Texture.updateMatrix.
function setTransform(t,{offset,scale,rotation}){
  t.offset.fromArray(offset)
  t.repeat.fromArray(scale)
  t.rotation=rotation
  if(!rotation){t.updateMatrix();return}
  const step=new Matrix3()
  t.matrix.makeTranslation(...offset).multiply(step.makeRotation(-rotation)).multiply(step.makeScale(...scale))
  t.matrixAutoUpdate=false
}

// Share the scene's upload queue when available. One pool and one budget
// serve every body and camera using this catalog, including the demo.
export async function characterMaps(path,{renderer,profile,uploads,tier,request=fetch}){
  const {device}=renderer.backend
  profile??=deviceProfile(device)
  const budget=(tier?deviceProfile(device,tier):profile).characterBudget
  const url=new URL(path,globalThis.location?.href)
  const pack=await openTexturePackage(url,device.features,request,profile.slots,profile.stagingBudget)
  if(pack.target==='bc7')uploads??=textureUploads(renderer,profile.uploadBudget)
  const skins=characterTextures(pack,{uploads,budget})
  // Only this opener owns the page workers. characterTextures(pack)
  // may be one of several clients of the same external package.
  return {...skins,dispose(){skins.dispose();pack.dispose()}}
}

// UV0 units per geometry unit (sqrt of UV area over surface area).
export function uvDensity(geometry){
  if(densities.has(geometry))return densities.get(geometry)
  const p=geometry.attributes.position,uv=geometry.attributes.uv,index=geometry.index
  let surface=0,texture=0
  if(p&&uv){
    const n=index?index.count:p.count,at=i=>index?index.getX(i):i
    for(let t=0;t+2<n;t+=3){
      const a=at(t),b=at(t+1),c=at(t+2)
      const ax=p.getX(b)-p.getX(a),ay=p.getY(b)-p.getY(a),az=p.getZ(b)-p.getZ(a)
      const bx=p.getX(c)-p.getX(a),by=p.getY(c)-p.getY(a),bz=p.getZ(c)-p.getZ(a)
      surface+=Math.hypot(ay*bz-az*by,az*bx-ax*bz,ax*by-ay*bx)
      texture+=Math.abs((uv.getX(b)-uv.getX(a))*(uv.getY(c)-uv.getY(a))-(uv.getX(c)-uv.getX(a))*(uv.getY(b)-uv.getY(a)))
    }
  }
  const d=surface>0?Math.sqrt(texture/surface):0
  densities.set(geometry,d)
  return d
}

export function chainBytes(width,height,first=0){
  let n=0
  for(let i=first,w=width>>first,h=height>>first;;i++,w=Math.max(1,w>>1),h=Math.max(1,h>>1)){
    n+=Math.ceil(w/4)*Math.ceil(h/4)*16
    if(w===1&&h===1)return n
  }
}

// pack: openTexturePackage(). With BC7 uploads and a budget the tails stay
// resident and level 0 streams by demand; otherwise full chains load once.
// Tails outrank level-0 promotions (priority 1) in the shared page queue.
export function characterTextures(pack,{uploads=null,budget=0,priority=2,bias=1}={}){
  const streaming=!!uploads&&pack.target==='bc7'&&budget>0
  const maps=new Map(),actors=new Set()
  const pool=streaming?detailPool([],budget):null
  const eye=new Vector3(),sphere=new Sphere()
  let checks=0,peakMs=0,totalMs=0,attached=0,closed=false
  function apply(m){
    for(const [material,{props}] of m.materials)for(const prop of props)material[prop]=m.full??m.tail
  }
  function acquire(key,{srgb,wrapS=10497,wrapT=10497,minFilter=9987,magFilter=9729,uvTransform}){
    let m=maps.get(key)
    const sampler=JSON.stringify([wrapS,wrapT,minFilter,magFilter,uvTransform])
    if(!m){
      const baseOnly=minFilter===9728||minFilter===9729
      const [u,v]=uvTransform?.scale??[1,1]
      m={key,srgb,sampler,uvScale:Math.sqrt(Math.abs(u*v)),users:0,materials:new Map(),tail:null,full:null,width:0,height:0,entry:null}
      m.ready=pack.load(key,srgb,priority,t=>{
        t.wrapS=wraps[wrapS]??RepeatWrapping
        t.wrapT=wraps[wrapT]??RepeatWrapping
        t.magFilter=magFilter===9728?NearestFilter:LinearFilter
        t.minFilter=filters[minFilter]??LinearMipmapLinearFilter
        if(uvTransform)setTransform(t,uvTransform)
        // Three's WebGPU sampler can still select lower levels when the
        // glTF asks for no mip filtering. Allocate only the authored base.
        if(baseOnly)t.mipmaps.length=1
        return t
      },uploads,streaming&&!baseOnly?1:0).then(t=>{
        const first=t.userData.firstMip??0
        m.tail=t
        m.width=t.image.width<<first
        m.height=t.image.height<<first
        if(first&&maps.get(key)===m){
          m.entry={key,bytes:chainBytes(m.width,m.height),load:()=>pack.promote(m.tail,uploads),
            bind(full){
              if(full){
                const old=m.tail
                m.full=full
                m.tail=null
                apply(m)
                old.dispose()
              }else{
                m.tail=m.leaving?null:pack.demote(m.full,uploads)
                m.full=null
                if(m.tail)apply(m)
              }
            },release:full=>full.dispose()}
          pool.add(m.entry)
        }
        return t
      })
      maps.set(key,m)
    }
    if(m.srgb!==srgb)throw Error('Conflicting colour space for '+key)
    if(m.sampler!==sampler)throw Error('Conflicting sampler for '+key)
    m.users++
    return m
  }
  function drop(m){
    if(--m.users||m.leaving)return
    maps.delete(m.key)
    m.leaving=true
    if(m.entry)pool.remove(m.key)
    m.ready.then(()=>{m.tail?.dispose();m.full?.dispose()},()=>{})
  }
  // Resolves once every cooked map of the subtree is bound. Add the root to
  // the scene afterwards. The handle's release() returns the references.
  // A close-up layer can draw the same material through a different lens.
  // Its demand competes for the same pages and the same memory budget.
  async function attach(root,{camera=null,texturePixels=null}={}){
    if(closed)throw Error('Character textures disposed')
    if(camera&&!camera.isPerspectiveCamera)throw TypeError('Expected a perspective character camera')
    const meshes=[],held=[]
    function collect(o){
      if(!o.isMesh)return
      for(const material of [o.material].flat()){
        const cooked=material?.userData?.cookedTextures
        if(!cooked)continue
        const slots=Object.entries(cooked).filter(([,v])=>v?.key)
        for(const [prop,spec] of slots){
          const m=acquire(spec.key,spec)
          held.push([m,material])
          const use=m.materials.get(material)??{props:new Set(),users:0}
          use.props.add(prop)
          use.users++
          m.materials.set(material,use)
        }
        if(cooked.aoStrength!==undefined)material.aoMapIntensity=cooked.aoStrength
        if(cooked.normalScale!==undefined)material.normalScale?.setScalar(cooked.normalScale)
        if(!texturePixels&&!o.geometry.boundingSphere)o.geometry.computeBoundingSphere()
        meshes.push({mesh:o,density:uvDensity(o.geometry),maps:slots.map(([,v])=>maps.get(v.key))})
      }
    }
    const actor={meshes,camera,root,texturePixels}
    function free(){
      for(const [m,material] of held){
        const use=m.materials.get(material)
        if(use&&--use.users===0)m.materials.delete(material)
        drop(m)
      }
    }
    try{
      root.traverse(collect)
      await Promise.all(held.map(([m])=>m.ready))
      if(closed)throw Error('Character textures disposed')
    }catch(error){
      free()
      throw error
    }
    for(const m of new Set(held.map(([m])=>m)))apply(m)
    actors.add(actor)
    attached++
    let live=true
    return {release(){
      if(!live)return
      live=false
      actors.delete(actor)
      free()
    }}
  }
  // camera: perspective camera; height: render target height in pixels.
  function tick(camera,height){
    if(!pool)return
    const start=performance.now()
    let lens,focal
    const scores=new Map()
    for(const actor of actors){
      if(!actor.root.visible)continue
      const view=actor.camera??camera
      if(view!==lens){
        lens=view
        focal=height*.5/Math.tan(lens.fov*Math.PI/360)*lens.zoom
        lens.getWorldPosition(eye)
      }
      for(const {mesh,density,maps:list} of actor.meshes){
        if(!density||!mesh.visible)continue
        // Screen pixels per geometry unit, from either the sorted instance
        // list or the actual transform of an independently posed mesh.
        let pixels
        if(actor.texturePixels)pixels=actor.texturePixels(mesh,height)
        else{
          sphere.copy(mesh.geometry.boundingSphere).applyMatrix4(mesh.matrixWorld)
          const distance=Math.max(lens.near,sphere.center.distanceTo(eye)-sphere.radius)
          pixels=focal*mesh.matrixWorld.getMaxScaleOnAxis()/distance
        }
        for(const m of list){
          if(!m?.width||!m.uvScale)continue
          const texels=density*m.uvScale*Math.max(m.width,m.height)*.5
          scores.set(m.key,Math.max(scores.get(m.key)??0,bias*pixels/texels))
        }
      }
    }
    pool.demand(scores)
    pool.tick()
    checks++
    const ms=performance.now()-start
    totalMs+=ms
    peakMs=Math.max(peakMs,ms)
  }
  function residentBytes(){
    let n=0
    for(const m of maps.values()){
      const texture=m.full??m.tail
      if(!texture)continue
      if(pack.target==='rgba8')for(const mip of texture.mipmaps)n+=mip.width*mip.height*4
      else if(texture.mipmaps?.length===1)n+=Math.ceil(texture.image.width/4)*Math.ceil(texture.image.height/4)*16
      else n+=chainBytes(m.width,m.height,texture.userData.firstMip??0)
    }
    return n
  }
  function dispose(){
    if(closed)return
    closed=true
    for(const m of maps.values())m.leaving=true
    pool?.dispose()
    for(const m of maps.values())m.ready.then(()=>{m.tail?.dispose();m.full?.dispose()},()=>{})
    maps.clear()
    actors.clear()
  }
  return {attach,tick,dispose,stats:()=>({streaming,maps:maps.size,actors:actors.size,attached,checks,peakMs,meanMs:totalMs/Math.max(1,checks),
    residentBytes:residentBytes(),...(pool?{pool:pool.stats()}:{})})}
}
