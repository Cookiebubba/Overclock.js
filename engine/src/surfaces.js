import {airProfile} from './climate.js'
import {column,distantAir} from './aerial.js'
import {compactFields} from './material-limits.js'
import {riverRibbon,slopingRiver} from './river-ribbon.js'
import {siltField} from './silt.js'
import {fogVisibility} from './fog-visibility.js'
import {probeLight} from './probe.js'
import * as T from "../node_modules/three/build/three.webgpu.js"
import { HDRLoader } from "../node_modules/three/examples/jsm/loaders/HDRLoader.js"
import {
  attribute, uv, vec2, vec3, texture, texture3D, uniform, mix, fog, vec4, normalView, cameraViewMatrix, cameraWorldMatrix,
  positionWorld, cameraPosition, normalWorldGeometry, faceDirection, sin, cos, materialColor,
  positionWorldDirection, equirectUV, smoothstep, float, screenCoordinate, Fn, If, Loop
} from "../node_modules/three/build/three.tsl.js"
import { layoutKey,staticLayout } from './signature.js'
import { bakeMap,compatible,describeBake } from './bake.js'
import { weather,weatherNoise } from './weather.js'
import {roadField,roadSample} from './roads.js'
import {wetFilm} from './wet-film.js'
import { stoneSurface,surfaceNormal } from './relief.js'
import { ripples } from './rain.js'
import { checkHook } from './authoring.js'
import {sunset} from './sunset.js'
import { atmosphere,fogRange } from './atmosphere.js'
import {daylightFit} from './cloud-field.js'
import { heavens } from './sky.js'
import { highlands } from './highlands.js'
import { interiors } from './interiors.js'
import {arrays} from './arrays.js'
import { indirectLight,opening } from './indirect.js'
import { waterway,current } from './river.js'
import {reflectedLight} from './caustics.js'

export async function get(url) {
  const response=await fetch(url)
  if(!response.ok) throw Error('Failed to load '+url+' ('+response.status+')')
  return response
}

async function volume(bake,renderer,own,bytes) {
  const [width,height,depth]=bake.size
  const data=bytes??new Uint8Array(await (await get(bake.url)).arrayBuffer())
  if(data.length!==width*height*depth*4) throw Error('Invalid irradiance volume dimensions')
  const t=own(new T.Data3DTexture(data,width,height,depth))
  t.magFilter=t.minFilter=T.LinearFilter
  t.needsUpdate=true
  // r180 writes 3D volumes slice by slice. Dawn can reject the intermediate
  // clear. Upload the entire volume at once, only during this texture's init.
  const b=renderer?.backend
  if(b?.isWebGPUBackend && b.device) {
    const original=b.updateTexture
    b.updateTexture=function(tex,options) {
      if(tex!==t) return original.call(this,tex,options)
      b.device.queue.writeTexture({texture:b.get(t).texture},data,{bytesPerRow:width*4,rowsPerImage:height},[width,height,depth])
    }
    try {renderer.initTexture(t)} finally {b.updateTexture=original}
  }
  const p=positionWorld.add(normalWorldGeometry.mul(faceDirection).mul(.31))
  return texture3D(t,p.sub(vec3(...bake.min)).div(vec3(...bake.extent)))
}

export async function mapVolume(map,manifest){
  const desc=describeBake(map,manifest)
  if(!desc) return null
  const saved=manifest.mapBake
  if(saved?.url && compatible(desc,saved)){
    try {
      const bytes=new Uint8Array(await (await get(saved.url)).arrayBuffer())
      if(bytes.length===desc.size.reduce((n,v)=>n*v,4)){
        const hash=await crypto.subtle.digest('SHA-256',bytes)
        const hex=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
        if(hex===saved.sha256) return {desc,bytes,cached:true}
      }
    } catch { /* An optional, missing cache never prevents loading the town. */ }
  }
  return {desc,bytes:bakeMap(map,manifest,desc),cached:false}
}

