import {sceneInput} from '../scene/source.js'
import {markedMoving} from '../scene/motion.js'
import {lightSettings} from './world-settings.js'

const inputOf=({root,camera,shadowMoving,geoOptions,fieldOptions})=>sceneInput(root,{camera,moving:shadowMoving,skipDag:geoOptions?.skip,
  skipField:fieldOptions?.skip,fieldSources:[
    ...(fieldOptions?.sources??[]),...(fieldOptions?.populations??[]).map(p=>p.root)]})

async function cookOf(settings){
  const cookThreads=Number(settings.cookthreads)||undefined
  if(!cookThreads&&settings.cookcache!=='on'&&settings.cookahead==null)return undefined
  const {cookMeshes}=await import('../scene/cook.js')
  let cook=(m,o)=>cookMeshes(m,{...o,threads:cookThreads})
  if(settings.cookahead!=null){const c=cook,ahead=Number(settings.cookahead);cook=(m,o)=>c(m,{...o,ahead})}
  if(settings.cookcache==='on'){
    const {cachedCook,browserStore}=await import('../scene/cook-cache.js')
    const later=settings.geo==='dag'&&settings.dagprogress==='on'
    // A browser may keep nothing, as in a private window or on a full disk.
    // Then it is made again with every visit.
    const store=await browserStore().catch(e=>{console.warn('Cooked meshes cannot be kept between visits: '+(e?.message??e));return null})
    if(store)cook=cachedCook(cook,store,{slice:later?Number(settings.cookslice??4):0})
  }
  return cook
}
// (fieldform: how the field lies and how rays go through it, `fieldForm` in src/scene/gpu-fields.js.)
const fieldSettings=settings=>({fieldAtlas:settings.fieldatlas??null,fieldMB:Number(settings.fieldmb)||256,fieldForm:settings.fieldform??undefined})

// The distance fields that light is traced through, for worldSources() to take
// as `ahead`: they need nothing of a world's pictures, and workers make them
// while the page is at those. null where a world has none, or where its
// clusters have to be cooked from the same input.
export async function worldFields({renderer,scene,root=scene,settings,tier,fieldOptions,...rest}){
  if(settings.gi!=='lumen'||settings.geo==='dag')return null
  const input=inputOf({root,fieldOptions,...rest}),cook=await cookOf(settings)
  const {sceneFields}=await import('../scene/lighting.js')
  return {input,cook,made:await sceneFields({renderer,input,tier,...fieldSettings(settings),cook,...(fieldOptions??{})})}
}

// Snapshot first. Both converters must see the same authored geometry.
// Installation happens here or at a frame boundary for progressive draws.
export async function worldSources({renderer,scene,camera,root=scene,settings,tier,
  sun,fill,finish,shadowPage,shadowMoving,geoOptions,fieldOptions,ahead=null}){
  const {geo,gi}=settings
  const lightOptions=lightSettings(settings)
  let geoHost=null,lumenHost=null,geoLater=null
  const begun=await ahead
  const cook=begun?begun.cook:geo==='dag'||gi==='lumen'?await cookOf(settings):undefined
  const t1=performance.now()
  const input=begun?.input??inputOf({root,camera,shadowMoving,geoOptions,fieldOptions})
  const progressive=geo==='dag'&&settings.dagprogress==='on'
  if(geo==='dag'&&input.dag.length){
    const {geoDag}=await import('../scene/geometry.js')
    const options={renderer,scene,camera,input,tier,small:settings.dagsmall==='on',
      core:settings.dagcore??undefined,prepass:settings.prepass,shadows:!!sun?.castShadow,
      shadowPage:settings.dagshadow!=='off'?shadowPage:null,steadySun:settings.dagsun==='steady',holdSun:settings.dagsun==='hold',shadowSink:Number(settings.dagsink)||0,
      sharedShaders:settings.dagshare==='on',drawOffsets:settings.dagdraws==='offset',
      maxBins:(settings.dagbins!=null)?Number(settings.dagbins):undefined,cook}
    if(progressive){
      const {handOver,compileGroup}=await import('../scene/hand-over.js')
      geoLater=handOver(progress=>geoDag({...options,progress,later:true,slice:Number(settings.dagslice??4)}),
        {compile:settings.dagcompile==='off'?null:host=>host&&compileGroup(renderer,host.dag.group,camera,scene)})
    }else geoHost=await geoDag({...options,...((settings.dagslice!=null)?{slice:Number(settings.dagslice)}:{})})
  }
  // Clusters that follow the screen, for whatever the scene holds now or
  // is given later. What was opened before the scene was built is used on.
  let virtual=null
  if(geo==='virtual'){
    const {virtualGeometry}=await import('../virtual/index.js')
    // What is known to move from the start. Of anything else it is found out when
    // it moves for the first time: then its shadow stays behind for a few frames,
    // until the kept maps of the sun are drawn anew without it. (What sways says
    // more about itself than that.)
    const moving=o=>!!shadowMoving?.(o)||o.userData.sways===undefined&&markedMoving(o)
    virtual=await virtualGeometry({renderer,scene,camera,skip:geoOptions?.virtualSkip,moving,tau:tier.tau,changed:news=>shadowPage?.hear(news)})
    // The picture does not wait: Three draws what is not ready.
    if(settings.dagprogress==='off')await virtual.ready
  }
  const geoMs=performance.now()-t1
  const t2=performance.now()
  if(gi==='lumen'){
    const {sceneLumen}=await import('../scene/lighting.js')
    lumenHost=await sceneLumen({renderer,scene,camera,input,tier,sun,fill,frame:finish.pass,
      ...lightOptions,...fieldSettings(settings),
      cook,...(fieldOptions??{}),made:begun?.made})
  }
  const giMs=performance.now()-t2
  let mergedDraw=null
  if(settings.draw==='merged'&&geo!=='dag'&&geo!=='virtual'){
    const {mergeStatic,cullStatic,depthFirst,bundleStatic,bundlesBeforeGlass}=await import('./merged-draw.js')
    const skip=settings.drawskip?new RegExp(settings.drawskip):null,t=performance.now()
    const accept=o=>!o.userData.noMerge&&!shadowMoving?.(o)&&!(skip&&skip.test(o.name))
    mergedDraw=mergeStatic(scene,{accept,
      shadowLayer:settings.drawshadows==='one'&&sun?.castShadow?30:null,lights:sun?[sun]:[]})
    const pieces=settings.drawcull
    if(pieces&&pieces!=='off'){
      mergedDraw.cull=cullStatic(mergedDraw,{triangles:Number(pieces)||4096,order:settings.drawcullorder!=='off'})
    }
    const depth=settings.drawdepth
    if(depth==='on'||depth==='solid'){
      mergedDraw.depthFirst=depthFirst(mergedDraw,{cutouts:depth!=='solid'})
    }
    const rest=settings.drawrest
    if(rest==='bundle'||rest==='singles'){
      mergedDraw.first=!!bundlesBeforeGlass(renderer)
      mergedDraw.bundle=bundleStatic(scene,{accept:o=>accept(o)&&!(rest==='singles'&&(o.userData.merged||o.userData.shadowOnly)),
        shadowLayer:settings.drawshadows==='one'&&sun?.castShadow?30:null,lights:sun?[sun]:[]})
    }
    mergedDraw.ms=Math.round(performance.now()-t)
  }
  return {input:input.stats,geometry:geoHost,lighting:lumenHost,pending:geoLater,
    merged:mergedDraw,virtual,cook,geoMs,giMs}
}
