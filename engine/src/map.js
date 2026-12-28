import {movingObject} from './scene/motion.js'
import {matchFiles} from './match.js'
import {masonryPool} from './material-pool.js'
import {mountainLayer} from './alpine.js'
import {backlight,backlightBindings} from './backlight.js'
import {windowBindings,windowGlass,openings} from './openings.js'
import {leafCoverage} from './leaf-coverage.js'
import {terrainLayer,terrainMaterials} from './talus.js'
import {documentURL} from './runtime.js'
import {compactScene} from './probe.js'
import {fieldBuild} from './field-build.js'
import {streamer,streamingStats,texturePool} from './streaming.js'
import * as T from "../node_modules/three/build/three.webgpu.js"
import {surfaceIndex} from './queries.js'
import {chimneys} from './hearth.js'
import {recipe,sharedSidecars,heightReader,upgrade,paneLayer,generatedGround} from './kit.js'
import {modelLoader} from './model-loader.js'
import { clone } from "../node_modules/three/examples/jsm/utils/SkeletonUtils.js"
import { materialColor,materialEmissive } from "../node_modules/three/build/three.tsl.js"
import { get, surfaces } from './surfaces.js'
import { staticBatches,detailFade } from './batches.js'
import {rainOnRoads,roadLayer} from './road-rain.js'
import {riverRibbon} from './river-ribbon.js'
import {lightProps} from './prop-lights.js'
import {fixtureLights} from './scene/fixtures.js'
import {rainfall,rainCover} from './rain.js'

// For URL inputs keep the manifest's own directory, including after redirects.
// Existing callers can still supply parsed data with document-relative URLs.
export async function mapInputs(map,manifest) {
  async function read(value,isManifest) {
    if(typeof value!=='string' && !(value instanceof URL)) return value
    const response=await get(value)
    const obj=await response.json()
    documentURL(obj,response.url)
    if(isManifest) {
      obj.baseURL=new URL(obj.baseURL||'.',response.url).href
      if(obj.media) obj.media=new URL(obj.media,obj.baseURL).href
      if(obj.bake) obj.bake.url=new URL(obj.bake.url,obj.baseURL).href
      if(obj.mapBake?.url) obj.mapBake.url=new URL(obj.mapBake.url,obj.baseURL).href
    }
    return obj
  }
  const data=await Promise.all([read(map,false),read(manifest,true)])
  validate(...data)
  return data
}

export function validate(map,manifest) {
  if (!map || !Array.isArray(map.placements) || !manifest?.pieces) throw TypeError('Expected map.placements and manifest.pieces')
  for(const p of map.placements) {
    const piece=manifest.pieces[p.piece]
    if (!piece?.lods?.length) throw Error('Missing piece or LOD for '+p.piece)
    for(const item of [p,piece])if(item.moving!==undefined&&typeof item.moving!=='boolean')
      throw TypeError('Expected a moving flag for '+p.id)
    if(!Array.isArray(p.pos) || p.pos.length!==3 || !p.pos.every(Number.isFinite)) throw Error('Invalid position for '+p.id)
  }
}

export function decodeChunk(buffer,{offset,count,indexBytes,indices}) {
  const g=new T.BufferGeometry()
  const pos=new Float32Array(buffer,offset,count*3)
  const n=new Int8Array(buffer,offset+12*count,count*4)
  const uv=new Float32Array(buffer,offset+16*count,count*2)
  const tint=new Uint8Array(buffer,offset+24*count,count*4)
  const Index=indexBytes===4?Uint32Array:Uint16Array
  const index=new Index(buffer,offset+28*count,indices)
  g.setAttribute('position',new T.BufferAttribute(pos,3))
  g.setAttribute('normal',new T.BufferAttribute(n,4,true))
  g.setAttribute('uv',new T.BufferAttribute(uv,2))
  g.setAttribute('tone',new T.BufferAttribute(tint,4,true))
  g.setIndex(new T.BufferAttribute(index,1))
  g.computeBoundingSphere()
  return g
}