export async function surfaces(map,manifest,renderer,own,settings,lights,extensions={}) {
  const {media,bake}=manifest
  const roads=roadField(map,settings.preset,media?settings.atlas:undefined)
  if(roads)own(roads.mask)
  const silt=siltField(map,settings.preset)
  if(silt)own(silt.mask)
  if(silt?.wet)own(silt.wet)
  compactFields(renderer,own,silt,roads)
  const valid=bake && bake.layout===layoutKey(staticLayout(map,manifest))
  const [bank,sky,field,generated]=await Promise.all([
    media && arrays(media,settings.progressiveLOD?Math.min(512,settings.atlas):settings.atlas,roads,renderer,own,settings),
    media && new HDRLoader().loadAsync(media+'sky.hdr').then(own),
    valid && volume(bake,renderer,own).catch(()=>null),
    mapVolume(map,manifest)
  ])
  const local=generated && await volume(generated.desc,renderer,own,generated.bytes)
  const ribbonMap=map.placements?.some(p=>riverRibbon(manifest.pieces?.[p.piece]??{},map))?map:null
  const result=programs({terrain:map,ribbonMap,silt,mountainAir:!!map.ground?.woodland,renderer,roads,maps:bank?.nodes,sky,field,local,bounds:generated?.desc,channel:waterway(map,manifest,extensions.mapRecipe?.water),limits:map.bounds,extensions},own,settings,lights)
  if(bank){result.queryTextures.maps=bank.maps;result.bank=bank}
  return result
}

// Sample the light field along each sight line. The green channel carries
// directional visibility while blue contains the falloff of the town lamps.
function inScatter(local,bounds,controls,noise,clock,active,skyRay){
  if(!local) return vec3(0)
  return Fn(()=>{
    const sum=vec3(0).toVar()
    If(controls.volumetrics.greaterThan(active),()=>{
      const start=cameraPosition
      const delta=skyRay?skyRay.mul(48):positionWorld.sub(start).toVar()
      const ray=delta.normalize()
      const extent=delta.length().min(48)
      const stride=ray.mul(extent.div(12)).toVar()
      const hash=screenCoordinate.xy.dot(vec2(.06711056,.00583715)).fract().mul(52.982).fract()
      const alignment=ray.dot(vec3(-.56,.6,.57)).max(0).pow(6)
      const moon=vec3(.061,.131,.191).mul(alignment.mul(2.6).add(.82)).mul(controls.sun)
      const amber=vec3(.79,.223,.037).mul(controls.lanterns)
      Loop(12,({i})=>{
        const p=start.add(stride.mul(float(i).add(hash.mul(.72)).add(.14))).toVar()
        const st=p.sub(vec3(...bounds.min)).div(vec3(...bounds.extent))
        const probe=texture3D(local.value,st).level(0).toVar()
        const wind=p.xz.mul(.052).add(p.y.mul(.104)).add(clock.mul(.004))
        const shape=texture(noise,wind).level(0).r
        const depth=p.y.max(-2).mul(-.37).exp()
        const density=shape.mul(.93).add(.13).mul(depth).add(.18)
        sum.addAssign(moon.mul(probe.g).add(amber.mul(probe.b)).mul(density))
      })
    })
    return sum.div(12)
  })()
}

