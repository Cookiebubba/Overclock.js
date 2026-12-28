import {Color,Scene,Vector3} from "../../node_modules/three/build/three.webgpu.js"
import {Fn,If,cubeTexture,mix,positionWorldDirection,smoothstep,uniform} from "../../node_modules/three/build/three.tsl.js"
import {perRender} from '../render/per-render.js'
import {hazeShadows} from './haze-shadows.js'
import {daylightHaze,hazeSettings} from './haze.js'
import {cloudLayer} from './cloud-layer.js'
import {cloudSettings} from './weather.js'
import {skyProbe} from '../render/sky-probe.js'
import {sunGrid,sunLag} from '../render/sun-grid.js'
import {atmosphereTables,earth,skyCeiling} from './scattering.js'
import {skyKey,moonWeight,beam} from './moon.js'
import {starLight} from './star-light.js'
import {nightSettings,nightSky,nightWeight} from './night.js'
import {inner,outer,skyLighting} from './sky-radiance.js'
import {sunLight,sunRise} from './sun-light.js'

export function daylightSettings(settings){
  if(settings==='on')settings={}
  if(!settings||typeof settings!=='object'||Array.isArray(settings))
    throw RangeError('Use atmosphere=on, off or daylight settings')
  const {sunlight=5,aerosol=1,aureole=0,ground=[.12,.12,.12],disc=true,stagger=true}=settings
  if(!Number.isFinite(sunlight)||sunlight<0||sunlight>100||typeof disc!=='boolean'||typeof stagger!=='boolean')
    throw RangeError('Invalid daylight settings')
  for(const key of Object.keys(settings))
    if(!['sunlight','aerosol','aureole','ground','disc','stagger'].includes(key))throw RangeError('Unknown daylight setting '+key)
  return {sunlight,aerosol,aureole,ground,disc,stagger}
}

// The page adapters accept the same plain request as a project, with
// optional numeric coverage and X,Z offset when supplied as query text.
export function requestedClouds(s){
  if(s.cloudlayer!=='on'&&s.cloudlayer!=='dome')return s.cloudlayer
  const input={}
  if(s.clouds!=null)input.coverage=Number(s.clouds)
  if(s.cloudoffset!=null){
    const parts=String(s.cloudoffset).split(',')
    if(parts.some(v=>!v.trim()))throw RangeError('Use cloudoffset=x,z in metres')
    input.offset=parts.map(Number)
  }
  return input
}

// Clouds in space unless the older dome is asked for by name or by its
// own settings. A page names the weather and how much of it.
export function requestedWeather(s){
  const v=s.cloudlayer
  // skypicture=sunset.hdr shows a saved sky, skyturn=90 turned by degrees,
  // skysun=1 with the full light of its sun on the land.
  if(s.skypicture!=null&&v!=='off')return {picture:s.skypicture,...(s.skyturn!=null&&{turn:Number(s.skyturn)}),...(s.skysun!=null&&{sun:Number(s.skysun)}),...(s.raindrops!=null&&{raindrops:s.raindrops}),...(s.cloudquality!=null&&{quality:s.cloudquality})}
  if(v==null||v==='off'||v==='dome'||typeof v==='object'&&['coverage','depth','offset'].some(k=>Object.hasOwn(v,k)))return null
  if(typeof v==='object')return v
  const input={kind:s.weather??(v==='on'?'fair':v)}
  // The earlier page switch counted cover from 0 to 1, about a third
  // being an ordinary fair day.
  const cover=s.cover??(s.clouds!=null?Number(s.clouds)/.34:null)
  if(cover!=null)input.cover=Math.min(2,Number(cover))
  for(const [key,name] of [['weatherseed','seed'],['weatherpace','pace'],['weathertime','start']])if(s[key]!=null)input[name]=Number(s[key])
  if(s.wind!=null)input.wind=String(s.wind).split(',').map(Number)
  // weatherset=cap:.6,murk:.1 changes any numbers of that weather.
  if(s.weatherset!=null)for(const v of String(s.weatherset).split(',')){const [name,number]=v.split(':');input[name]=Number(number)}
  // climate=storms:2,lightning:3 turns the dials of the whole world.
  if(s.climate!=null)input.climate=Object.fromEntries(String(s.climate).split(',').map(v=>v.split(':')).map(([k,v])=>[k,Number(v)]))
  if(s.cloudquality!=null)input.quality=s.cloudquality
  if(s.lightning!=null)input.lightning=s.lightning
  if(s.raindrops!=null)input.raindrops=s.raindrops
  // cloudstill=on draws the sky once, cloudstill=600 every ten minutes.
  if(s.cloudstill!=null)input.still=s.cloudstill
  // forecast=storm:600:900,clear:4000 names a weather, when it begins and
  // how many seconds the change takes. A fourth word may be "everywhere".
  // weatherplace=storm:20000:-15000:12000 puts one over a part of the land:
  // where, how wide, when it begins, how long it takes to come and lasts.
  // For a storm also which sort (giant, line ...) and a number for its look.
  if(s.weatherplace!=null)input.places=String(s.weatherplace).split(',').map(v=>{
    const [weather,x,z,radius=20000,from=0,over=600,lasts=3600,build,look]=v.split(':'),[a,b,r,f,o,l]=[x,z,radius,from,over,lasts].map(Number)
    return {weather,at:[a,b],radius:r,from:f,over:o,lasts:l,...(build&&{build}),...(look&&{look:Number(look)})}
  })
  if(s.forecast!=null)input.forecast=String(s.forecast).split(',').map(v=>{
    const [weather,at,over=600,from]=v.split(':')
    return {weather,at:Number(at),over:Number(over),...(from?{from}:{})}
  })
  return input
}

