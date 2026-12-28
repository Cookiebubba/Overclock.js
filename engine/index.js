export {mediaMask,mediaVolume} from './src/media.js'
export {impactLayer} from './src/render/impact-layer.js'
export {mediaLayer} from './src/render/media-layer.js'
export {modelLoader,loadModel} from './src/model-loader.js'
export {pointSet} from './src/render/point-set.js'
export {pointPool} from './src/render/point-pool.js'
export {surfaceGather} from './src/render/surface-gather.js'
export {surfaceHeightAt,surfaceHeights} from './src/scene/surface-heights.js'
export {surfaceDetail} from './src/scene/surface-detail.js'
export {surfaceLights} from './src/scene/fixtures.js'
export {crownField} from './src/crown-field.js'
export {plantParts} from './src/plant-model.js'
export {plantStand,plantLayout} from './src/plant-stand.js'
export {actorMesh} from './src/scene/motion.js'
export {createCharacter,characterBody,characterRig,readBVH,retargetMotion} from './src/characters/index.js'
export {createCharacterCrowd} from './src/characters/crowd.js'
export {characterMaps,characterTextures} from './src/character-textures.js'
export {fabricMaterial} from './src/render/fabric.js'
export {viewLayer} from './src/view-pass.js'
export {leafMaterial} from './src/render/leaf.js'
export {worldRenderer} from './src/render/world-renderer.js'
export {sunShadow} from './src/render/sun-coverage.js'
export {skyProbe} from './src/render/sky-probe.js'
export {sunGrid} from './src/render/sun-grid.js'
export {createWorld,worldQuality} from './src/render/world.js'
export {createDestruction,createStructure,warmDestruction,BREAKABLE} from './src/destruction/destruction.js'
export {HIGH} from './src/render/world-settings.js'
export {createWater,WATER_QUALITY} from './src/water/water.js'
export {waterPlan} from './src/water/plan.js'
export {sharedWater} from './src/water/shared.js'
export * from './src/ground/index.js'
import {worldLoop} from './src/render/world-loop.js'
import {viewLayer} from './src/view-pass.js'
import {presentation} from './src/feel/session.js'
export {loadPresets as loadFeelPresets,createHUD as createFeelHUD,createSound as createFeelSound,
  createHaptics as createFeelHaptics} from './src/feel/index.js'
import {typeCache} from './src/type-cache.js'
import {uniformPages} from './src/uniform-pages.js'
import {lightBuffers} from './src/light-buffers.js'
import {materialLimits,bindingBudget} from './src/material-limits.js'
import {pipelineReadiness} from './src/pipeline-ready.js'
import {runtimes} from './src/runtime.js'
import {validateBudgets} from './src/streaming.js'
import {preserveOnPreset,flash,weatherFor,airProfile} from './src/climate.js'
import * as T from "./node_modules/three/build/three.webgpu.js"
import { createPipeline, resolutionBudget, separateAttachments, contactLayer, spellLayer } from './src/temporal.js'
import { settingsFor } from './src/settings.js'
import { buildMap, mapInputs } from './src/map.js'
import { makeLights } from './src/lights.js'
import { effects,effectBindings } from './src/effects.js'
import { gameEffects } from './src/game-fx.js'
import { feedback,actorStyles } from './src/feedback.js'
import { metrics } from './src/metrics.js'
import { visibility } from './src/visibility.js'
import { actorLighting } from './src/actors.js'
import { cascades } from './src/cascades.js'
import { materialLibrary } from './src/transmission.js'
import { sceneQueries } from './src/queries.js'