export function groundMeshes(map,materials,own) {
  const ground=map.ground || {}
  const [x0,x1,z0,z1]=map.bounds || [-50,50,-50,50]
  const river=ground.river
  const pair=Array.isArray(river)?river:river?.banks
  const banks=Array.isArray(pair) && pair.length===2 && pair.every(Number.isFinite)?pair:null
  const group=new T.Group()
  const water=new T.Group()
  if(!ground.builtInPieces) {
    const base={color:ground.materials?.color??0x887c72,roughness:.78}
    let material
    if(materials.kit?.road)material=own(generatedGround(own(new T.MeshStandardMaterial(base)),materials))
    else{
      material=own(new T.MeshStandardNodeMaterial(base))
      if(materials.occlusion)material.colorNode=materialColor.rgb.mul(materials.occlusion)
      material.emissiveNode=materials.groundLight
    }
    const heights=ground.heights || []
    const spans=banks?[[x0,banks[0]],[banks[1],x1]]:[[x0,x1]]
    for(const [l,r] of spans) {
      if(r<=l) continue
      const nx=Math.max(1,Math.ceil((r-l)*2)), nz=Math.max(1,Math.ceil((z1-z0)*2))
      const geom=own(new T.PlaneGeometry(r-l,z1-z0,nx,nz))
      geom.rotateX(-Math.PI/2).translate((r+l)*.5,0,(z0+z1)*.5)
      const pos=geom.attributes.position
      for(let i=0;i<pos.count && heights.length;i++){
        const v=T.MathUtils.clamp((pos.getZ(i)-z0)/(z1-z0),0,1)*(heights.length-1)
        const sample=row=>{
          if(!Array.isArray(row) || !row.length) return 0
          const u=T.MathUtils.clamp((pos.getX(i)-x0)/(x1-x0),0,1)*(row.length-1)
          return T.MathUtils.lerp(row[Math.floor(u)],row[Math.ceil(u)],u%1)
        }
        pos.setY(i,T.MathUtils.lerp(sample(heights[Math.floor(v)]),sample(heights[Math.ceil(v)]),v%1))
      }
      geom.computeVertexNormals()
      const mesh=new T.Mesh(geom,material)
      mesh.userData.terrain=true
      if(materials.kit?.road)mesh.userData.roadBed=true
      mesh.receiveShadow=true
      group.add(mesh)
    }
  }
  if(banks?.length===2) {
    const [left,right]=banks,[start,end]=river.range || [z0,z1]
    const geom=own(new T.PlaneGeometry(right-left+.02,end-start,
      Math.min(128,Math.ceil((right-left)*7)),Math.min(920,Math.ceil((end-start)*6))))
    const plane=new T.Mesh(geom,materials.water)
    plane.rotation.x=-Math.PI/2
    plane.position.set((left+right)/2,river.y ?? ground.waterY ?? -.5,(start+end)/2)
    plane.receiveShadow=true
    water.add(plane)
  }
  group.add(water)
  return {group,water}
}

async function unpack(url) {
  const response=await get(url)
  // fetch transparently decompresses Content-Encoding, but static file
  // servers can also serve this as an ordinary gzip archive.
  if(response.headers.get('content-encoding')?.includes('gzip')) return response.arrayBuffer()
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
}