// Page adjustments use the scene's profile as a base. Only read the
// adjustments when the project actually requested physical haze.
export function requestedHaze(s){
  const input=hazeSettings(s.haze)
  if(!input)return null
  if(s.mist!=null)input.mist=String(s.mist).trim()===''?NaN:Number(s.mist)
  if(s.mistheight!=null)input.height=Number(s.mistheight)
  if(s.hazefilter!=null)input.filter=s.hazefilter
  if(s.hazeshadows!=null){
    if(!['on','off'].includes(s.hazeshadows))throw RangeError('Use hazeshadows=on or off')
    input.shadows=s.hazeshadows==='on'
  }
  return hazeSettings(input)
}

// The air above a scene and its night, for everything that needs them.
export function daylightAir({settings,night:input}){
  const options=daylightSettings(settings),air=atmosphereTables(options)
  return {options,air,night:nightSky(air,nightSettings(input))}
}

// The sun of a saved sky stands still. Whoever moves "toSun" through a day
// finds it back in its place, and the light turns there on the grid of its
// own shadow.
export function pictureSun({sun,toSun,key,solar}){
  const from=new Vector3(),to=new Vector3(),aim=new Vector3().fromArray(key),names=['x','y','z']
  let grid=null,reach=0
  if(toSun)names.forEach((name,i)=>Object.defineProperty(toSun,name,{configurable:true,enumerable:true,get:()=>solar[i],set(){}}))
  return {
    update(){
      const far=sun.getWorldPosition(from).distanceTo(sun.target.getWorldPosition(to))
      if(from.sub(to).normalize().distanceToSquared(aim)<1e-10)return
      if(Math.abs(far-reach)>.01*reach){reach=far;grid=sunGrid(sun,{distance:far,depthStep:far/4})}
      grid(to,aim)
    },
    dispose(){if(toSun)names.forEach((name,i)=>Object.defineProperty(toSun,name,{configurable:true,enumerable:true,writable:true,value:solar[i]}))}
  }
}