export function programs({terrain,ribbonMap,silt,mountainAir,renderer,roads,maps,sky,field:study,local,bounds,channel,limits,extensions={}},own,settings,lights) {
  const snow=uniform(+settings.frost)
  const [left,right,near,far]=limits??[-50,50,-50,50]
  const st=positionWorld.xz.sub(vec2(left,near)).div(vec2(right-left,far-near))
  const roof=texture(new T.Texture(),st)
  const exposure=smoothstep(-.46,.06,positionWorld.y.sub(roof.r.mul(255/7).sub(5)))
  const layerOn=uniform(+settings.materialLayers)
  const controls={}
  for(const name of ['frost','clouds','storm','puddles','atmosphericSky','firGrove','distantTerrain','volumetricClouds','cloudBanks','snowfall','channelMist','caustics','breakers','riverFlow','foam','waterRefraction']) controls[name]=uniform(+settings[name])
  for(const name of ['skyContinuity','leafCoverage','daylightGlass','terrainFog','triplanarTerrain','aerialPerspective','dropletScattering','roadRain','slopeWater','worldReflections','soilFinish','wetMask','streetMud','water','aerosols','groundMist','fineRelief','roadWear','wetOptics','chimneySmoke','plumeDetail','windowInteriors','kitSurfaces','dynamicGI','froxelFog','spellScattering','lightShafts','spellBounce']) controls[name]=uniform(+settings[name])
  controls.rainRipples=uniform(+settings.rainRipples)
  for(const name of ['fog','heightFog','sun','surfaceMaps','normalMaps','bakedLight','lanterns','mapLighting','twilight','wetness','weathering','volumetrics','parallax','wetCoat']) controls[name]=uniform(+settings[name])
  const field=local?mix(study||vec4(1,1,0,1),local,controls.mapLighting):study
  const clock=uniform(0)
  const night=controls.twilight
  const noise=own(weatherNoise(!!channel||!!ribbonMap))
  const reflections=uniform(0)
  const distance=cameraPosition.sub(positionWorld).length()
  const low=positionWorld.y.add(cameraPosition.y).mul(-.09).clamp(-4,.4).exp()
  const density=controls.fog.mul(.006).add(low.mul(controls.heightFog).mul(.0085))
  const profile=uniform(new T.Vector4())
  const dome=heavens(renderer,own,settings,controls,clock,profile)
  const sunbeam=local&&sunset(bounds,own,settings)
  const gi=local && indirectLight(bounds,local,lights,controls,own,dome,renderer)
  const forestCover=mountainAir?{map:own(new T.DataTexture(new Uint8Array(1024*1024),1024,1024,T.RedFormat)),enabled:uniform(0)}:null
  const shelter=gi&&fogVisibility(own,settings)
  const mist=gi && atmosphere({terrain,shelter,forestCover,sunbeam,bounds,local,lights,controls,noise,clock,gi,dome,roof,limits,channel,own,ultra:settings.preset==='ultra'})
  const active=mist?.active??float(0)
  const air=inScatter(local,bounds,controls,noise,clock,active)
  const fogTint=mix(vec3(.22,.31,.45),vec3(.018,.045,.081),night).add(air)
  const haze=distance.sub(2).max(0).mul(density).mul(mix(1,1.52,night)).negate().exp().oneMinus()
  const cloud=mist?.lookup??vec4(0)
  const localFog=mix(fogTint,cloud.rgb.div(cloud.a.max(.00001)),active)
  const localDepth=mix(haze,cloud.a,active)
  // Beyond the last froxel, continue integrating valley haze. Preserve
  // contrast on the high peaks where the optical path is much thinner.
  const path=distance.sub(58).max(0).mul(.00082).mul(controls.fog)
    .div(positionWorld.y.max(0).mul(.0043).add(1))
  const farDepth=path.negate().exp().oneMinus().mul(localDepth.oneMinus())
  const total=farDepth.add(localDepth)
  // Continue under shelter with the incident radiance of the resolved
  // column. Hand off to open haze on long, high-altitude sight lines.
  const shadow=mist?shelter.ambient.mul(active).mul(smoothstep(.05,.29,cloud.a))
    .mul(smoothstep(114,411,distance).oneMinus()):float(0)
  const distantLight=mix(fogTint,fogTint.min(localFog),shadow)
  const extended=!mountainAir&&terrain?.ground?.heights&&distantAir(distance,controls)
  const tail=extended?extended.alpha.mul(localDepth.oneMinus()):float(0)
  const legacyDepth=mountainAir?total:localDepth.add(tail)
  const legacyScatter=localFog.mul(localDepth).add(mountainAir?distantLight.mul(farDepth):
    extended?extended.light.mul(tail):vec3(0))
  const ray=positionWorld.sub(cameraPosition).div(distance.max(.01))
  const edge=float(fogRange)
  const remote=column(ray,distance,edge,profile,controls)
  const localHaze=(dir,extent)=>{
    const h=cameraPosition.y.mul(2).add(dir.y.mul(extent)).mul(-.09).clamp(-4,.4).exp()
    const coefficient=controls.fog.mul(.006).add(h.mul(controls.heightFog).mul(.0085))
    return extent.sub(2).max(0).mul(coefficient).mul(mix(1,1.52,night)).negate().exp().oneMinus()
  }
  const fallback=localHaze(ray,remote.start)
  const nearDepth=mix(fallback,cloud.a,active)
  const nearScatter=mix(fogTint.mul(fallback),cloud.rgb,active)
  const remaining=remote.alpha.mul(nearDepth.oneMinus())
  const opticalDepth=mix(legacyDepth,nearDepth.add(remaining),controls.skyContinuity)
  const scatter=mix(legacyScatter,nearScatter.add(remote.light.mul(remaining)),controls.skyContinuity)
  const debug=mist?mist.view.greaterThan(0).toFloat().mul(active):float(0)
  const debugLayer=mist?mist.view.equal(7).select(distantLight.mul(farDepth),cloud.rgb):vec3(0)
  const fogNode=fog(mix(scatter.div(opticalDepth.max(.00001)),debugLayer,debug),mix(opticalDepth,1,debug))
  const skyColor=dir=>{
    const daylight=mix(vec3(.52,.62,.76),vec3(.065,.17,.36),smoothstep(0,.85,dir.y))
    const clouds=sky ? texture(sky,equirectUV(dir)).rgb.mul(.55).add(daylight.mul(.46)) : daylight
    const mu=dir.dot(vec3(-.56,.6,.57).normalize())
    const haze=mu.max(0).pow(32)
    const {gain,offset,floor}=daylightFit
    const fitted=vec3(...gain).div(vec3(...offset).add(dir.y.max(floor)))
      .mul(mu.mul(mu).add(1).mul(.75))
    const neutral=mix(daylight,fitted,profile.x.greaterThan(0).toFloat())
    const projectedSky=dir.xz.div(dir.y.add(.18).max(.12))
    const cloud=texture(noise,projectedSky.mul(.089).add(clock.mul(.0009)))
    const veil=smoothstep(.22,.81,cloud.r.mul(.73).add(cloud.g.mul(.27)))
    const horizon=mix(vec3(.29,.175,.158),vec3(.055,.14,.31),smoothstep(-.06,.25,dir.y))
    const blue=mix(horizon,vec3(.008,.023,.079),smoothstep(.1,.67,dir.y))
    const silver=dir.dot(vec3(.83,.34,-.42).normalize()).max(0).pow(32)
    const tear=dir.dot(vec3(.97,.28,-.093).normalize()).max(0)
    const shaft=tear.pow(89).mul(.52).add(tear.pow(610).mul(1.04))
    const fleck=texture(noise,projectedSky.mul(.21).sub(clock.mul(.0013))).rg
    const opening=smoothstep(.14,.72,cloud.r.mul(.61).add(fleck.r.mul(.25)).add(fleck.g.mul(.14))).oneMinus()
    const dusk=blue.mul(mix(1.25,.34,veil)).add(vec3(.34,.49,.59).mul(silver).mul(veil.oneMinus()))
      .add(vec3(.61,.83,.99).mul(shaft).mul(opening))
    const original=mix(clouds.add(vec3(1,.56,.24).mul(haze)),dusk,night)
    const cloudless=mix(neutral,blue,night).add(vec3(1,.71,.42).mul(haze).mul(controls.sun))
    return dome.sample(dir,mix(cloudless,original,controls.clouds)).mul(controls.storm.mul(.44).oneMinus())
  }
  const horizon=highlands({limits,controls,clock,noise,own,settings})
  const skyRadiance=horizon.sample(positionWorldDirection,skyColor(positionWorldDirection))
  const last=mist?mist.far.mul(active):vec4(0)
  const skyAir=column(positionWorldDirection,skyRadiance.a,edge,profile,controls)
  const legacySky=skyRadiance.rgb.mul(last.a.mul(.52).oneMinus()).add(last.rgb)
  // The background is behind both layers. Apply the distant transport
  // first, then the full transmittance and radiance of the last froxel.
  // Low cloud banks light the wet air from above. Keep the broad colour
  // and structure of those banks in the scattered component without
  // projecting the solar disc onto distant terrain or the clear horizon.
  const bankLight=skyRadiance.rgb.min(skyAir.light.mul(1.8).add(.025))
  const cloudLit=smoothstep(.085,.335,positionWorldDirection.y)
    .mul(controls.volumetricClouds).mul(profile.z.oneMinus()).mul(.66)
    .mul(skyRadiance.a.greaterThan(8900).toFloat())
  const source=mix(skyAir.light,bankLight,cloudLit)
  const openSky=mix(skyRadiance.rgb,source,skyAir.alpha)
  const skyLocal=mix(vec3(.22,.31,.45),vec3(.018,.045,.081),night)
    .add(inScatter(local,bounds,controls,noise,clock,active,positionWorldDirection))
  const lowAir=mix(openSky,skyLocal,localHaze(positionWorldDirection,skyAir.start))
  const skySurface=mix(lowAir,openSky.mul(last.a.oneMinus()).add(last.rgb),active)
  const background=mix(mix(legacySky,skySurface,controls.skyContinuity),last.rgb,debug)
  const material=own(new T.MeshPhysicalNodeMaterial({side:T.DoubleSide}))
  const fade=uniform(1).onObjectUpdate(({object})=>object.userData.fade??1)
  const threshold=screenCoordinate.xy.dot(vec2(.06711056,.00583715)).fract().mul(52.982).fract()
  material.opacityNode=fade
  material.alphaTestNode=threshold
  const packed=attribute('tone','vec4')
  const tint=packed.rgb.mul(255/160)
  const id=packed.w.mul(255).round()
  const category=id.div(10).floor()
  const metal=category.equal(2).toFloat()
  const layer=id.mod(10).add(id.equal(124).toFloat().mul(6)).add(id.equal(83).toFloat().mul(8))
    .add(id.equal(22).toFloat().mul(10)).add(id.equal(106).toFloat().mul(7)).toInt()
  const {color,detail,joint,stone}=maps?stoneSurface(maps,layer,noise,controls,settings.preset==='ultra'?18:11):
    {joint:float(0),stone:float(0)}
  const grain=color?mix(vec3(1),color.rgb.mul(1.03).add(.45),controls.surfaceMaps):vec3(1)
  const pavement=category.equal(6).toFloat()
  const road=roadSample(roads,noise,maps?.read?maps:maps?.[0])
  const rain=weather(noise,controls,color,detail,pavement,metal,joint,stone,1,road)
  const base=tint.mul(grain).max(.001).pow(2.16).mul(joint.mul(.59).oneMinus())
  // In the packed map these are folded leaf fans, even though their UVs
  // address the same layer as roof tiles. Avoid glazing leaves like slate.
  const foliage=uniform(0)
  const blade=id.equal(97).toFloat().mul(foliage)
  // Ward-1 fans run along U with the stem at V=0, 16 or 32.
  // Integrate the main and side ribs over a pixel footprint. The
  // architectural program already occupies all 16 texture slots.
  const anatomy=Fn(()=>{
    const width=uv().fwidth().length().max(.0001).toVar()
    const ribs=float(0).toVar()
    If(blade.greaterThan(0).and(width.lessThan(.19)),()=>{
      const v=uv().y.sub(uv().y.div(16).round().mul(16)).abs().toVar()
      const u=uv().x.clamp().toVar()
      const main=smoothstep(0,width.add(.015),v).oneMinus().mul(float(.015).div(width.add(.015)))
      const fan=v.sub(u.mul(.63)).abs().min(v.sub(u.mul(.43)).abs())
      const branches=smoothstep(0,width.add(.008),fan).oneMinus().mul(float(.006).div(width.add(.008)))
      ribs.assign(main.max(branches).mul(u.mul(.67).oneMinus()).mul(smoothstep(.07,.19,width).oneMinus()))
    })
    return ribs
  })()
  const leaves=texture(noise,positionWorld.xz.mul(.32).add(positionWorld.y.mul(vec2(.41,-.37))))
  const autumn=smoothstep(.49,.69,leaves.g.add(tint.r.sub(.31).mul(.58)))
  const sap=mix(vec3(.029,.085,.017),vec3(.134,.149,.024),smoothstep(.18,.68,leaves.b))
  const ochre=mix(vec3(.26,.042,.009),vec3(.51,.254,.028),smoothstep(.27,.71,leaves.r))
  const tissue=mix(sap,ochre,autumn).mul(tint.g.mul(2.45).clamp(.35,1.32)).mul(grain.g.mul(.43).add(.55))
  const frosted=smoothstep(.3,.82,normalWorldGeometry.y.abs()).mul(snow)
  const spotted=tissue.mul(grain.r.mul(.64).add(.45))
  const marked=mix(spotted,vec3(.362,.32,.109),anatomy.mul(.73))
  const pigment=mix(marked,vec3(.49,.59,.64),frosted)
  const occlusion=field?mix(float(1),field.a.mul(.64).add(.36).mul(field.r.mul(.43).add(.6)),controls.bakedLight):float(1)
  let diffuse=mix(base.mul(rain.shade),pigment,blade),emission=vec3(0)
  material.metalnessNode=metal.mul(.74)
  const dry=(detail?mix(.78,detail.a.mul(.64).add(.24),controls.surfaceMaps):float(.76))
    .sub(pavement.mul(.19)).sub(metal.mul(.21)).max(.22)
  material.roughnessNode=mix(mix(dry,rain.rough,rain.wet),rain.wet.mul(-.18).add(.64),blade)
  const wet=rain.wet.mul(controls.wetCoat).mul(metal.oneMinus()).mul(joint.mul(.46).oneMinus()).mul(blade.mul(.79).oneMinus())
  let glaze=wet,specular=rain.spec.mul(blade.mul(.93).oneMinus())
  function applyLayers(input,mask=layerOn){
    if(!extensions.surface)return input
    const keys=['color','roughness','metalness','clearcoat','emission','specular']
    const changes=checkHook(extensions.surface({...input,position:positionWorld,
      normal:normalWorldGeometry.mul(faceDirection),noise,clock,exposure,snow}),keys,'surface')
    for(const [k,v] of Object.entries(changes))input[k]=mix(input[k],v,mask)
    return input
  }
  const layers=applyLayers({color:diffuse,roughness:material.roughnessNode,metalness:material.metalnessNode,
    clearcoat:wet,specular,emission,id,layer,category,joint})
  diffuse=layers.color
  material.roughnessNode=layers.roughness
  material.metalnessNode=layers.metalness
  glaze=layers.clearcoat
  specular=layers.specular
  emission=layers.emission
  material.colorNode=diffuse.mul(occlusion).mul(gi?.visibility??1)
  if(detail) material.normalNode=surfaceNormal(detail,controls.normalMaps.mul(1.1).mul(blade.mul(.91).oneMinus()).mul(rain.pool.mul(.72).oneMinus()))
  const nm=material.normalNode??normalView
  const coat=controls.wetCoat
  material.clearcoatNode=glaze
  const top=mix(nm,normalView,rain.pool.mul(.84)).normalize()
  const film=wetFilm({top,face:normalView,specular,rough:rain.rough,pool:rain.pool,
    metal:layers.metalness,active:controls.wetOptics.mul(controls.wetness).mul(coat)})
  material.clearcoatRoughnessNode=mix(film.rough,.42,blade)
  material.clearcoatNormalNode=film.normal
  const mapped=cameraWorldMatrix.mul(vec4(film.normal,0)).xyz.normalize()
  const localNormal=mix(normalWorldGeometry.mul(faceDirection),mapped,coat).normalize()
  const impacts=uniform(0)
  const rings=ripples(positionWorld,clock,noise).mul(controls.rainRipples)
  const wavelet=vec3(rings.x,0,rings.y)
  const flat=cameraViewMatrix.mul(vec4(rain.normal.add(wavelet.mul(.38).mul(rain.pool)),0)).xyz
  const reflective=specular.greaterThan(.12)
  const originalReflection=vec4(reflective.select(mix(flat,top,coat.mul(.72)).normalize(),normalView),
    reflective.select(rain.rough,dry.mul(metal)).negate())
  material.reflectorNode=film.encode(originalReflection,mix(film.normal,flat,rain.pool.mul(.84)).normalize())
  if(color) material.aoNode=mix(float(1),color.a,controls.surfaceMaps)
  const window=category.equal(7).or(category.equal(5)).toFloat()
  const panes=texture(noise,positionWorld.xz.add(positionWorld.y.mul(vec2(.7,.52))).mul(.087))
  const occupied=smoothstep(.20,.73,panes.r).mul(1.12).add(.024).mul(panes.g.mul(.56).add(.64))
  const glow=category.equal(3).toFloat().mul(mix(5,6.8,night)).add(window.mul(mix(.83,occupied,night)))
  const glass=vec3(1,panes.g.mul(.22).add(.181),panes.r.mul(.078).add(.011))
  const lantern=mix(vec3(1,.405,.104),glass,night).mul(glow).mul(controls.lanterns)
  const bounce=field?vec3(1,.29,.055).mul(field.b.mul(1.48)).mul(controls.bakedLight).mul(controls.lanterns):vec3(0)
  const key=vec3(...opening).normalize()
  const geom=normalWorldGeometry.mul(faceDirection)
  const keyVisibility=gi?sunbeam.surface(positionWorld,geom,
    gi.surfaceOpening(positionWorld.add(geom.mul(.52)))):float(0)
  const sunlight=keyVisibility.mul(controls.sun).mul(controls.lightShafts).mul(night)
  const hue=mix(vec3(.18,.31,.46),vec3(.51,.265,.15),controls.volumetricClouds)
  const skyKey=gi?mix(hue,vec3(1.24,.623,.317),sunbeam.available):hue
  const silverLight=sunlight.mul(geom.dot(key).max(0)).mul(skyKey)
  const diffuseGI=gi?bounce.mul(mix(1,.29,controls.dynamicGI)).add(gi.light).add(silverLight):bounce
  const lightField={channel,controls,clock,lights}
  const indirect=diffuseGI.add(reflectedLight(lightField))
  const glints=reflectedLight({...lightField,normal:localNormal,albedo:diffuse})
  const rim=normalWorldGeometry.dot(cameraPosition.sub(positionWorld).normalize()).abs().oneMinus().pow(3)
    .mul(night).mul(controls.wetness).mul(vec3(.019,.049,.082))
  const lamplit=lights.surface(occlusion,specular,diffuse,localNormal,coat,film.rough)
  const pane=lights.flame.pane(category.equal(3).toFloat(),noise,clock,lantern)
  material.reflectorNode=pane.reflector(material.reflectorNode)
  const housing=pane.rgba
  const room=interiors({noise,controls,clock,own,maps,quality:settings.preset})
  const interior=room(id)
  const skylight=vec3(.157,.204,.29).mul(controls.sun).mul(occlusion)
  const translucence=diffuse.mul(skylight.add(diffuseGI.mul(.39))).mul(blade)
  const sunHalf=cameraPosition.sub(positionWorld).normalize().add(key).normalize()
  // Integrate the disc and cloud opening with the variance-broadened
  // clearcoat. Preserve the GGX tail as the lobe widens at a rough edge.
  const slope=film.rough.pow(4).mul(1.65).add(.026)
  const facing=localNormal.dot(sunHalf).clamp()
  const denom=facing.mul(facing).mul(slope.sub(1)).add(1)
  const streak=slope.mul(.013).div(denom.mul(denom)).add(facing.pow(13).mul(.083))
  const sunSheen=gi?skyKey.mul(sunlight).mul(sunbeam.available).mul(streak).mul(glaze)
    .mul(geom.dot(key).mul(5).clamp()):vec3(0)
  const original=diffuse.mul(diffuseGI).add(sunSheen).add(glints).add(lamplit).add(lantern).add(rim.mul(blade.oneMinus())).add(translucence)
  material.colorNode=material.colorNode.mul(housing.w.mul(.94).oneMinus()).mul(interior.a.mul(.966).oneMinus())
  const settlement=mix(original,housing.rgb,housing.w)
  material.emissiveNode=mix(settlement,interior.rgb.add(lamplit.mul(.25)),interior.a).add(emission)

  const water=own(new T.MeshStandardNodeMaterial({roughness:.24,metalness:.26,side:T.DoubleSide}))
  const p=positionWorld
  const swell=sin(p.x.mul(1.6).add(p.z.mul(.7)).sub(clock.mul(.78)))
  const eddy=cos(p.x.mul(3.2).sub(p.z.mul(1.9)).add(swell).add(clock))
  const waves=sin(p.z.mul(8).add(p.x.mul(2)).add(swell.mul(2)).sub(clock.mul(1.5))).mul(.016)
  const cross=cos(p.x.mul(15).add(p.z.mul(11)).add(eddy.mul(2.3)).sub(clock.mul(2.4))).mul(.009)
  const ripple=sin(p.z.mul(28).sub(p.x.mul(17)).add(swell.mul(5)).sub(clock.mul(4.2))).mul(.007)
  const n=vec3(eddy.mul(.014).add(cross).sub(ripple),1,
    waves.add(cross).add(ripple).add(swell.mul(.013))).add(wavelet.mul(.038)).normalize()
  const eye=p.sub(cameraPosition).normalize()
  const f=eye.dot(n).abs().oneMinus().pow(4).mul(.44).add(.065)
  const waterColor=vec3(.018,.074,.079)
  water.colorNode=waterColor
  water.reflectorNode=vec4(cameraViewMatrix.mul(vec4(n,0)).xyz,waves.abs().add(.19))
  water.emissiveNode=skyColor(eye.reflect(n)).mul(f).mul(mix(1,.09,reflections)).add(lights.irradiance().mul(waterColor))
  const currentField=channel?current({water,channel,preset:settings.preset,controls,noise,clock,own,lights,
    rings,impacts,still:n,base:waterColor,skyColor,reflections}):null
  const ribbon=ribbonMap?slopingRiver(ribbonMap,own,settings.preset,{noise,controls,clock,lights,rings,skyColor}):null
  const captureBed=ribbon&&currentField?(...args)=>{currentField.capture(...args);ribbon.capture(...args)}:
    ribbon?.capture??currentField?.capture
  const probe=probeLight({field,occlusion,tint,layer,lantern,bounce,controls,maps,noise})
  return {material,probe,water,roof,fogNode,background,baked:!!field,occlusion,indirect,channel,limits,ribbon,captureBed,wakes:currentField?.wakes,
    kit:{silt,shelter,forestCover,room,road:roads?.read&&maps?roadSample(roads,noise):road,controls,clock,noise,lights,wavelet,visibility:gi?.visibility??1,
      apply:input=>applyLayers(input,layerOn.mul(controls.kitSurfaces))},
    queryTextures:{noise,maps,roads,silt},
    groundLight:materialColor.rgb.mul(lights.irradiance(occlusion).add(indirect)),
    setup(root,distant){gi?.setup(root);sunbeam?.setup(root,distant)},
    hearths:mist?.hearths,flow:mist?.flow,plumes:mist?.plumes,
    prepareLight(r,s){
      horizon.prepare(s)
      sunbeam?.draw(r,s)
      if(mist) mist.active.value=0
      dome.draw(r,s)
      if(!gi||!s.dynamicGI) return
      const previous=r.getRenderTarget()
      try{gi.draw(r)}finally{r.setRenderTarget(previous)}
    },
    prepareFog(r,camera,s,town,dt){
      if(shelter){shelter.direct.value=shelter.ambient.value=0}
      if(!mist||!s.froxelFog||!s.volumetrics||!camera.isPerspectiveCamera) return
      const previous=r.getRenderTarget()
      camera.updateWorldMatrix(true,false)
      try{
        shelter.draw(r,town.root,camera,s,dt)
        mist.draw(r,camera,s)
      }finally{r.setRenderTarget(previous)}
    },
    update(dt,s) {
      currentField?.step(s)
      clock.value+=dt
      impacts.value=+(s.rainImpacts && s.rain && s.wetness && !s.snowfall)
      const goal=+s.frost
      snow.value=dt===0||!s.frost?goal:snow.value+(goal-snow.value)*(1-Math.exp(-dt*.32))
      layerOn.value=+s.materialLayers
      foliage.value=+(s.canopy && s.vegetation)
      reflections.value=+(s.screenReflections||s.reflectionProbes||s.worldReflections)
      for (const [key,u] of Object.entries(controls)) u.value=+s[key]
      const medium=airProfile(s)
      profile.value.set(s.aerialPerspective?medium.density:0,1/medium.height,medium.cover,medium.mass)
      if(!s.vegetation) controls.firGrove.value=0
      if(s.snowfall||!s.rain) controls.rainRipples.value=0
      if(!s.clouds)controls.volumetricClouds.value=controls.cloudBanks.value=0
    }}
}
