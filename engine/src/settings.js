import {weatherFor,climateControls} from './climate.js'
import {streamDefaults,validateBudgets} from './streaming.js'
const common = {
  wind:true,leaves:true,frost:false,puddles:true,clouds:true,storm:false,lightning:false,
  soilFinish:true,wetMask:true,opticalMaps:true,mapModules:false,streetMud:true,skyCoverage:false,fogOcclusion:false,fogSunShadows:true,fogSkyOcclusion:true,
  reserveHighLayout:false,reuseAttachments:true,compactProbes:true,cardLighting:true,leafCoverage:true,daylightGlass:true,skyContinuity:true,smoothZoom:true,staggerFog:true,typeCache:true,sharedTierLayout:true,sharedKitMaterials:true,terrainFog:true,tierInstances:true,packedUniforms:true,sharedLightBuffers:true,progressiveLOD:true,gameEffects:true, customCompute:true, reactiveEffects:true, viewEffects:true, outlines:true, customDecals:true,
  screenEffects:true,actorEffects:true, spellShadows:true, volumeEffects:true,
  denseParticles:true, curlNoise:true,
  depthOfField:false,autoExposure:false,colorLUT:true,lensGlare:false,chromaticAberration:false,vignette:true,
  fixtureResponse:true,lanternGlass:true,paneOptics:true,
  transmission:false,subsurfaceScattering:false,thinTransmission:false,
  triplanarTerrain:false,aerialPerspective:true,dropletScattering:false,groundMist:false,fogFlow:false,lampDetail:false,hoistDetail:false,slateCourses:false,cloudBanks:false,aerosols:false,lampShadows:false,sunsetShadows:false,gpuCloth:false,channelMist:false,caustics:false,shallowWater:false,breakers:false,edgeResolve:false,firGrove:false,canopy:false,puddleReflections:false,ivyDetail:false,rainImpacts:false,fineRelief:false,leafLitter:false,roadWear:false,wetOptics:false,distantTerrain:false,chimneySmoke:false,plumeDetail:false,windowInteriors:false,atmosphericSky:false,volumetricClouds:false,
  ambientOcclusion:false,contactShadows:false,cascadedShadows:false,
  materialLayers:true, kitSurfaces:true, postEffects:true, snowfall:false, effectTiles:true,
  sun:true, shadows:true, sky:true, fog:true, heightFog:true, hdr:true, toneMapping:true,
  surfaceMaps:true, normalMaps:true, bakedLight:true, lanterns:true, spellLights:true,
  water:true, details:true, effects:true, decals:true, actors:true, actorLighting:true, viewmodel:true,
  clusteredLights:true, spellBounce:true, motionVectors:false,
  temporalAA:false, temporalUpscale:false, dynamicResolution:false,
  instancing:false, lodDither:false, indirectDraws:false, computeFrustum:false, hierarchicalDepth:false,
  screenReflections:false, reflectionProbes:false, worldReflections:false, mapLighting:true,
  twilight:true, wetness:true, weathering:true, bloom:true, grading:true, volumetrics:true,
  dressing:true, fixtureLights:true, propLights:true, slopeWater:true, roadRain:true, parallax:true, wetCoat:true, fabricSheen:true,
  vegetation:true, rain:true, rainRipples:true, dynamicGI:true, froxelFog:true, spellScattering:true, lightShafts:true,
  gpuParticles:true, particleCollision:true, spellSmoke:true, projectedDecals:true, distortion:true, ribbons:true, handLight:true,
  riverFlow:true, foam:true, waterRefraction:true, millWheel:true, millLantern:true, spray:true
}