// The visible sky and the disc-free cube use the same radiance. Only
// the visible sky interpolates between complete cloud captures.
// The directional light supplies direct irradiance once. Only the visible
// sky adds the small bright solar disc, capped for the HDR bloom pass.
export function daylightSky({renderer,scene,camera,sun,fill,toSun,settings,aerial,clouds,haze,night:input,blend=0,above=daylightAir({settings,night:input})}){
  if(aerial!=null&&typeof aerial!=='function')throw TypeError('Sky air must be a node builder')
  if(!sun?.isDirectionalLight)throw TypeError('Physical daylight needs a directional sun')
  // Clouds in space come ready made. Anything else asks for the dome. A
  // saved sky is "whole": sun, moon, stars and haze are in it, and nothing
  // stands between it and the land.
  const {options,air,night}=above,space=clouds?.ready?clouds:null,whole=!!space?.whole,request=whole?null:space?{}:cloudSettings(clouds)
  const {sunlight,disc,stagger}=options
  const profile=hazeSettings(haze)
  const moon=night?.settings.moon
  if(moon&&!toSun?.isVector3)throw RangeError('A full moon needs the direction to the sun')
  const shade=profile&&hazeShadows({renderer,camera,sun,clouds:request,profile})
  const owned=new Set(),own=t=>{owned.add(t);return t}
  const stars=night?.settings.stars&&(whole?null:starLight(own,air,night.settings.stars,sunlight))
  // The altitude of the snapshot stays constant while its strips build.
  const altitude=uniform(0),eye=new Vector3()
  const height=p=>Math.min(skyCeiling,Math.max(0,(p.y-(profile?.datum??0))*.001))
  const atEye=p=>{altitude.value=height(p)}
  const {light,glow}=skyLighting(own,air,night,!!request,altitude)
  const layer=space??(request&&cloudLayer({renderer,camera,sun,own,settings:request,light,air,night,altitude,atEye}))
  const probe=skyProbe(renderer,{stagger,blend})
  const source=new Scene()
  const key=uniform(new Vector3())
  const view=positionWorldDirection
  const solar=uniform(new Vector3()),previous=uniform(new Vector3())
  let strength=1
  function sample(dome,source,dir=view){
    const cosine=dir.dot(source).clamp(-1,1)
    let rgb=dome?dome.rgb:light(dir.y,source.y,cosine)
    if(whole)return rgb.mul(sunlight)
    if(dome&&glow)rgb=rgb.add(glow(dir.y,source.y,cosine,dome.a))
    const radiance=rgb.mul(sunlight)
    return aerial?aerial(dir,radiance):radiance
  }
  source.backgroundNode=Fn(()=>sample(layer?.sample(view,true),key))()

  function clearSky(dir=view){
    const cube=cubeTexture(probe.texture,dir).level(0).rgb
    if(!air.aureole)return cube
    // A clear sky uses the filtered cube directly. Recompute only the
    // neighbourhood of the current and captured discs, covering both
    // endpoints of a transition while the filter catches up.
    const near=v=>moon?dir.dot(v).abs():dir.dot(v)
    const angle=near(solar).max(near(key)).max(near(previous)).toVar()
    const result=cube.toVar()
    If(angle.greaterThan(outer),()=>{
      result.assign(mix(result,sample(null,solar,dir),smoothstep(outer,inner,angle)))
    })
    return result
  }

  const original={
    environment:scene.environment,node:scene.environmentNode,rotation:scene.environmentRotation.clone(),
    intensity:scene.environmentIntensity,background:scene.backgroundNode,brightness:scene.backgroundIntensity,
    fog:scene.fogNode,color:sun.color.clone(),power:sun.intensity,fill:fill?.intensity
  }
  const toward=new Vector3(),actual=new Vector3(),target=new Vector3(),transmission=new Color()
  const discColour=uniform(new Vector3()),direction=perRender(new Vector3())
  const path=profile&&daylightHaze(air,sunlight,direction,profile,shade,night)
  if(path){
    scene.fogNode=path.node
    if(space&&'air' in space)space.air=path.before
  }
  // All that a camera sees of the sky in a direction: the air and the
  // clouds, the stars, and the sun or the moon with so much light.
  function everything(dome,dir=view,glare=disc&&discColour){
    let sky=dome?sample(dome,solar,dir):clearSky(dir)
    if(whole)return sky
    const r=earth.sunRadius
    const mask=(disc||glare)&&smoothstep(r*.85,r*1.15,dir.sub(direction).length()).oneMinus()
    if(stars){
      const points=stars.sample(dir,dome?dome.a:1)
      sky=sky.add(moon&&disc?points.mul(mask.oneMinus()):points)
    }
    if(!glare)return sky
    return sky.add(glare.mul(dome?mask.mul(dome.a):mask))
  }
  let background,last=-Infinity,dirty=true,pending=false
  // Whatever shades the sun has already begun with this light.
  const bare=sunLight(sun),alone=!sun.colorNode
  if(alone)sun.colorNode=bare
  const fixed=whole?pictureSun({sun,toSun,...space.lamp}):null
  function update(now,cut=false){
    fixed?.update()
    sun.getWorldPosition(actual)
    sun.target.getWorldPosition(target)
    actual.sub(target).normalize()
    if(!actual.lengthSq())throw RangeError('Physical daylight needs a sun direction')
    if(whole){
      direction.value.fromArray(space.lamp.key)
      toward.fromArray(space.lamp.solar)
    }else if(moon){
      skyKey(toSun,moon,direction.value)
      if(direction.value.distanceTo(actual)>sunLag(sun)+1e-4)
        throw RangeError('The directional light must follow skyKey(toSun,moon,out)')
      toward.copy(toSun).normalize()
    }else{
      toward.copy(actual)
      direction.value.copy(toward)
    }
    const visible=whole?space.lamp.light:beam(air,moon,0,toward.y)
    const peak=Math.max(...visible)
    transmission.fromArray(visible)
    sun.color.copy(transmission)
    if(peak>0)sun.color.multiplyScalar(1/peak)
    sun.intensity=peak*sunlight
    // A saved sky keeps the light of its own sun.
    if(!whole)sunRise(sun,h=>beam(air,moon,h,toward.y).map(v=>v*sunlight),profile?.datum??0)
    solar.value.copy(toward)
    stars?.update(toward)
    // The clouds of a saved sky throw no shadows into the air. It has as
    // much of the sunlight as the land.
    const clear=whole?Math.max(...beam(air,moon,0,toward.y)):0
    path?.update(toward.y,clear>0?{...space.overhead,sun:Math.min(1,peak/clear)}:space?.overhead)
    discColour.value.fromArray(visible).multiplyScalar(Math.min(64,sunlight*12))
    if(fill)fill.intensity=0
    if(cut)last=now
    const published=!cut&&probe.step()
    if(published)previous.value.copy(key.value)
    if(layer){
      if(space){
        camera.getWorldPosition(eye)
        atEye(eye)
      }
      if(space?layer.update(now,toward,cut):layer.update(now,toward,dirty,cut))pending=true
      dirty=false
    }else{
      camera?.getWorldPosition(eye)
      pending=dirty||toward.distanceToSquared(key.value)>1e-12||Math.abs(height(eye)-altitude.value)>(cut?0:.004)
    }
    shade?.update(path.thins)
    if(cut&&probe.busy)pending=true
    // In a film of a fast day the light of the scene may not be frames late.
    const once=cut||!!space?.swift
    if(pending&&(once||!published&&!probe.busy&&(layer||now-last>=320))){
      if(!layer)atEye(eye)
      key.value.copy(layer?layer.published:toward)
      // After a cut the light must fit the first picture: all of it at once.
      probe.capture(source,once,space?.brightness?.[1])
      if(!probe.busy)previous.value.copy(key.value)
      last=now
      dirty=pending=false
    }
    background??=Fn(()=>everything(layer?.sample(view).toVar()))()
    scene.backgroundNode=background
    scene.backgroundIntensity=1
    // Clouds may have a light of their own for land far away.
    scene.environmentNode=space?.surroundings?.(probe.texture)??null
    scene.environment=probe.texture
    // That picture is old when it is seen: clouds are painted piece by piece,
    // then filtered and blended in. Where a day runs in minutes the land
    // would glow under a dark sky. So its strength is that of the sky in this
    // frame, and only its colours come after. Less than half a percent is not
    // worth telling every material.
    const bright=space?.brightness?.[0],then=probe.texture.userData.light
    const due=bright>0&&then>0?Math.max(1/64,Math.min(64,bright/then)):1
    if(Math.abs(due-1)<1e-6||Math.abs(due/strength-1)>.004){
      strength=due
      if(bright>0)space.strength=due
    }
    scene.environmentIntensity=strength
    scene.environmentRotation.set(0,0,0)
  }
  function dispose(){
    fixed?.dispose()
    if(path&&scene.fogNode===path.node)scene.fogNode=original.fog
    if(scene.backgroundNode===background){
      scene.backgroundNode=original.background
      scene.backgroundIntensity=original.brightness
    }
    if(scene.environment===probe.texture){
      scene.environment=original.environment
      scene.environmentNode=original.node
      scene.environmentIntensity=original.intensity
      scene.environmentRotation.copy(original.rotation)
    }
    sun.color.copy(original.color)
    sun.intensity=original.power
    sunRise(sun)
    if(alone&&sun.colorNode===bare)sun.colorNode=null
    if(fill)fill.intensity=original.fill
    shade?.dispose()
    layer?.dispose()
    probe.dispose()
    for(const t of owned)t.dispose()
  }
  return {update,dispose,everything,
    // Where the light of the scene comes from, and how much of it a surface
    // gets that faces it above the clouds.
    get key(){return {direction:direction.value.toArray(),light:[sun.color.r,sun.color.g,sun.color.b].map(v=>v*sun.intensity)}},
    blend:probe.blend,night:night?.settings,haze:path?.node,setWeather:layer?.setWeather,clouds:space,invalidate(){dirty=true},stats:()=>({sunlight,disc,altitude:altitude.value*1000,aerial:!!aerial,
    night:night&&{...night.settings,points:stars?.count??0,weight:nightWeight(toward.y),ambient:night.ambient},
    haze:profile&&{...profile,columns:shade?.stats()??null,replacesFog:!!(original.fog||scene.fog),active:scene.fogNode===path.node},clouds:layer?.stats()??false,fillSuppressed:!!fill,aerosol:options.aerosol,aureole:air.aureole,ground:air.ground,
    direction:toward.toArray(),key:direction.value.toArray(),lunar:moon?moonWeight(toward.y):0,transmission:transmission.toArray(),
    capture:key.value.toArray(),probe:probe.stats()})}
}
