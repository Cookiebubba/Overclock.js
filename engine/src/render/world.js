import {movingObject} from '../scene/motion.js'
import {attend} from '../scene/roll-call.js'
import {cameraMeter,copySettings} from './world-settings.js'
import {deviceProfile} from './device-profile.js'
import {geometryFor,sceneTier} from '../scene/tiers.js'
import {worldFields,worldSources} from './world-sources.js'
import {worldLoop} from './world-loop.js'
import {compilePass,guestsReady,recordPass} from './three-adapter.js'
import {preparePipelines} from './prepare.js'
import {attachSamples,withCompileSamples} from './compile-samples.js'
import {displaySettings} from './display.js'
import {worldFinish} from './finish.js'
import {postProfile} from './post.js'
import {detailReport} from './detail.js'
import {closeContact,contactMode} from './contact.js'
import {sharedWind,weatherIn} from './shared-wind.js'

export function worldQuality(device,settings={}){
  const profile=deviceProfile(device,settings.tier||undefined)
  const tier=sceneTier(profile)
  if(settings.tau!=null){
    tier.tau=Number(settings.tau)
    if(!Number.isFinite(tier.tau)||tier.tau<=0)throw RangeError('Invalid cluster error')
  }
  return {profile,tier}
}

export function worldPost(profile,{post,contact,closecontact,aa='fxaa',samples,finish='high',grade,tone,renderfraction=1}){
  if(!['fxaa','temporal','spatial'].includes(aa))throw RangeError('Unknown antialiasing mode '+aa)
  if(aa==='spatial'){
    if(finish!=='high'||Number(renderfraction)!==1)throw RangeError('Spatial samples require the native High finish')
    samples=Number(samples??4)
    if(!Number.isSafeInteger(samples)||samples<1||samples>256)throw RangeError('Expected 1 to 256 spatial samples')
  }else if(samples!=null)throw RangeError('Samples require aa=spatial')
  if(contact!=null&&!['inline','separate','full','compare','reference'].includes(contact))throw RangeError('Unknown contact mode '+contact)
  if(grade!=null&&!['evening','natural'].includes(grade))throw RangeError('Unknown colour grade '+grade)
  const fraction=Number(renderfraction)
  if(!['string','number'].includes(typeof renderfraction)||!(fraction>=.5&&fraction<=1))
    throw RangeError('Use renderfraction between 0.5 and 1')
  return {...postProfile(profile,post),contact:contactMode(profile,contact,post),closecontact:closeContact(closecontact),finish,aa,grade,tone:displaySettings(tone),fraction,...(samples!=null?{samples}:{})}
}

function resolve(settings,tier,lumen){
  const s=copySettings(settings)
  if(s.atmosphere!=null&&s.atmosphere!=='off'&&(s.sky==null||s.sky==='scene'))s.sky='environment'
  if(s.sky==='scene'){
    s.sky=lumen?.sky??'match'
    if(!['match','environment','scaled'].includes(s.sky))throw RangeError('Unknown scene sky '+s.sky)
  }
  s.geo=geometryFor(s.geo,tier)
  if(s.gi==='auto'){
    s.gi=tier.lighting==='field'?'lumen':'default'
    if(s.gi==='lumen'){
      s.gather??='screen'
      if(tier.reflections==='traced')s.reflect??='traced'
    }
  }
  return s
}

function queueSettings(s){
  const pace=Math.max(0,Number(s.pace)|0)
  const mode=s.queuemode??'frames'
  if(!['frames','effects','skip'].includes(mode))throw RangeError('Unknown queue mode '+mode)
  const depth=Math.min(Number(s.framequeue)||(mode==='effects'?2:Infinity),pace||Infinity)
  return {depth,skip:mode==='skip'||!!pace,afterEffects:mode==='effects'&&depth>1&&!pace,
    pacing:s.pacing!=null&&s.pacing!=='off'}
}