export const presets = {
  low:    {scale:0.67, atlas:384, shadowSize:1024, detailRange:0.45, normalMaps:false, spellBounce:false, spellShadows:false,
    colorLUT:false, fixtureResponse:false,
    riverFlow:false, foam:false, waterRefraction:false, spray:false,
    volumetrics:false, bloom:false, parallax:false, wetCoat:false, fabricSheen:false, volumeEffects:false, denseParticles:false, curlNoise:false,
    rain:false, rainRipples:false, dynamicGI:false, froxelFog:false, spellScattering:false, lightShafts:false,
    gpuParticles:false, particleCollision:false, spellSmoke:false, projectedDecals:false, distortion:false, ribbons:false, handLight:false},
  medium: {scale:0.85, atlas:1024, shadowSize:2048, detailRange:0.75, parallax:false,rain:false, spellShadows:false,
    foam:false, waterRefraction:false,
    dynamicGI:false, froxelFog:false, spellScattering:false, lightShafts:false, gpuParticles:false, volumeEffects:false, denseParticles:false, curlNoise:false,
    particleCollision:false, spellSmoke:false, projectedDecals:false, distortion:false, ribbons:false},
  high:   {scale:1, atlas:2048, shadowSize:4096, detailRange:1,
    skyCoverage:true,fogOcclusion:true,lampDetail:true,hoistDetail:true,slateCourses:true,cloudBanks:true,aerosols:true,lampShadows:true,sunsetShadows:true,gpuCloth:true,channelMist:true,caustics:true,shallowWater:true,breakers:true,edgeResolve:true,firGrove:true,canopy:true,puddleReflections:true,ivyDetail:true,rainImpacts:true,fineRelief:true,leafLitter:true,roadWear:true,wetOptics:true,
    distantTerrain:true,
    windowInteriors:true,
    triplanarTerrain:true,aerialPerspective:true,dropletScattering:true,groundMist:true,fogFlow:true,worldReflections:true,chimneySmoke:true,plumeDetail:true,
    atmosphericSky:true,volumetricClouds:true,
    autoExposure:true,lensGlare:true,chromaticAberration:true,
    ambientOcclusion:true,contactShadows:true,cascadedShadows:true,
    motionVectors:true, temporalAA:true, temporalUpscale:true, dynamicResolution:true,
    screenReflections:true, reflectionProbes:true},
  ultra:  {scale:1, atlas:2048, shadowSize:4096, detailRange:1.5,
    skyCoverage:true,fogOcclusion:true,lampDetail:true,hoistDetail:true,slateCourses:true,cloudBanks:true,aerosols:true,lampShadows:true,sunsetShadows:true,gpuCloth:true,channelMist:true,caustics:true,shallowWater:true,breakers:true,edgeResolve:true,firGrove:true,canopy:true,puddleReflections:true,ivyDetail:true,rainImpacts:true,fineRelief:true,leafLitter:true,roadWear:true,wetOptics:true,
    distantTerrain:true,
    windowInteriors:true,
    triplanarTerrain:true,aerialPerspective:true,dropletScattering:true,groundMist:true,fogFlow:true,worldReflections:true,chimneySmoke:true,plumeDetail:true,
    atmosphericSky:true,volumetricClouds:true,
    autoExposure:true,lensGlare:true,chromaticAberration:true,
    ambientOcclusion:true,contactShadows:true,cascadedShadows:true,
    motionVectors:true, temporalAA:true, screenReflections:true, reflectionProbes:true}
}

export const switches=Object.keys(common)

export function settingsFor(quality='high') {
  const options=typeof quality==='object' && quality ? quality : {}
  const name=typeof quality==='string'?quality:options.preset
  const preset=Object.hasOwn(presets,name)?name:'high'
  const {weather='clear',timeOfDay,...overrides}=options
  const result=climateControls({moduleBudgetMs:.8,fStop:1.6,fogView:0,fogSlice:24,...common,...presets[preset],lodDither:preset!=='low',
    ...weatherFor(weather),...overrides,preset,streaming:{...streamDefaults,...options.streaming}},weather)
  if(timeOfDay!==undefined)result.timeOfDay=timeOfDay
  return validateBudgets(result)
}