export async function buildMap(map,manifest,renderer,settings,lights,extensions={},library) {
  const {mapRecipe}=extensions
  if(mapRecipe!=null&&(typeof mapRecipe.name!=='string'||!mapRecipe.name.trim()))throw TypeError('Expected a named map recipe')
  const resources=new Set(), promises=new Map(), ranges=[]
  const root=new T.Group()
  let disposed=false
  const own=item=>{
    if(disposed) item.dispose()
    else resources.add(item)
    return item
  }
  const dispose=()=>{
    disposed=true
    root.removeFromParent()
    for(const res of resources) res.dispose()
    resources.clear()
  }
  const files=matchFiles(manifest)
  const manager=files?new T.LoadingManager().setURLModifier(files.resolve):undefined
  const activity=streamingStats()
  const reader=own(await modelLoader(renderer,{manager,activity,workers:!!files?.meshopt,
    baseURL:manifest.baseURL,ktx2Path:manifest.ktx2Path||false,preload:!!files}))
  const {loader}=reader
  if(files?.meshopt)files.stats.meshWorkers=reader.meshWorkers
  const pool=texturePool(activity)
  let colorNode,emission
  const sidecar=sharedSidecars(own,activity,loader.ktx2Loader,files?.resolve)
  const programs=surfaces(map,manifest,renderer,own,settings,lights,extensions)
  const windows=windowBindings(manifest),litGlass=backlightBindings(manifest)
  const rooms=new Map(),pigments=new Map()
  const foliage=new Set()
  let share
  const dynamic=new Set()
  let bindLeaves
  function fetchOnce(url,packed=false) {
    const resolved=new URL(url,manifest.baseURL?new URL(manifest.baseURL,globalThis.document?.baseURI):globalThis.document?.baseURI).href
    if(!promises.has(resolved)) {
      promises.set(resolved,packed?unpack(files?files.resolve(resolved):resolved):loader.loadAsync(resolved).then(async({scene,parser})=>{
        const read=heightReader(parser,resolved,own,sidecar,pool)
        const materialCache=new Map()
        async function create(source){
          own(source)
          pool(source)
          for(const value of Object.values(source)) if(value?.isTexture) own(value)
          try{
            const opt=recipe(source.userData.engine)
            if(!source.isMeshStandardMaterial){
              if(opt)throw TypeError('Expected a lit metallic-roughness material')
              if(!source.isMeshBasicMaterial)return source
              // Convert early so the shared dissolve reaches KHR_materials_unlit.
              return own(renderer.library.fromMaterial(source))
            }
            const [p,maps]=await Promise.all([programs,opt&&read(source,opt)])
            if(opt){
              const gain=opt.glass?litGlass.get(source.name):undefined
              const steps=settings.preset==='ultra'?18:11
              const result=own(upgrade(source,opt,maps,p,library,steps,gain,dynamic.has(resolved)?undefined:share))
              if(gain!==undefined)activity.backlitMaterials=(activity.backlitMaterials??0)+1
              // Include authored data referenced only from shader nodes in the
              // upload queue. These are invisible to standard material scans.
              if(maps||opt.glass)result.kitTextures=maps?.isTexture?[maps]:
                [...Object.values(maps??{}),opt.glass&&source.normalMap,
                    gain!==undefined&&source.emissiveMap,gain!==undefined&&!maps?.colorMap&&source.map].filter(Boolean)
              return result
            }
            if(windows.has(source.name)&&!source.transparent&&!(source.alphaTest>0)){
              const glass=own(windowGlass(source,windows.get(source.name),p,rooms))
              activity.windowMaterials=(activity.windowMaterials??0)+1
              return glass
            }
            const result=own(renderer.library.fromMaterial(source))
            result.colorNode=colorNode??=materialColor.rgb.mul(p.occlusion)
            if(litGlass.has(source.name)){
              const gain=litGlass.get(source.name)
              result.userData.backlight=gain
              if(!pigments.has(gain))pigments.set(gain,backlight(gain,p.kit).add(p.groundLight))
              result.emissiveNode=pigments.get(gain)
              activity.backlitMaterials=(activity.backlitMaterials??0)+1
            }else result.emissiveNode=emission??=materialEmissive.add(p.groundLight)
            return result
          }catch(error){
            throw Error('Material '+source.name+' in '+url+' — '+error.message,{cause:error})
          }
        }
        function convert(source){
          if(!materialCache.has(source))materialCache.set(source,create(source))
          return materialCache.get(source)
        }
        const jobs=[]
        scene.traverse(o=>{
          if(!o.isMesh) return
          own(o.geometry)
          o.castShadow=o.receiveShadow=true
          const parts=Array.isArray(o.material)
          jobs.push(Promise.all([o.material].flat().map(convert)).then(async list=>{
            if(list.some(m=>m.userData.aperture))openings(o.geometry)
            if(foliage.has(url)&&o.geometry.attributes.uv){
              bindLeaves??=leafCoverage((await programs).kit.controls.leafCoverage)
              list.forEach(bindLeaves)
            }
            o.material=parts?list:list[0]
          }))
        })
        await Promise.all(jobs)
        return scene
      }))
    }
    return promises.get(resolved)
  }
  try {
    const pieces=new Set(map.placements.map(p=>manifest.pieces[p.piece]))
    for(const piece of pieces)if(piece.layer==='vegetation')for(const lod of piece.lods)foliage.add(lod.url)
    const immutable=!map.runtime&&!manifest.runtime&&!map.placements.some(p=>p.runtime||manifest.pieces[p.piece]?.runtime)
    if(!map.runtime&&!manifest.runtime&&!extensions.surface&&settings.sharedKitMaterials){
      share=masonryPool(activity)
      // A moving banner must not opt every unrelated house out of graph
      // reuse. Exclude all tiers of every module-controlled piece, including
      // static placements that share one of those source URLs.
      for(const p of map.placements){
        const piece=manifest.pieces[p.piece]
        if(!p.runtime&&!piece.runtime)continue
        for(const item of [...piece.lods,...Object.values(piece.parts??{})]){
          const base=manifest.baseURL?new URL(manifest.baseURL,globalThis.document?.baseURI):globalThis.document?.baseURI
          dynamic.add(new URL(item.url,base).href)
        }
      }
    }
    const stream=streamer(renderer,fetchOnce,activity,settings,own,immutable)
    const incremental=piece=>settings.progressiveLOD&&piece.lods.every(l=>l.format!=='ward-1')
    const downloads=[]
    for(const piece of pieces) {
      for(const lod of incremental(piece)?piece.lods.slice(-1):piece.lods) downloads.push(fetchOnce(lod.url,lod.format==='ward-1'))
      for(const part of Object.values(piece.parts||{})) downloads.push(fetchOnce(part.url))
    }
    const [materials]=await Promise.all([programs,...downloads])
    const wetRoad=rainOnRoads(materials,own),rock=terrainMaterials(materials,own)
    const {group,water}=groundMeshes(map,materials,own)
    const plane=water.children[0]
    const probePosition=plane?.position.clone()??new T.Vector3()
    probePosition.y+=.55
    root.add(group)
    const geometries=new Map()
    const sources=[{root:group,water:plane}],distant=new Set()
    for(const p of map.placements) {
      const piece=manifest.pieces[p.piece]
      const parent=new T.Group()
      parent.name=p.id
      parent.position.fromArray(p.pos)
      parent.rotation.y=p.rotY??0
      if(Array.isArray(p.scale)) parent.scale.fromArray(p.scale)
      else parent.scale.setScalar(p.scale??1)
      root.add(parent)
      if(p.moving??piece.moving)parent.userData.movingShadow=true
      const mount=mapRecipe?.mount?.(parent,p,piece,materials)??parent
      if(!mount.isObject3D||mount!==parent&&mount.parent!==parent)throw TypeError('Expected a placement mount for '+p.id)
      const moving=movingObject(mount)
      sources.push({root:parent,placement:p,piece})
      const loaded=[]
      for(const [i,lod] of piece.lods.entries()) {
        if(incremental(piece)&&i<piece.lods.length-1)continue
        const data=await fetchOnce(lod.url)
        if(lod.format==='ward-1') {
          for(const chunk of lod.chunks) {
            if(!geometries.has(chunk)) geometries.set(chunk,own(decodeChunk(data,chunk)))
            const mesh=new T.Mesh(geometries.get(chunk),materials.material)
            // Ward chunks are authored in placement space. Under an
            // immutable manifest their local transform is always identity.
            // Keep world propagation for ancestor motion and pivot parts.
            if(immutable&&!moving)mesh.matrixAutoUpdate=false
            mesh.name=p.id+' / '+chunk.tier
            mesh.castShadow=!chunk.tier
            mesh.receiveShadow=true
            mount.add(mesh)
            if(chunk.tier) ranges.push({mesh,near:0,far:chunk.maxDistance,detail:true})
          }
        }else loaded[i]=data
      }
      if(immutable&&!moving&&!loaded.length&&!piece.parts){
        parent.updateMatrix()
        parent.matrixAutoUpdate=false
      }
      if(loaded.length){
        const start=mount.children.length
        const terrain=terrainLayer(piece)
        const mountain=terrain&&mountainLayer(piece)
        const surface=riverRibbon(piece,map)?materials.ribbon?.bind:roadLayer(piece,map)?wetRoad:
          mountain?mesh=>rock(mesh,true):terrain?rock:undefined
        stream.register(parent,piece,loaded,surface,mountain,mount)
        if(loaded[0])for(let i=start+1;i<mount.children.length;i++)distant.add(mount.children[i])
      }
      for(const [key,part] of Object.entries(piece.parts||{})) {
        const model=clone(await fetchOnce(part.url))
        model.position.fromArray(part.pivot||[0,0,0])
        model.name=key
        mount.add(model)
      }
    }
    stream.finish(root)
    root.updateMatrixWorld()
    materials.setup?.(root,distant)
    materials.hearths?.(chimneys(sources,mapRecipe?.chimney))
    materials.wakes?.setup(root,distant,plane)
    const queries=surfaceIndex(sources,settings,materials.queryTextures,distant)
    const panes=paneLayer(root,own,activity.total>0)
    let shelter
    function prepareCover(){
      const impacts=settings.rainImpacts && settings.rain && settings.wetness
      if(shelter && (!impacts || shelter.surface))return
      const grid=rainCover(root,map.bounds,settings.preset==='ultra'?1024:512,plane,impacts)
      if(!shelter){
        shelter=grid
        materials.roof.value=own(shelter.cover)
      }else grid.cover.dispose()
      if(grid.surface)shelter.surface=own(grid.surface)
    }
    if(extensions.surface||settings.groundMist||settings.rain||settings.snowfall)prepareCover()
    const lampPanes=[]
    const fixtures=fixtureLights(root,map.lights,lampPanes,distant,mapRecipe?.fixtureMarker)
    // Project geometry attached now participates in the static lighting
    // capture. Moving overlays join afterwards. All resources belong to
    // this load, including when another load wins the race.
    const layer=await mapRecipe?.prepare?.({map,manifest,root,sources,distant,own,lights,
      materials,settings,renderer,fixtures,plane,probePosition})
    const emitting=lightProps(sources,distant,map.lights,fixtures)
    root.updateMatrixWorld()
    const fields=!map.ground?.woodland&&renderer?.backend?.isWebGPUBackend?
      fieldBuild(root,plane,distant,materials,settings,own):null
    let rain,time=0
    function drawRain(r,camera,depth){
      rain??=rainfall(root,map.bounds,lights,own,shelter,materials.kit.noise,materials.channel,materials.kit.controls.riverFlow,materials.kit.controls.breakers)
      rain.draw(r,camera,depth,time,settings.snowfall,settings.preset,settings.rainImpacts && settings.wetness,settings.water)
    }
    const overlays=layer?.overlays??[]
    if(!Array.isArray(overlays)||overlays.some(o=>!o?.isObject3D||o===root))throw TypeError('Expected an array of map overlays')
    for(const mesh of overlays)root.add(mesh)
    const assembly={recipe:mapRecipe?.name??null,fixtures:fixtures.length,overlays:overlays.length}
    if(!mapRecipe&&[...pieces].some(p=>p.lods.some(l=>l.format==='ward-1'))){
      assembly.warning='Packed ward-1 geometry has no map recipe. Only authored geometry and lights will load.'
      console.warn(assembly.warning)
    }
    root.updateMatrixWorld()
    for(const entry of ranges) {
      const {mesh}=entry
      entry.moving=movingObject(mesh)
      entry.bounds=entry.detail ? mesh.geometry.boundingSphere.clone().applyMatrix4(mesh.matrixWorld)
        :new T.Sphere(mesh.parent.getWorldPosition(new T.Vector3()),0)
    }
    const woodland=map.ground?.woodland
    const forest=woodland&&await (await import('./woodland.js')).woodland(woodland,renderer,root,own,materials.kit,settings)
    stream.start(performance.now(),panes)
    let instancing,proxy
    function probeScene(scene){
      proxy??=own(compactScene({root,materials}))
      return proxy.update(scene.background,scene.backgroundNode)
    }
    return {root,sources,assembly,forest,fields,fieldLightControl:layer?.fieldLightControl,probeScene,stream,panes,queries,distant,dispose,materials,water,probePosition,fixtures,emitting,lampPanes,drawRain,update(dt,eye,s,camera,compile) {
      time+=dt
      if(s.groundMist||s.rain||s.snowfall)prepareCover()
      instancing?.restore()
      const changed=layer?.update?.(dt,eye,s)
      stream.frame(camera,eye,dt,compile)
      if(s.instancing)instancing??=staticBatches(root,own)
      materials.update(dt,s)
      water.visible=s.water
      for(const {mesh,bounds,near,far,detail,moving} of ranges){
        if(moving){
          mesh.updateWorldMatrix(true,false)
          bounds.copy(mesh.geometry.boundingSphere).applyMatrix4(mesh.matrixWorld)
        }
        const distance=Math.max(0,eye.distanceTo(bounds.center)-bounds.radius)
        if(detail) {
          const fade=detailFade(distance,far*s.detailRange,s.lodDither,mesh.visible)
          mesh.userData.fade=fade
          mesh.visible=s.details && fade>0
        } else mesh.visible=distance>=near && distance<far
      }
      instancing?.update(s.instancing)
      return !!changed||stream.shadowChanged
    }}
  } catch(error) {dispose();throw error}
}