export function createEngine({canvas,quality='high',effects:definitions,extensions={},textureLimit=24}={}) {
  if(!Number.isInteger(textureLimit)||textureLimit<16||textureLimit>24)throw RangeError('Expected textureLimit from 16 to 24')
  const settings=settingsFor(quality)
  const scene=new T.Scene(), actors=new T.Group(), view=viewLayer()
  const eye=new T.Vector3()
  const lights=makeLights(settings.preset), game=gameEffects(actors), counters=metrics(settings.scale)
  const fx=effects(scene,lights,settings.preset,definitions,game)
  const materials=materialLibrary(game.frame,lights,settings,()=>{game.diffusion=true})
  Object.defineProperty(settings,'effectBudget',{value:fx.budget,enumerable:true})
  const styles=actorStyles()
  fx.feedback=feedback()
  const bindings=effectBindings(fx,game)
  const sun=new T.DirectionalLight(0xffd69a,3.15)
  const ambient=new T.HemisphereLight(0xc5dcff,0xcfab9a,1.37)
  const palms=[new T.PointLight(0xffffff,0,.94),new T.PointLight(0xffffff,0,.94)]
  view.scene.add(...palms)
  scene.add(actors,sun,sun.target,ambient)
  sun.castShadow=true
  sun.shadow.normalBias=.034
  sun.shadow.bias=-.00018
  sun.shadow.autoUpdate=false
  sun.shadow.mapSize.setScalar(settings.shadowSize)
  const split=cascades(sun,actors,settings,()=>town?.stream)
  const clear=new T.Color(0x405068)
  let restoreAttachments,pages,nextLightFrame, renderer, loop, ready, town, pipeline, mode, culler, actorMaterials, disposed=false, revision=0
  const budget=resolutionBudget()
  let scale=settings.scale
  let spare,spareKey,savePipeline=false
  let weatherTime=0
  let qualityRevision=0,atlasRequest=Promise.resolve(),requestedAtlas
  let width=canvas?.width||1, height=canvas?.height||1

  function resize(w,h) {
    width=Math.max(1,Math.round(w));height=Math.max(1,Math.round(h))
    renderer?.setSize(width,height,false)
    view.aspect(width/height)
    pipeline?.resize(width,height,scale)
    pipeline?.reset()
  }

  function configure() {
    // High presets keep the river field shader with the other reflection
    // passes. A lone field still needs the extra normal attachment.
    const sharedField=(settings.preset==='high'||settings.preset==='ultra')&&
      (settings.screenReflections||settings.reflectionProbes)
    const extraDepth=(settings.rain||settings.snowfall||settings.depthOfField) && !(settings.motionVectors||settings.temporalAA||
      settings.temporalUpscale||settings.screenReflections||settings.reflectionProbes||settings.worldReflections)
    const key=+settings.hdr | settings.motionVectors<<1 | settings.temporalAA<<2 |
      settings.temporalUpscale<<3 | settings.indirectDraws<<4 |
      settings.screenReflections<<5 | settings.reflectionProbes<<6 | settings.bloom<<7 | extraDepth<<8 | spellLayer(settings)<<9 | game.requested<<10 |
      contactLayer(settings)<<11 | +!!game.diffusion<<12 | (settings.worldReflections&&!sharedField)<<13 | settings.reuseAttachments<<14 |
      (settings.reserveHighLayout&&settings.reuseAttachments&&settings.preset==='medium')<<15
    if(key!==mode) {
      const reuse=savePipeline&&pipeline?.attachments
      const cached=key===spareKey?spare:null
      if(cached||savePipeline){
        if(!cached)spare?.dispose()
        spare=pipeline
        spareKey=mode
      }else pipeline?.dispose()
      savePipeline=false
      pipeline=cached??createPipeline(settings,fx,extensions,counters.effects,lights,reuse)
      pipeline.reset()
      pipeline.resize(width,height,scale)
      mode=key
    }
    const desired=budget(settings,counters.data)
    if(scale!==desired) {
      scale=desired
      pipeline.resize(width,height,scale)
    }
    counters.data.renderScale=scale
  }

  async function initialize() {
    if(!canvas) throw Error('A canvas is required to load the map')
    // Chromium on Windows ignores explicit adapter preferences and warns.
    const powerPreference=/Windows/.test(globalThis.navigator?.userAgent)?undefined:'high-performance'
    const requiredLimits=await materialLimits(globalThis.navigator?.gpu,powerPreference,textureLimit)
    if(disposed)return
    const r=new T.WebGPURenderer({canvas,requiredLimits,alpha:false,antialias:false,powerPreference,trackTimestamp:true})
    await r.init()
    if(disposed) { r.dispose(); return }
    renderer=r
    if(r.backend.device)counters.data.bindingBudget=Object.freeze(bindingBudget(r.backend.device))
    restoreAttachments=separateAttachments(r)
    typeCache(r,settings,counters.data)
    pipelineReadiness(r,()=>town?.stream.stats)
    actorMaterials=actorLighting(r,lights,styles,settings)
    pages=uniformPages(r,settings,counters.data)
    nextLightFrame=lightBuffers(r,settings,counters.data)
    counters.attach(r)
    r.info.autoReset=false
    r.shadowMap.enabled=true
    r.shadowMap.type=T.PCFShadowMap
    r.toneMappingExposure=1.04
    configure()
    resize(width,height)
    loop=worldLoop({renderer:r,update,visibility:prepareView,lighting:lightView,
      finish:{render:drawMap,stats:()=>({mode:'map',aa:settings.temporalAA||settings.temporalUpscale?'temporal':null,scale,history:pipeline?.history.stats()})},
      overlay:drawHands,after(id,now,{delta}){counters.frame(r,delta)}})
  }

  function refreshAtlas(){
    const bank=town?.materials.bank
    if(!bank||settings.atlas===requestedAtlas)return atlasRequest
    const size=requestedAtlas=settings.atlas
    const source=town
    atlasRequest=bank.resize(size).then(()=>{
      if(source===town&&requestedAtlas===size)pipeline.reset()
    }).catch(error=>{
      if(source!==town||disposed)return
      source.stream.stats.failed++
      source.stream.stats.lastError=error.message
      throw error
    })
    // Fire-and-forget assignments surface errors through stats(). Callers
    // of setQuality and whenReady also receive the original rejection.
    atlasRequest.catch(()=>{})
    return atlasRequest
  }
  async function setQuality(value){
    if(disposed)throw Error('Engine is disposed')
    const patch=typeof value==='string'?{preset:value}:value
    if(!patch||typeof patch!=='object')throw TypeError('Expected a quality name or patch')
    const next=patch.preset?settingsFor({...patch,streaming:{...settings.streaming,...patch.streaming}}):{...settings,...patch,streaming:{...settings.streaming,...patch.streaming}}
    if(patch.preset)for(const key of preserveOnPreset)if(!Object.hasOwn(patch,key))next[key]=settings[key]
    if(patch.weather)Object.assign(next,weatherFor(patch.weather),patch,{streaming:next.streaming})
    if(patch.timeOfDay!==undefined&&!['day','night'].includes(patch.timeOfDay))throw RangeError('Expected day or night')
    validateBudgets(next)
    const id=++qualityRevision
    savePipeline=!!patch.preset
    if(patch.weather)settings.weather=patch.weather
    const {effectBudget,weather,timeOfDay,...changes}=next
    Object.assign(settings,changes)
    if(patch.timeOfDay)settings.timeOfDay=patch.timeOfDay
    await refreshAtlas()
    if(id===qualityRevision&&town)pipeline.reset()
    return settings
  }

  async function loadMap(mapInput,manifestInput) {
    if(disposed) throw Error('Engine is disposed')
    const started=performance.now()
    const id=++revision
    const [map,manifest]=await mapInputs(mapInput,manifestInput)
    if(id!==revision) return
    try {await (ready??=initialize())}
    catch(error) {ready=undefined;throw error}
    if(id!==revision) return
    const next=await buildMap(map,manifest,renderer,settings,lights,extensions,materials)
    if(id!==revision) {next.dispose();return}
    culler?.dispose()
    culler=null
    town?.runtime?.dispose()
    town?.dispose()
    api.feel.detach()
    town=next
    town.stream.start(started,town.panes)
    town.started=started
    requestedAtlas=undefined
    atlasRequest=Promise.resolve()
    refreshAtlas()
    pipeline.reset()
    lights.setMap(map.lights,map.bounds,next.fixtures,next.lampPanes,renderer,town,settings)
    fx.clear()
    scene.add(town.root)
    town.runtime=runtimes({engine:api,map,manifest,root:town.root,sources:town.sources,stream:town.stream,settings})
    scene.fogNode=town.materials.fogNode
    counters.data.bakedLight=town.materials.baked
    const [x0,x1,z0,z1]=map.bounds||[-50,50,-50,50]
    const r=Math.hypot(x1-x0,z1-z0)*.53
    sun.target.position.set((x0+x1)/2,4,(z0+z1)/2)
    sun.position.set(-.56,.6,.57).multiplyScalar(r*2).add(sun.target.position)
    Object.assign(sun.shadow.camera,{left:-r,right:r,top:r,bottom:-r,near:.2,far:r*4})
    sun.shadow.camera.updateProjectionMatrix()
    sun.shadow.needsUpdate=true
  }

  function advanceEffects(delta){
    lights.step(delta,settings)
    fx.step(delta,settings,renderer?.backend.isWebGPUBackend)
    counters.data.lights=lights.live.length
  }

  function render(dt,camera) {
    if(disposed) return
    const delta=Number.isFinite(dt)?Math.max(0,dt):0
    if(!town||!camera){
      simulate(delta)
      advanceEffects(delta)
      counters.frame(null,delta)
      return
    }
    loop.draw({delta,camera})
  }

  function simulate(delta){
    game.step(delta)
    fx.feedback.step(settings.screenEffects)
  }

  function update(now,id,{delta}){
    simulate(delta)
    refreshAtlas()
    if(sun.shadow.mapSize.x!==settings.shadowSize){
      sun.shadow.mapSize.setScalar(settings.shadowSize)
      sun.shadow.needsUpdate=true
    }
    pages?.frame()
    nextLightFrame?.()
    renderer.info.reset()
  }

  function prepareView(now,id,{delta,camera}){
    const r=renderer
    camera.getWorldPosition(eye)
    // Apply placement motion before selecting this frame's detail levels.
    town.runtime?.frame(camera,eye,delta)
    if(town.update(delta,eye,settings,camera,mesh=>pipeline.compile(r,scene,camera,mesh)))sun.shadow.needsUpdate=true
    advanceEffects(delta)
    actors.visible=settings.actors
    town.materials.flow?.advance(r,delta,settings,actors)
    town.materials.wakes?.advance(r,delta,settings,actors)
  }

  function lightView({delta,camera}){
    const r=renderer
    weatherTime+=delta
    const lightning=settings.lightning?flash(weatherTime):0
    const night=settings.twilight
    const cover=airProfile(settings).cover
    sun.intensity=(settings.sun?(night?1.14:3.15)*(settings.storm?.57:1)*(1-cover*.74):0)+lightning*3.1
    sun.color.setHex(night?0xa1caff:0xffd69a)
    ambient.color.setHex(night?0x92c7ff:0xc5dcff)
    ambient.groundColor.setHex(night?0x5c526b:0xcfab9a)
    ambient.intensity=(night?.71:1.37)*(settings.storm?.74:1)+lightning
    view.key.color.setHex(night?0xffac69:0xffdbb4)
    sun.shadow.radius=1+cover*2.6
    sun.shadow.intensity=settings.shadows?1-cover*.53:0
    split.update(camera,eye)
    town.forest?.prepare(camera,eye,delta,settings,sun)
    scene.backgroundNode=settings.sky?town.materials.background:null
    scene.background=settings.sky?null:clear
    r.toneMapping=settings.toneMapping?T.ACESFilmicToneMapping:T.NoToneMapping
    configure()
    if(settings.indirectDraws && !culler) culler=visibility(r,town.root)
    culler?.toggle(settings.indirectDraws)
  }

  function drawMap({delta,camera}){
    const r=renderer
    try {
      actorMaterials.apply(actors,settings.actorLighting)
      counters.effects(true)
      try {lights.drawShadows(r,scene,actors)} finally {counters.effects(false)}
      pipeline.draw(r,scene,camera,delta,culler,town)
    } finally {actorMaterials.restore()}
  }

  function drawHands({camera}){
    view.effects.visible=settings.viewEffects && settings.effects
    if(settings.viewmodel && settings.effects && settings.handLight && view.needed()){
      let n=0
      for(const l of palms) l.intensity=0
      for(let i=fx.motes.children.length-1;i>=0;i--){
        const o=fx.motes.children[i]
        const {from,time,life}=o.userData
        if(!from) continue
        const light=palms[n++]
        light.position.copy(from).applyMatrix4(camera.matrixWorldInverse)
        light.position.y+=.061
        light.color.copy(o.material.color)
        light.intensity=.38*Math.min(1,(1-time/life)*2)
        if(n===palms.length) break
      }
    }else for(const l of palms)l.intensity=0
    view.render(renderer,settings.viewmodel)
  }

  // Draw actual permutations including MRT, skinning and off-screen passes.
  // Call under a loading screen, before the first simulation tick.
  async function warmup(cameras) {
    if(disposed||!town)throw Error('Load a map before warmup')
    const id=revision
    try{
      for(const camera of cameras){
        if(id!==revision)break
        if(!camera?.isCamera)throw TypeError('Expected a camera')
        render(0,camera)
        await renderer.backend.device?.queue.onSubmittedWorkDone()
      }
    }finally{pipeline?.reset()}
  }

  // Exercise the real pass formats, reactive masks and compute dispatches
  // for selected event ages. The game owns its pose and cleanup.
  async function precompile(camera,{times=[0],apply,restore}={}){
    if(disposed||!town)throw Error('Load a map before effect precompile')
    if(!camera?.isCamera||!Array.isArray(times)||!times.length||!times.every(Number.isFinite)||
       typeof apply!=='function'||restore!==undefined&&typeof restore!=='function')
      throw TypeError('Expected a camera, finite sample times and an apply callback')
    const id=revision
    let frames=0
    try{
      for(const t of times){
        if(id!==revision)break
        await apply(t)
        if(id!==revision)break
        render(0,camera)
        await renderer.backend.device?.queue.onSubmittedWorkDone()
        frames++
      }
      return frames
    }finally{
      try{await restore?.()}finally{pipeline?.reset()}
    }
  }

  function splash(options) {
    if(disposed||!settings.water||!settings.riverFlow||!settings.shallowWater)return false
    return town?.materials.wakes?.splash(options)??false
  }

  function gust(options) {
    if(disposed||!settings.fogFlow||!settings.groundMist||!settings.froxelFog||!settings.volumetrics)return false
    return town?.materials.flow?.gust(options)??false
  }

  function dispose() {
    if(disposed) return
    loop?.stop()
    api.feel.dispose()
    disposed=true;revision++
    town?.runtime?.dispose()
    actors.clear();view.dispose()
    game.dispose()
    lights.setMap()
    lights.dispose()
    actorMaterials?.dispose()
    fx.dispose()
    culler?.dispose()
    town?.dispose()
    pipeline?.dispose()
    spare?.dispose()
    split.dispose()
    sun.shadow.dispose()
    counters.dispose()
    pages?.dispose()
    restoreAttachments?.()
    renderer?.dispose()
    town=pipeline=renderer=null
  }
  const api={
    apiVersion:1,settings,loadMap,setQuality,whenReady:()=>Promise.all([atlasRequest,town?.fields?.ready,town?.runtime?.ready()]),warmup,render,resize,dispose,
    materials,surfaces:sceneQueries(()=>town?.queries),resetHistory(){pipeline?.reset()},
    actors:{style:styles.style,outline:game.outline,add(object){actors.add(object);return object},remove(object){styles.style(object,null);game.outline(object,null);actors.remove(object)}},
    viewmodel:view.viewmodel,
    lights:{spawn:lights.spawn,gutter:lights.flame.gutter},
    fx:{...bindings.fx,gust,splash,precompile,volume:lights.volumes.spawn,screen:fx.feedback.screen},
    decals:bindings.decals,
    stats:()=>{
      const {particles,marks,lights:activeLights,simulatedParticles}=fx.usage()
      const streaming=town&&{...town.stream.stats}
      if(town?.materials.bank){
        streaming.atlas=town.materials.bank.width.value
        streaming.done&&=streaming.atlas===settings.atlas
        if(streaming.done)streaming.fullMs=town.atlasTime??=performance.now()-town.started
      }
      if(town?.fields){
        streaming.fieldsReady=town.fields.done
        streaming.fieldsFallback=town.fields.failed
        streaming.done&&=town.fields.done
        if(streaming.done)streaming.fullMs=town.fullMs??=performance.now()-town.started
      }
      return {...counters.data,...(loop?{frame:loop.stats(),view:view.stats()}:{}),...(town?.runtime?{runtime:{...town.runtime.info}}:{}),...(town?{streaming,assembly:{...town.assembly}}:{}),...(town?.forest?{forest:{...town.forest.info}}:{}),...(lights.lampInfo?{lampShadows:{...lights.lampInfo}}:{}),lights:activeLights,particles,simulatedParticles,decals:marks}
    }
  }
  const layer=presentation(api,render)
  api.feel=layer
  api.render=layer.render
  return api
}

export {openMatchPack,prepareMatch,matchBudgets} from './src/match.js'