// A caller owns its renderer, assets, lights and simulation. The ordinary
// path accepts Three objects. clock() returns the shared {time, hour}, in
// seconds and hours, that the weather follows on every machine. wind: the
// one wind of plants, water and clouds (shared-wind.js). An asset
// loader can also supply already
// prepared draw groups, analytic fields and a bound HDR pass. Both paths
// publish and advance their work at the same point in the frame. prepare:
// nothing is shown before compile() is through, so its first shaders are asked
// for as soon as the light is there, while clouds and water are still made. A
// function is called right before, for a scene that hides what is not all there
// yet: what is not drawn then has its shaders asked for by compile().
// With world-owned water on WebGPU, one such pass runs automatically and
// finishes here. Set prepare:false if render hooks need the returned world.
// onProgress({source,stage,completed,total}) counts startup milestones for
// world and owned water separately. World ready precedes the first draw.
export async function createWorld({renderer,scene,camera,root=scene,sun=null,fill=null,lights=[],toSun=null,
  settings={},quality=worldQuality(renderer.backend.device,settings),geo,lumen,media,air,water,field,impacts,
  shadowMoving,sunCoverage,prepared,skyAir,exposure,clock,wind=null,prepare,update,visibility,effects,overlay,after,paused,onError,onAttach,onProgress}){
  // How long each part took stands in the browser's own timeline.
  let stage=performance.now()
  const passed=name=>{performance.measure('world: '+name,{start:stage});stage=performance.now()}
  const report=(stage,completed)=>onProgress?.({source:'world',stage,completed,total:3})
  report('starting',0)
  const {profile,tier}=quality
  const requestedSky=settings.sky!=null
  const s=resolve(settings,tier,lumen)
  const post=worldPost(profile,s)
  const blend=s.skyblend==null?0:Number(s.skyblend)
  if(s.skyblend!=null&&(!['number','string'].includes(typeof s.skyblend)||!String(s.skyblend).trim()||
    !Number.isInteger(blend)||blend<0||blend>8))throw RangeError('Use skyblend=0 to 8')
  if(blend&&(s.atmosphere==null||s.atmosphere==='off'))throw RangeError('Sky blending needs atmosphere=on')
  if(prepared?.finish&&impacts&&prepared.finish.impacts!==impacts)
    throw Error('Connect impacts when creating the prepared finish')
  const brightness=s.brightness==null?null:Number(s.brightness)
  if(brightness!=null&&(!Number.isFinite(brightness)||brightness<=0))throw RangeError('Invalid brightness')
  const size=s.shadowsize==null?null:Number(s.shadowsize)
  if(size!=null&&(!Number.isSafeInteger(size)||size<1||size>(renderer.backend.device?.limits?.maxTextureDimension2D??8192)))
    throw RangeError('Invalid shadow size')
  if(brightness!=null)renderer.toneMappingExposure=brightness
  if(!media&&s.media&&typeof s.media==='object'){
    const {mediaLayer}=await import('./media-layer.js')
    media=mediaLayer(renderer,s.media)
  }
  // What light is traced through is made beside all that follows.
  if(s.fieldsahead!=null&&!['on','off'].includes(s.fieldsahead))throw RangeError('Use fieldsahead=on or off')
  const ahead=prepared||s.fieldsahead==='off'?null:worldFields({renderer,scene,camera,root,settings:s,tier,shadowMoving,geoOptions:geo,fieldOptions:lumen})
  // (A failure is thrown where it is awaited, below.)
  ahead?.catch(()=>{})
  // Water in plain words, {ground, solids, bodies}, or water that is made
  // already (water/water.js). What of it is data may come with the settings.
  let ownWater=null
  // (Ground alone is enough: water can be poured on it.)
  if(s.water!=='off'&&(water?.bodies||water?.ground||s.water?.bodies)&&!water?.update){
    const {createWater,waterLevel}=await import('../water/water.js')
    water=ownWater=await createWater({renderer,scene,camera,sun,onProgress,quality:waterLevel(tier),...(typeof s.water==='object'?s.water:{}),...water})
  }else if(s.water==='off'||!water?.update)water=null
  if(ownWater)passed('water begun')
  const waterThere=ownWater?.settled()
  // (A failure is thrown where it is awaited, below.)
  waterThere?.catch(()=>{})
  // (So with water that a game made by itself: the world gets ready meanwhile.)
  const madeWater=ownWater?null:water?.settled?.()
  madeWater?.catch(()=>{})
  // (The water's air is its mist, and the water itself for an eye in it.)
  if(water?.air){const other=air;air=other?depth=>water.air(depth,other):water.air}
  media?.shadeSun?.(sun)
  // Clouds in space need the sky's air later. The finish needs their
  // picture now, before its shaders are built.
  const skies=s.atmosphere!=null&&s.atmosphere!=='off'?await import('../lighting/daylight.js'):null
  const asked=skies&&!prepared?.daylight?skies.requestedWeather(s):null
  // One clock and one wind for all that moves. From the start on the wind is
  // the weather's: it turns and freshens for plants and water with the clouds.
  const wanted=weatherIn(asked,wind)
  const cloudy=wanted&&await import('../clouds/three-clouds.js')
  const sky=cloudy?cloudy.cloudRequest(wanted):null
  const saved=sky?.picture&&await import('../clouds/sky-picture.js')
  if(saved)sky.sky=await saved.openSky(sky.picture)
  let beat=0
  const shared=clock??(()=>({time:(sky?.start??0)+beat*(sky?.pace??1)})),moment=()=>shared()?.time??beat
  let daylight=null
  const breeze=wind??(sky?sharedWind({pace:sky.pace||1}):null)
  breeze?.follow(sky?.weather??null,()=>daylight?.clouds?.gale)
  const cloudImage=cloudy&&!prepared&&camera.isPerspectiveCamera?cloudy.cloudPicture(renderer,camera,sky):null
  // Rain clouds leave a sixteenth of the daylight. Unless a game sets
  // its own exposure the camera opens up, as an eye would.
  if(cloudImage&&!exposure)s.expose??='camera'
  if(cloudImage&&water?.memory)water.memory.clouds=()=>cloudImage.cover
  const dullAir=water?.memory&&(await import('../water/mirror-memory.js')).dullAir
  const finish=prepared?.finish??worldFinish({renderer,scene,camera,mode:post.finish,profile:post,media,air,within:water?.below,clouds:cloudImage,field,impacts})
  if(!prepared&&sun?.castShadow&&!sun.shadow.shadowNode){
    // Leave authored dimensions alone. Only promote Three's untouched
    // 512 square default. An explicit size wins even at that resolution.
    const map=sun.shadow.mapSize
    const resolution=size??(map.x===512&&map.y===512?(tier.name==='compact'?1024:2048):null)
    if(resolution!=null)map.set(resolution,resolution)
  }
  // shadowside=front, both: which faces of single-sided things cast
  // (shadow-side.js). Off, like Three, until somebody decides.
  if(s.shadowside!=null&&!['front','both','back'].includes(s.shadowside))throw RangeError('Use shadowside=front, both or back')
  const casting=['front','both'].includes(s.shadowside)?(await import('./shadow-side.js')).castFrom(renderer,s.shadowside):null
  let shadowPage=prepared?.shadowPage??null,coverage=null,bias=null
  const scroll=s.sunscroll
  if(scroll!=null&&!['on','off'].includes(scroll))throw RangeError('Use sunscroll=on or off')
  const refresh=s.sunrefresh
  if(refresh!=null&&!['whole','rolling'].includes(refresh))throw RangeError('Use sunrefresh=whole or rolling')
  const offsets=s.sunbias
  if(offsets!=null&&!['texel','authored'].includes(offsets))throw RangeError('Use sunbias=texel or authored')
  const far=s.sunfar
  if(far!=null&&!['on','off'].includes(far))throw RangeError('Use sunfar=on or off')
  const useFar=far==='on'||(far!=='off'&&!!sunCoverage)
  if(!prepared&&sun?.castShadow&&renderer.shadowMap.enabled&&!sun.shadow.shadowNode){
    if(offsets==='texel'&&sun.isDirectionalLight&&!sun.shadow.biasNode){
      const {sunBias}=await import('./sun-coverage.js')
      bias=sunBias(sun.shadow)
    }
    if(s.sun==='cache'){
      const {StaticShadowPage}=await import('./shadow-cache.js')
      const casts=shadowMoving?o=>movingObject(o)||shadowMoving(o):movingObject
      if(refresh==='rolling'&&sun.isDirectionalLight&&!renderer.reversedDepthBuffer&&renderer.shadowMap.transmitted===false&&!sun.shadow.filterNode){
        const {RollingShadowPage}=await import('./shadow-rolling.js')
        shadowPage=new RollingShadowPage(sun,casts,{eye:camera,depth:()=>finish.pass?.renderTarget?.depthTexture})
      }else shadowPage=new StaticShadowPage(sun,casts,
        {settle:0,scroll:scroll==='on'&&sun.isDirectionalLight&&!renderer.reversedDepthBuffer&&!renderer.shadowMap.transmitted&&!sun.shadow.filterNode})
    }
    if(useFar&&sunCoverage){
      const {sunCoverage:extend}=await import('./sun-coverage.js')
      coverage=extend(sun,sunCoverage,{camera,page:shadowPage,limit:renderer.backend.device?.limits?.maxTextureDimension2D})
    }
    if(coverage||shadowPage)sun.shadow.shadowNode=coverage?.node??shadowPage
  }
  if(shadowPage&&'retain' in shadowPage)shadowPage.retain=s.shadowretain!=='off'
  const restore=s.sunrestore
  if(restore!=null&&!['tiles','whole'].includes(restore))throw RangeError('Use sunrestore=tiles or whole')
  if(shadowPage&&'partly' in shadowPage)shadowPage.partly=restore!=='whole'
  const tiles=s.suntiles
  if(tiles!=null&&!['owed','turns'].includes(tiles))throw RangeError('Use suntiles=owed or turns')
  if(shadowPage&&'turns' in shadowPage)shadowPage.turns=tiles==='turns'
  const walk=s.sunwalk
  if(walk!=null&&!['once','each'].includes(walk))throw RangeError('Use sunwalk=once or each')
  if(shadowPage&&'listed' in shadowPage)shadowPage.listed=walk!=='each'
  const movers=s.sunmovers
  if(movers!=null&&!['rest','each'].includes(movers))throw RangeError('Use sunmovers=rest or each')
  if(shadowPage?.rest)shadowPage.rest.on=movers!=='each'
  if(!prepared&&renderer.backend.device)shadowPage?.askPipelines?.(renderer.backend.device)
  if(s.cloudlayer!=null&&s.cloudlayer!=='off'&&(s.atmosphere==null||s.atmosphere==='off'))
    throw RangeError('A cloud layer needs atmosphere=on')
  if(s.night!=null&&s.night!=='off'&&(s.atmosphere==null||s.atmosphere==='off'))
    throw RangeError('A night sky needs atmosphere=on')
  // The air in which clouds stand lies before the land as well. It takes
  // the place of a fog that knows nothing of the weather.
  if(cloudy&&!saved)s.haze??='on'
  if(s.haze!=null&&s.haze!=='off'&&(s.atmosphere==null||s.atmosphere==='off'))
    throw RangeError('Daylight haze needs atmosphere=on')
  if(s.atmosphere!=null&&s.atmosphere!=='off'){
    const {daylightAir,daylightSky,requestedClouds,requestedHaze}=skies,haze=requestedHaze(s),land=wanted&&(wanted.terrain??lumen?.terrain)
    // Where nobody says from where heights count, the land does.
    const datum=cloudy&&s.haze?.datum==null?cloudy.landLevel(land):haze?.datum??0
    if(haze)haze.datum=datum
    const above=prepared?.daylight?null:daylightAir({settings:s.atmosphere,night:s.night})
    const clouds=wanted?(saved??cloudy).skyClouds({renderer,camera,sun,air:above.air,night:above.night,sunlight:above.options.sunlight,
      datum,request:sky,picture:cloudImage,clock:shared,tier:tier.name,terrain:land}):requestedClouds(s)
    daylight=prepared?.daylight??daylightSky({renderer,scene,camera,sun,fill,toSun,settings:s.atmosphere,blend,night:s.night,aerial:skyAir,haze,clouds,above})
    daylight.update(s.fixedclock==='on'?0:performance.now())
  }
  passed('sky and finish')
  report('sky and finish',1)
  const sources=prepared??await worldSources({renderer,scene,camera,root,settings:s,tier,sun,fill,finish,shadowPage,shadowMoving,
    geoOptions:geo,fieldOptions:lumen,ahead})
  passed('light')
  report('light',2)
  // Who is in the scene and what has moved is found out once a picture (scene/roll-call.js).
  if(s.rollcall!=null&&!['on','off'].includes(s.rollcall))throw RangeError('Use rollcall=on or off')
  const roll=s.rollcall==='off'?null:attend(scene)
  const {lighting,pending,merged}=sources
  // (Where the ground gives way to water light gets in.)
  water?.dug?.((box,change)=>{lighting?.ground?.(box,change);shadowPage?.invalidate()})
  await media?.connect?.({camera,sun,fill,light:lighting?.light})
  const initialExposure=renderer.toneMappingExposure
  const meter=cameraMeter(s.expose)?
    await (await import('./exposure.js')).cameraExposure(renderer,finish.pass,s.expose,!!finish.balance,cloudImage?.meters?()=>cloudImage.source:null):null
  // Those of the picture have the longest way of all.
  let early=null
  const automatic=prepare===undefined&&ownWater&&!prepared&&renderer.backend.isWebGPUBackend&&
    renderer.backend.device?.createRenderPipelineAsync&&renderer.backend.pipelineUtils?.createRenderPipeline
  if(automatic||prepare){
    if(typeof prepare==='function')prepare()
    early=compile({shadows:true,rounds:1})
    // A failure is thrown below, or in the caller's compile for explicit prepare.
    early.catch(()=>{})
    passed('shaders asked for')
  }
  // The shaders of the clouds were built while everything else was.
  if(!prepared&&daylight?.clouds?.ready){
    await daylight.clouds.ready
    passed('clouds waited for')
    daylight.update(s.fixedclock==='on'?0:performance.now(),true)
  }
  // (Of the mountains that stand in them the water mirrors nothing.)
  if(water&&daylight?.clouds?.cloudAt)water.clouds??=daylight.clouds.cloudAt
  let geometry=sources.geometry,waiting=!!pending,rained=false
  const loop=worldLoop({renderer,finish,measure:meter?.submit,overlay,paused,onError,...queueSettings(s),
    update(now,id,frame){
      if(waiting){
        if(pending.phase==='failed')throw pending.error
        if(pending.phase==='ready'){
          const host=pending.take()
          if(host){host.attach();geometry=host}
          waiting=false
          onAttach?.(host,now,id)
        }
      }
      beat=frame.time
      update?.(now,id,frame)
      daylight?.update(frame.fixed?frame.time*1000:now,frame.fixed&&frame.shotStart)
      bias?.update()
      coverage?.update()
      camera.parent?.updateWorldMatrix(true,false)
      camera.updateMatrixWorld()
    },
    visibility,
    firstPass:()=>attachSamples(scene,true),
    lighting(frame,cut){
      if(cut){lighting?.resetHistory?.();media?.resetHistory?.()}
      lighting?.step(lights)
      // A fixed base replaces the project's exposure, including changes
      // made in update(). Requested adaptation can still act on that base.
      if(meter)renderer.toneMappingExposure=(brightness??exposure?.()??initialExposure)*meter.step(frame.delta??0,cut)
      else if(lighting&&(exposure||s.expose!=null&&s.expose!=='off'))
        renderer.toneMappingExposure=(brightness??exposure?.()??initialExposure)*lighting.gain
      else if(brightness!=null)renderer.toneMappingExposure=brightness
      // A paired capture can replay the exact exposure chosen for
      // the other image, while still running the meter on both.
      if(frame.fixed&&frame.exposure!=null){
        if(!Number.isFinite(frame.exposure)||frame.exposure<=0)throw RangeError('Invalid fixed exposure')
        renderer.toneMappingExposure=frame.exposure
      }
      if(finish.balance){
        const cool=meter&&frame.fixed&&frame.cool!=null?frame.cool:meter?.cool
        if(cool!=null&&(!Number.isFinite(cool)||cool<0||cool>1))throw RangeError('Invalid cool fraction')
        finish.balance.update(lighting?.skyWhite,renderer.toneMappingExposure,cool)
      }
      geometry?.tick()
    },
    effects(frame){
      if(water&&breeze)water.blow?.(breeze.at(moment()))
      // (A game can also make it rain on the water by itself.)
      const e=camera.matrixWorld.elements,wet=water&&daylight?.clouds?.rainAt?.({x:e[12],z:e[14]})||0
      if(wet||rained)water.rain=wet
      // (What the water mirrors of far land after a cut has no mist yet.)
      if(water?.memory?.dull&&dullAir)water.memory.dull.value=dullAir(daylight?.clouds?.overhead?.murk??0,wet)*.001
      rained=wet>0
      water?.update(water.clock?.()??frame.time)
      effects?.(frame)
      media?.draw?.()
    },
    after(id,now,frame){
      if(!prepared&&id===2&&shadowPage)shadowPage.enabled=true
      after?.(id,now,frame)
    }
  })
  function effective(gi=lighting?.stats()){
    const traced=gi?.traced,post=finish.stats()
    return {geo:geometry?'dag':sources.virtual?.world?'virtual':merged?'merged':sources.draw??'default',
      prepass:geometry?.depth?.stats.draws?geometry.depth.stats.mode:null,
      expose:meter?'camera':gi?.expose?'field':'off',
      skyblend:daylight?.blend??0,
      night:daylight?.night?'on':null,
      atmosphere:daylight?'physical':null,haze:daylight?.haze&&scene.fogNode===daylight.haze?'physical':null,cloudlayer:daylight?.clouds?'on':daylight?.setWeather?'dome':null,
      gi:lighting?'lumen':sources.fallback??'default',sky:gi?.sky??null,
      gather:lighting?.gather&&lighting.gathering?s.gather??null:null,
      reflect:traced?'traced':sources.reflection??null,tier:tier.name,tau:geometry?tier.tau:sources.virtual?.world?.stats().tau??null,
      finish:post.mode,aa:post.aa,grade:post.colourGrade??null,tone:post.curve??null,renderfraction:post.renderFraction??1,
      impacts:post.impacts?.draws?'gpu':null,effectframe:post.impacts?.game?.draws?'on':null,
      closecontact:post.closecontact??null,
      contact:post.contact==='gtao'?'separate':post.contact??null,bloom:post.bloom??null,
      shadowsize:sun?.castShadow&&renderer.shadowMap.enabled?sun.shadow.mapSize.toArray():null,
      sunscroll:shadowPage?.scroll&&shadowPage.enabled&&!shadowPage.disabled?'on':'off',
      sunfar:coverage?.size??null,sunbias:sun?.castShadow&&renderer.shadowMap.enabled?(bias?'texel':'authored'):null,
      sun:shadowPage?.enabled&&!shadowPage.disabled?'cache':sun?.castShadow&&renderer.shadowMap.enabled?'dynamic':null}
  }
  function stats(){
    const gi=lighting?.stats()??null,active=effective(gi),omitted={},frame=loop.stats()
    if(s.geo==='dag'&&!geometry&&!sources.clusters)omitted.geo=waiting?'Cooking clusters':'No eligible cluster draw'
    if(s.skyblend!=null&&active.skyblend!==blend)omitted.skyblend='The active sky filter cannot blend the requested frames'
    if(s.night!=null&&s.night!=='off'&&!active.night)omitted.night='Prepared sky does not include night lighting'
    if(s.haze!=null&&s.haze!=='off'&&!active.haze)omitted.haze='Prepared daylight or active scene fog does not use daylight haze'
    if(s.draw==='merged'&&!merged)omitted.draw='Cluster drawing selected'
    if(s.gi==='lumen'&&!lighting)omitted.gi='Field lighting unavailable'
    const rejected=sources.input?.lightingOnlyRejected
    if(lighting&&rejected?.length)
      omitted.fieldSources='Rejected '+rejected.length+' lighting sources. See input.lightingOnlyRejected'
    if(s.gather&&s.gather!=='off'&&!active.gather)omitted.gather=gi?.fallback??'No active gather'
    if(s.reflect==='traced'&&!gi?.traced)omitted.reflect='No active traced mirror'
    if(post.fraction!==active.renderfraction)
      omitted.renderfraction='A smaller scene needs temporal AA, a perspective camera and a compatible High finish'
    if(s.contact&&s.contact!==active.contact)omitted.contact=active.finish==='raw'?'No contact on the raw image':'Requested contact pass unavailable'
    if((post.closecontact||active.closecontact)&&['radius','reach','strength'].some(k=>post.closecontact?.[k]!==active.closecontact?.[k]))
      omitted.closecontact=active.finish==='raw'?'No contact on the raw image':'The prepared finish uses other close contact settings'
    if(s.post==='paired'&&active.bloom!=='paired')omitted.post='Paired bloom requires a compatible High finish'
    if(s.grade&&s.grade!==active.grade)omitted.grade=active.finish==='raw'?'No grade on the raw image':'The prepared finish uses another grade'
    if(post.tone&&(active.finish==='raw'||post.tone.curve!==active.tone||
      Object.keys({...post.tone,...frame.finish?.tone}).some(k=>k!=='curve'&&frame.finish?.tone?.[k]!==post.tone[k])))
      omitted.tone=active.finish==='raw'?'Raw finish uses the application curve':'The prepared finish uses other display settings'
    if(post.tone?.shadeBalance&&!omitted.tone){
      if(!meter)omitted.shadeBalance='Shade balance requires camera exposure'
      else if(!frame.finish?.shadeBalance?.up)omitted.shadeBalance='No environment irradiance received for shade balance'
    }
    if(s.aa&&s.aa!==active.aa)omitted.aa=active.finish==='raw'?'No AA on the raw image':'Temporal AA needs a perspective camera and the High finish'
    if(post.samples&&frame.finish?.spatial?.samples!==post.samples)omitted.samples='Spatial resolver unavailable'
    if(size!=null&&!active.shadowsize?.every(x=>x===size))
      omitted.shadowsize=active.shadowsize?'A prepared shadow uses another size':'No active sun shadow'
    if(scroll==='on'&&active.sunscroll!=='on')omitted.sunscroll='Needs an engine-managed directional cache with ordinary depth and opaque shadows'
    if(offsets&&offsets!==active.sunbias)omitted.sunbias='No compatible directional shadow'
    if(useFar&&!coverage)omitted.sunfar=sunCoverage?'No compatible sun shadow':'No sun coverage supplied'
    if(s.sun==='cache'&&active.sun!=='cache')omitted.sun='No active cached shadow page'
    const absent=(keys,reason)=>{
      for(const key of keys)if(Object.hasOwn(s,key))omitted[key]??=reason
    }
    if(!shadowPage||active.sun!=='cache')absent(['shadowretain'],'No active cached shadow page')
    if(!geometry&&!sources.clusters){
      absent(['dagshare','dagdraws','dagsmall','dagbins','dagcore','dagsun','dagshadow','dagsink','prepass','dagcompile','dagslice'],'No active cluster draw')
      if(active.tau==null)absent(['tau'],'No active cluster draw')
    }
    if(geometry&&s.prepass&&s.prepass!=='off'&&!active.prepass)omitted.prepass='No eligible cluster depth draws'
    if(!gi&&s.expose&&s.expose!=='off'&&!meter)omitted.expose='No active field lighting'
    if(!gi)absent(['follow','probes','volume','fieldatlas','fieldmb','fieldform'],'No active field lighting')
    // Daylight chooses a default for field lighting even in a scene without it.
    if(requestedSky){
      if(!gi)omitted.sky='No active field lighting'
      else if(s.sky==='match'&&gi.sky!=='match')omitted.sky='No matching hemisphere light'
      else if(s.sky==='environment'&&gi.sky!=='environment')omitted.sky=gi.skyFallback??'No environment sky in the field'
    }
    if(gi&&!gi.meshes)absent(['fieldatlas','fieldmb'],'No mesh fields')
    if(!merged)absent(['drawshadows','drawcull','drawcullorder','drawdepth','drawrest','drawskip'],'No merged draw')
    if(s.queuemode&&s.queuemode!==loop.queueMode)omitted.queuemode='The pacing cap or single frame queue takes precedence'
    if(media?.plan?.cast&&!sun)omitted.mediacast='No sun to shadow'
    const detail=detailReport(renderer)
    if(detail?.unavailable.length)omitted.detail='Unavailable detail controls '+detail.unavailable.join(', ')
    return {input:sources.input,effective:active,omitted,detail,frame,media:media?.stats?.()??null,water:water?.stats?.()??null,geo:geometry?.stats()??(sources.virtual?{...sources.virtual.report(),...sources.virtual.world?.stats()}:null),gi,
      exposure:meter?.stats()??null,daylight:daylight?.stats()??null,sunCoverage:coverage?.stats()??null,sunBias:bias?.stats()??null,
      shadowPage:shadowPage?{...shadowPage.stats(),disabled:shadowPage.disabled}:null}
  }
  function resetHistory(){
    shadowPage?.invalidate(true)
    meter?.reset()
    finish.resetHistory?.()
    lighting?.resetHistory?.()
    media?.resetHistory?.()
    cloudImage?.reset()
  }
  // Opt in while covered, before showing the first frame. All pipelines of
  // the picture are asked for together and made side by side, those of what
  // follows the scene pass too (whole=false: the scene pass alone). A shader
  // left out here is made when the first frame comes to it, one after the
  // other, and the card does nothing else meanwhile. More may arrive during
  // the wait, as the clusters of a forest do, so what is new is asked for
  // again until there is nothing. No history, exposure or frame counter
  // keeps anything of it.
  async function compile({shadows=false,whole=true,rounds=whole?4:1}={}){
    // What was asked for while the world was being made comes first.
    const first=early
    let all=await first
    if(first){all.early=all.count;early=null}
    const made=await withCompileSamples(scene,async()=>{
      if(!shadows)return compilePass(renderer,finish.pass)
      const draw=whole?()=>finish.render({delta:0}):undefined
      try{
        for(let round=0;round<rounds;round++){
          const result=await preparePipelines(renderer,()=>recordPass(renderer,finish.pass,draw),{scene})
          if(!result)throw Error('Shadow preparation needs WebGPU pipeline support')
          if(!all)all={...result,rounds:1}
          else{
            for(const key of ['count','collectMs','waitMs'])all[key]+=result[key]
            for(const [name,n] of Object.entries(result.counts))all.counts[name]=(all.counts[name]??0)+n
            all.rounds++
          }
          if(!result.count)break
        }
        return all
      }finally{if(whole)resetHistory();else shadowPage?.invalidate(true)}
    })
    await guestsReady(renderer)
    return made
  }
  const stop=()=>{pending?.cancel();loop.stop()}
  const world={loop,finish,lighting,meter,daylight,media,water,shadowPage,coverage,pending,merged,cook:sources.cook,setWeather:daylight?.setWeather,setClimate:daylight?.clouds?.setClimate??null,setCloudQuality:daylight?.clouds?.setQuality??null,placeWeather:daylight?.clouds?.placeWeather??null,
    // The sky as a file, see sky-file.js.
    saveSky:daylight?.clouds?.hold?async options=>(await import('../clouds/sky-file.js')).saveSky({renderer,daylight,clouds:daylight.clouds},options):null,
    liftWeather:daylight?.clouds?.liftWeather??null,weatherAt:daylight?.clouds?.weatherAt??null,weatherSystems:daylight?.clouds?.weatherSystems??null,weather:daylight?.clouds?.weather??null,wind:breeze,cloudAt:daylight?.clouds?.cloudAt??null,rainAt:daylight?.clouds?.rainAt??null,wetAt:daylight?.clouds?.wetAt??null,windAt:daylight?.clouds?.windAt??null,get breeze(){return daylight?.clouds?.sway??null},lightning:daylight?.clouds?.lightning??null,
    geoMs:sources.geoMs,giMs:sources.giMs,get geometry(){return geometry},get waiting(){return waiting},
    // Something that casts a shadow has changed. What that can be told:
    // changes.js, and StaticShadowPage.hear for what a kept map knows besides.
    effective,stats,invalidate:news=>shadowPage?.hear(news),
    resetHistory,compile,
    start:()=>loop.start(),stop,dispose(){
      stop()
      roll?.dispose()
      meter?.dispose()
      daylight?.dispose()
      cloudImage?.dispose()
      media?.dispose?.()
      sources.virtual?.dispose()
      ownWater?.dispose()
      bias?.dispose()
      casting?.()
      if(!prepared){
        finish.dispose?.()
        if((coverage||shadowPage)&&sun.shadow.shadowNode===(coverage?.node??shadowPage))delete sun.shadow.shadowNode
        coverage?.dispose()
        shadowPage?.dispose()
      }
    }}
  try{
    await madeWater
    await waterThere
    if(ownWater)passed('water waited for')
    if(automatic){await early;early=null;passed('shaders waited for')}
    report('ready',3)
    return world
  }catch(error){
    if(early)await early.catch(()=>{})
    world.dispose()
    throw error
  }
}
