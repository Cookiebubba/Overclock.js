# Source map

Generated at `004354c3c9cd1c44d2dd43d855ba98a97036a996`. [Start](START.md) · [Public API](API.md)

These first-party modules are reachable from the three entries, starter, launcher or game build. Each group lists exported names, first-party dependencies, literal module-relative URLs (including workers) and explicit settings references. The numbers refer to lines in the group’s source file.
Lazy branches can stay inactive. Settings include the resolved settings variable in the world factory. Dynamic paths, computed keys, third-party internals and assets supplied by your game can require further reading.

## [build.js](build.js)

- import · [L1](build.js#L1) engine/tools.js

## [engine/browser.js](engine/browser.js)

- Exports · assets, characters, destruction, dry, effects, feel, geometry, green, ground, landscape, layered, liquids, mapEngine, models, multiplayer, physics, render, terrain, three, tsl, vegetation, water, weather, world
- lazy · [L5](engine/browser.js#L5) engine/features/world.js, [L6](engine/browser.js#L6) engine/features/render.js, [L7](engine/browser.js#L7) engine/features/geometry.js, [L8](engine/browser.js#L8) engine/features/assets.js, [L9](engine/browser.js#L9) engine/features/models.js, [L10](engine/browser.js#L10) engine/features/characters.js, [L11](engine/browser.js#L11) engine/features/layered.js, [L12](engine/browser.js#L12) engine/features/terrain.js, [L13](engine/browser.js#L13) engine/features/landscape.js, [L14](engine/browser.js#L14) engine/features/vegetation.js, [L15](engine/browser.js#L15) engine/features/dry.js, [L16](engine/browser.js#L16) engine/src/biomes/green/index.js, [L17](engine/browser.js#L17) engine/features/weather.js, [L18](engine/browser.js#L18) engine/features/water.js, [L19](engine/browser.js#L19) engine/features/liquids.js, [L20](engine/browser.js#L20) engine/features/physics.js, [L21](engine/browser.js#L21) engine/features/destruction.js, [L22](engine/browser.js#L22) engine/src/ground/index.js, [L23](engine/browser.js#L23) engine/features/effects.js, [L24](engine/browser.js#L24) engine/src/feel/index.js, [L25](engine/browser.js#L25) engine/src/multiplayer/index.js, [L27](engine/browser.js#L27) engine/index.js

## [engine/build-game.js](engine/build-game.js)

- Exports · buildGame, webFiles
- import · [L5](engine/build-game.js#L5) engine/tools/engine/web-package.js
- resource · [L7](engine/build-game.js#L7) ./

## [engine/features/assets.js](engine/features/assets.js)

- Exports · browserStore, cachedCook, chooseTextureTarget, decodePage, detailPool, digestHex, fetchShaders, imageLayers, keepAnswers, loadImageLayers, loadImageMap, memoryStore, openFieldPackage, openScene, openTexturePackage, packFields, packMap, packShaders, preparedFields, promoteMaps, readPage, recordShaders, sceneLiquids, shaderLibrary, slopeMap, textureFromKTX, verifyPage
- export · [L2](engine/features/assets.js#L2) engine/src/texture-package.js, [L3](engine/features/assets.js#L3) engine/src/scene/package.js, [L4](engine/features/assets.js#L4) engine/src/render/image-layers.js, [L5](engine/features/assets.js#L5) engine/src/render/cutout.js, [L6](engine/features/assets.js#L6) engine/src/render/slope-map.js, [L7](engine/features/assets.js#L7) engine/src/scene/cook-cache.js, [L8](engine/features/assets.js#L8) engine/src/kept-answers.js, [L9](engine/features/assets.js#L9) engine/src/render/shader-library.js, [L10](engine/features/assets.js#L10) engine/src/scene/field-package.js, [L11](engine/features/assets.js#L11) engine/src/detail-pool.js, [L12](engine/features/assets.js#L12) engine/src/chunk.js

## [engine/features/characters.js](engine/features/characters.js)

- Exports · actorMesh, bakeCrowd, characterAsset, characterBody, characterMaps, characterMaterial, characterRig, characterTextures, createCharacter, createCharacterCrowd, crowd, crowdLevels, footPlacement, inPlaceCycle, movementAt, readBVH, retargetMotion, secondaryPose
- export · [L3](engine/features/characters.js#L3) engine/src/characters/index.js, [L4](engine/features/characters.js#L4) engine/src/characters/crowd.js, [L5](engine/features/characters.js#L5) engine/src/character-textures.js, [L6](engine/features/characters.js#L6) engine/src/characters/materials.js, [L7](engine/features/characters.js#L7) engine/src/characters/feet.js, [L8](engine/features/characters.js#L8) engine/src/characters/stride.js, [L9](engine/features/characters.js#L9) engine/src/characters/secondary.js, [L10](engine/features/characters.js#L10) engine/src/crowd.js, [L11](engine/features/characters.js#L11) engine/src/scene/motion.js

## [engine/features/destruction.js](engine/features/destruction.js)

- Exports · BREAKABLE, createDestruction, createStructure, surfaces, warmDestruction
- export · [L1](engine/features/destruction.js#L1) engine/src/destruction/destruction.js, [L2](engine/features/destruction.js#L2) engine/src/destruction/surface.js

## [engine/features/dry.js](engine/features/dry.js)

- Exports · biomeBlend, dryBiomes, dryLandscape, dryWorld, washAxis
- export · [L1](engine/features/dry.js#L1) engine/src/biomes/dry/index.js, [L2](engine/features/dry.js#L2) engine/src/biomes/dry/country.js

## [engine/features/effects.js](engine/features/effects.js)

- Exports · PARTICLE_KINDS, boxMask, budgetFor, createVolumes, effectBindings, effects, gpuParticles, impactLayer, mediaBytes, mediaHaze, mediaLayer, mediaMask, mediaVolume, particleLamps, particleLayer, particleLook, particleMesh, particleSystem, plumes, projector, recipe
- export · [L1](engine/features/effects.js#L1) engine/src/particles.js, [L2](engine/features/effects.js#L2) engine/src/scene/three-particles.js, [L3](engine/features/effects.js#L3) engine/src/media.js, [L4](engine/features/effects.js#L4) engine/src/render/impact-layer.js, [L5](engine/features/effects.js#L5) engine/src/render/media-layer.js, [L6](engine/features/effects.js#L6) engine/src/volumes.js, [L7](engine/features/effects.js#L7) engine/src/effects.js, [L8](engine/features/effects.js#L8) engine/src/scene/gpu-particles.js, [L9](engine/features/effects.js#L9) engine/src/scene/three-media.js, [L10](engine/features/effects.js#L10) engine/src/authoring.js, [L11](engine/features/effects.js#L11) engine/src/projector.js, [L12](engine/features/effects.js#L12) engine/src/scene/gpu-fields.js, [L13](engine/features/effects.js#L13) engine/src/hearth.js

## [engine/features/flora.js](engine/features/flora.js)

- Exports · fixMaterials, floraKind, treeLevels, treeLighting, variantsOf
- import · [L2](engine/features/flora.js#L2) engine/src/crown-field.js, [L3](engine/features/flora.js#L3) engine/src/plant-model.js, [L4](engine/features/flora.js#L4) engine/src/plant-pieces.js, [L5](engine/features/flora.js#L5) engine/src/render/leaf.js, [L6](engine/features/flora.js#L6) engine/src/render/cutout.js

## [engine/features/geometry.js](engine/features/geometry.js)

- Exports · actorMesh, collectMeshes, cookMeshes, cookThreads, cookVirtual, cooked, cookedFields, cookedScene, dagFromInstances, dagFromMesh, dagFromObject, dagFromScene, dagObjects, detailFade, keepPage, movingObject, openVirtual, pagedSun, sceneInput, sceneQueries, staticBatches, surfaceIndex, virtualGeometry, virtualLacks, virtualOf, virtualSceneGeometry
- export · [L1](engine/features/geometry.js#L1) engine/src/virtual/index.js, [L2](engine/features/geometry.js#L2) engine/src/virtual/cook.js, [L3](engine/features/geometry.js#L3) engine/src/scene/source.js, [L4](engine/features/geometry.js#L4) engine/src/queries.js, [L5](engine/features/geometry.js#L5) engine/src/scene/motion.js, [L6](engine/features/geometry.js#L6) engine/src/scene/three-dag.js, [L7](engine/features/geometry.js#L7) engine/src/scene/three-dag.js, [L8](engine/features/geometry.js#L8) engine/src/scene/cook.js, [L9](engine/features/geometry.js#L9) engine/src/batches.js

## [engine/features/ground-maps.js](engine/features/ground-maps.js)

- Exports · groundMaps
- import · [L3](engine/features/ground-maps.js#L3) engine/src/render/image-layers.js, [L4](engine/features/ground-maps.js#L4) engine/src/render/slope-map.js

## [engine/features/landscape.js](engine/features/landscape.js)

- Exports · bankFilm, debrisRegion, depositLayer, groundMaps, groundParams, groundReader, groundSurface, holdFirstView, iceRegion, landTier, landTiers, landscape, loadGround, mountainSurface, nearby, noise, patchAt, prepareTerrainMaps, readGround, rockReading, shelfRegion, stoneRegion, stoneStride, terrainHorizon, terrainMaps, waterway, worldGround
- export · [L2](engine/features/landscape.js#L2) engine/src/landscape/landscape.js, [L3](engine/features/landscape.js#L3) engine/src/landscape/ground.js, [L4](engine/features/landscape.js#L4) engine/src/landscape/world-ground.js, [L5](engine/features/landscape.js#L5) engine/src/landscape/ground-reader.js, [L6](engine/features/landscape.js#L6) engine/src/scene/tiers.js, [L7](engine/features/landscape.js#L7) engine/src/landscape/terrain-maps.js, [L8](engine/features/landscape.js#L8) engine/src/lighting/horizon.js, [L9](engine/features/landscape.js#L9) engine/src/landscape/waterway.js, [L10](engine/features/landscape.js#L10) engine/src/landscape/bank-film.js, [L11](engine/features/landscape.js#L11) engine/src/landscape/rock-material.js, [L12](engine/features/landscape.js#L12) engine/src/landscape/mountain-surface.js, [L13](engine/features/landscape.js#L13) engine/src/landscape/stone-region.js, [L14](engine/features/landscape.js#L14) engine/src/landscape/shelf-region.js, [L15](engine/features/landscape.js#L15) engine/src/landscape/debris-region.js, [L16](engine/features/landscape.js#L16) engine/src/landscape/deposits.js, [L17](engine/features/landscape.js#L17) engine/src/landscape/region.js, [L18](engine/features/landscape.js#L18) engine/src/landscape/nearby.js, [L19](engine/features/landscape.js#L19) engine/src/landscape/pyramid.js, [L20](engine/features/landscape.js#L20) engine/src/landscape/noise.js, [L21](engine/features/landscape.js#L21) engine/features/ground-maps.js

## [engine/features/layered.js](engine/features/layered.js)

- Exports · boot, coatControls, coatDefaults, coats, createLayered, layerMasks, layerSample, loadSurfaces, pair, patchesOf, projectedNormal, projectedSlope, reliefWindow, rgba, scalar, sheet, stackOf, stoneSurface, surfacesOf, textureRelief, tilePattern, tiling, traceHeight, triple, tyre
- export · [L1](engine/features/layered.js#L1) engine/src/layered/index.js, [L2](engine/features/layered.js#L2) engine/src/layered/marks.js, [L3](engine/features/layered.js#L3) engine/src/render/layer-sample.js, [L4](engine/features/layered.js#L4) engine/src/material-coats.js, [L5](engine/features/layered.js#L5) engine/src/relief.js, [L6](engine/features/layered.js#L6) engine/src/surface-types.js

## [engine/features/liquids.js](engine/features/liquids.js)

- Exports · LIQUIDS, LiquidBedMaterial, REACTIONS, WATERS, basin, bedFromMeshes, cells, channel, cookLiquid, cookLiquids, courseRegion, layBed, liquidBed, liquidCore, liquidMaterial, liquidModule, liquidMotion, liquidPlane, liquidProfile, liquidRegion, liquidRipples, liquidSim, liquidSpray, liquidStack, liquidSurface, liquidTable, liquidThread, mixDye, packLiquid, regionSheet, riverStretches, splashImpulses, sprayField, sprayLayer, sprayWash, stackTextures, tableTexture, trimStretch, unpackLiquid, vesselRegion, volumeBelow, waterfallBands, waterfallGeometry, waterfallImpacts, waterfallMesh, waterfallSpray, waterlineDry, waterwayRegion, waveTiles, waves, wheelSpray, whitewater
- export · [L2](engine/features/liquids.js#L2) engine/src/liquids.js, [L3](engine/features/liquids.js#L3) engine/src/liquid-stack.js, [L4](engine/features/liquids.js#L4) engine/src/liquid-sim.js, [L5](engine/features/liquids.js#L5) engine/src/liquid-thread.js, [L6](engine/features/liquids.js#L6) engine/src/liquid-bed.js, [L7](engine/features/liquids.js#L7) engine/src/liquid-surface.js, [L8](engine/features/liquids.js#L8) engine/src/liquid-material.js, [L9](engine/features/liquids.js#L9) engine/src/liquid-ripples.js, [L10](engine/features/liquids.js#L10) engine/src/liquid-spray.js, [L11](engine/features/liquids.js#L11) engine/src/liquid-falls.js, [L12](engine/features/liquids.js#L12) engine/src/liquid-waves.js, [L13](engine/features/liquids.js#L13) engine/src/liquid-writers.js, [L14](engine/features/liquids.js#L14) engine/src/liquid-cook.js, [L15](engine/features/liquids.js#L15) engine/features/river.js, [L16](engine/features/liquids.js#L16) engine/src/liquid-stack-textures.js, [L17](engine/features/liquids.js#L17) engine/src/scene/three-spray.js, [L18](engine/features/liquids.js#L18) engine/src/liquid.js, [L19](engine/features/liquids.js#L19) engine/src/liquid-light.js, [L20](engine/features/liquids.js#L20) engine/src/liquid-falls.js, [L21](engine/features/liquids.js#L21) engine/src/liquid-wet.js, [L22](engine/features/liquids.js#L22) engine/src/wheel-spray.js, [L23](engine/features/liquids.js#L23) engine/src/breakers.js

## [engine/features/models.js](engine/features/models.js)

- Exports · at, fileType, lightsFromEmissive, loadModel, modelLoader, objOpacity, pose, prepareModel, readGlb, turnOutward
- import · [L3](engine/features/models.js#L3) engine/src/scene/obj-opacity.js
- export · [L1](engine/features/models.js#L1) engine/src/model-loader.js, [L2](engine/features/models.js#L2) engine/src/scene/obj-opacity.js, [L102](engine/features/models.js#L102) engine/src/scene/glb.js

## [engine/features/physics.js](engine/features/physics.js)

- Exports · PEOPLE, chain, cos, createFollow, createPhysics, createPlayer, createShare, createSim, degreesOf, describeLevel, describeObject, describeScenery, landscapeGround, landscapeSquares, physicsHost, puppet, sag, sin, sinCosDegrees
- export · [L1](engine/features/physics.js#L1) engine/src/physics/physics.js, [L2](engine/features/physics.js#L2) engine/src/physics/puppet.js, [L3](engine/features/physics.js#L3) engine/src/physics/chain.js, [L4](engine/features/physics.js#L4) engine/src/physics/landscape.js, [L5](engine/features/physics.js#L5) engine/src/physics/colliders.js, [L6](engine/features/physics.js#L6) engine/src/physics/sim.js, [L7](engine/features/physics.js#L7) engine/src/physics/share.js, [L8](engine/features/physics.js#L8) engine/src/physics/follow.js, [L9](engine/features/physics.js#L9) engine/src/physics/player.js, [L10](engine/features/physics.js#L10) engine/src/physics/host.js, [L11](engine/features/physics.js#L11) engine/src/physics/turns.js

## [engine/features/render.js](engine/features/render.js)

- Exports · HIGH, StaticShadowPage, actorMesh, appendBox, boxField, bufferWriteBytes, clothGrid, clusteredGrid, compareContact, configureDetail, contactMode, coverEmptyBatch, createViewLists, createWorld, deformation, detailRadius, detailReport, deviceProfile, drawPagesApart, exposureGain, fabricMaterial, fieldLighting, fieldRadius, fixtureLights, frameExtent, frameSequence, frameTime, geometryFor, glowFilter, gpuFields, guidedVolume, imageLayers, impactLayer, inlineContact, instanceAttribute, instancePosition, instances, leafMaterial, loadImageLayers, loadImageMap, localPoint, occlusionAdmission, openVirtual, pipelineLibrary, pointBatch, pointPool, pointSet, postProfile, preparePipelines, presentation, probeCell, probeLattice, probeVolume, reflectionField, residencyMeter, resolveColour, rowFloats, rowLayout, sceneTier, screenBudget, screenIrradiance, separateShadowMaterials, shadowAdmission, shadowSources, shapeClusters, skyIrradiance, skyProbe, sourceSpread, standardsGPU, staticOcclusion, steadyShadowKeys, sunBias, sunCasters, sunGrid, sunShadow, surfaceDetail, surfaceGather, surfaceHeightAt, surfaceHeights, surfaceLights, surfacePair, textureBytes, textureUploads, together, viewLayer, virtualGeometry, virtualLacks, virtualOf, virtualSceneGeometry, volumeIrradiance, volumeLight, warmLibrary, worldExtent, worldFinish, worldLoop, worldPost, worldQuality, worldRenderer
- export · [L1](engine/features/render.js#L1) engine/src/render/index.js, [L2](engine/features/render.js#L2) engine/src/render/point-set.js, [L3](engine/features/render.js#L3) engine/src/render/point-pool.js, [L4](engine/features/render.js#L4) engine/src/render/sun-coverage.js, [L5](engine/features/render.js#L5) engine/src/render/surface-gather.js, [L6](engine/features/render.js#L6) engine/src/scene/surface-heights.js, [L7](engine/features/render.js#L7) engine/src/scene/surface-detail.js, [L8](engine/features/render.js#L8) engine/src/scene/fixtures.js, [L9](engine/features/render.js#L9) engine/src/render/changes.js, [L10](engine/features/render.js#L10) engine/src/scene/field-change.js, [L11](engine/features/render.js#L11) engine/src/render/draw-ranges.js, [L12](engine/features/render.js#L12) engine/src/scene/tiers.js, [L13](engine/features/render.js#L13) engine/src/scene/three-light.js, [L14](engine/features/render.js#L14) engine/src/render/point-set.js, [L15](engine/features/render.js#L15) engine/src/render/instances.js, [L16](engine/features/render.js#L16) engine/src/render/residency.js, [L17](engine/features/render.js#L17) engine/src/scene/field-lighting.js, [L18](engine/features/render.js#L18) engine/src/scene/gpu-fields.js, [L19](engine/features/render.js#L19) engine/src/lighting/box-field.js, [L20](engine/features/render.js#L20) engine/src/render/probe-volume.js, [L21](engine/features/render.js#L21) engine/src/lighting/transport.js, [L22](engine/features/render.js#L22) engine/src/drapery.js, [L23](engine/features/render.js#L23) engine/src/deformation.js

## [engine/features/river.js](engine/features/river.js)

- Exports · layBed, riverStretches, trimStretch

## [engine/features/sky.js](engine/features/sky.js)

- Exports · clearSky, hdriSky, sunDirection

## [engine/features/terrain.js](engine/features/terrain.js)

- Exports · GRADIENT_RANGE, axis, benches, carve, centreLine, classify, collisionRing, decodeTile, describe, drawnSurface, encodeTile, fillTile, gradientTexels, gridCells, gullies, heightField, hollowByte, lattice, ledges, lodRanges, morphRange, nodeTerrain, openTerrain, parentTile, patches, placed, quantise, relief, resample, ridged, roadBed, roadField, roadFinish, roadSample, scatter, screeByte, sculptor, selectTiles, shadingTexels, smooth, straddle, surfaceAt, terrainMesh, terrainStream, tileFrame, tileKey, tileMesh, tilesAt
- export · [L2](engine/features/terrain.js#L2) engine/src/terrain/load.js, [L3](engine/features/terrain.js#L3) engine/src/terrain/stream.js, [L4](engine/features/terrain.js#L4) engine/src/terrain/tile.js, [L5](engine/features/terrain.js#L5) engine/src/terrain/quadtree.js, [L6](engine/features/terrain.js#L6) engine/src/terrain/mesh.js, [L7](engine/features/terrain.js#L7) engine/src/terrain/collision.js, [L8](engine/features/terrain.js#L8) engine/src/terrain/placement.js, [L9](engine/features/terrain.js#L9) engine/src/terrain/tile.js, [L10](engine/features/terrain.js#L10) engine/src/terrain/mesh.js, [L12](engine/features/terrain.js#L12) engine/src/terrain/fill.js, [L13](engine/features/terrain.js#L13) engine/src/terrain/noise.js, [L14](engine/features/terrain.js#L14) engine/src/landform.js, [L15](engine/features/terrain.js#L15) engine/src/roads.js

## [engine/features/vegetation.js](engine/features/vegetation.js)

- Exports · brokenLimbs, coverMask, crownField, crownForms, deadwood, distantForest, fixMaterials, floraKind, forest, forestCover, forestFloor, forestMeshes, forestRegion, grassField, herbRegion, ivyMap, ivyMaterial, leafMaterial, lodLimits, meadowCanopy, mossRegion, mossShootRegion, plantAtlas, plantCutout, plantLayout, plantParts, plantStand, prepareCover, prepareHerbs, prepareSprays, prepareStems, rootRegion, scalePieces, shrubVariants, sprayRegion, sprayTexture, spruce, stemFoot, stemMapping, strips, treeLevels, treeLighting, treeMaterial, treeStride, variantsOf, woodFootprints, woodRegion, woodStride, woodlandModel
- export · [L1](engine/features/vegetation.js#L1) engine/src/grass-field.js, [L2](engine/features/vegetation.js#L2) engine/src/crown-field.js, [L3](engine/features/vegetation.js#L3) engine/src/plant-model.js, [L4](engine/features/vegetation.js#L4) engine/src/plant-stand.js, [L5](engine/features/vegetation.js#L5) engine/src/render/plant-atlas.js, [L6](engine/features/vegetation.js#L6) engine/src/render/plant-cutout.js, [L7](engine/features/vegetation.js#L7) engine/src/render/leaf.js, [L8](engine/features/vegetation.js#L8) engine/src/plant-pieces.js, [L9](engine/features/vegetation.js#L9) engine/src/plant-stems.js, [L10](engine/features/vegetation.js#L10) engine/src/plant-breaks.js, [L11](engine/features/vegetation.js#L11) engine/src/plant-crown.js, [L12](engine/features/vegetation.js#L12) engine/src/shrub.js, [L13](engine/features/vegetation.js#L13) engine/src/landscape/forest.js, [L14](engine/features/vegetation.js#L14) engine/src/landscape/forest-cover.js, [L15](engine/features/vegetation.js#L15) engine/src/landscape/forest-floor.js, [L16](engine/features/vegetation.js#L16) engine/src/landscape/forest-meshes.js, [L17](engine/features/vegetation.js#L17) engine/src/landscape/forest-region.js, [L18](engine/features/vegetation.js#L18) engine/src/landscape/distant-forest.js, [L19](engine/features/vegetation.js#L19) engine/src/landscape/deadwood.js, [L20](engine/features/vegetation.js#L20) engine/src/landscape/wood-region.js, [L21](engine/features/vegetation.js#L21) engine/src/landscape/root-region.js, [L22](engine/features/vegetation.js#L22) engine/src/landscape/moss-region.js, [L23](engine/features/vegetation.js#L23) engine/src/landscape/spray-region.js, [L24](engine/features/vegetation.js#L24) engine/src/landscape/herb-region.js, [L25](engine/features/vegetation.js#L25) engine/src/landscape/meadow-cover.js, [L26](engine/features/vegetation.js#L26) engine/src/landscape/cover-mask.js, [L27](engine/features/vegetation.js#L27) engine/src/landscape/cover-draw.js, [L28](engine/features/vegetation.js#L28) engine/src/landscape/cover-raster.js, [L29](engine/features/vegetation.js#L29) engine/features/flora.js, [L30](engine/features/vegetation.js#L30) engine/features/woodland.js, [L31](engine/features/vegetation.js#L31) engine/src/spruce.js, [L32](engine/features/vegetation.js#L32) engine/src/woodland.js, [L33](engine/features/vegetation.js#L33) engine/src/ivy.js

## [engine/features/water.js](engine/features/water.js)

- Exports · WATER_LOOKS, WATER_QUALITY, bodyLooks, createWater, floatStep, gnoise, seaAt, seaState, sharedWater, waterChanges, waterFloats, waterForces, waterLevel, waterLook, waterPlan, watershedWater
- import · [L1](engine/features/water.js#L1) engine/src/landscape/ground-reader.js, [L2](engine/features/water.js#L2) engine/src/water/looks.js
- export · [L3](engine/features/water.js#L3) engine/src/water/water.js, [L4](engine/features/water.js#L4) engine/src/water/plan.js, [L5](engine/features/water.js#L5) engine/src/water/shared.js, [L6](engine/features/water.js#L6) engine/src/water/changes.js, [L7](engine/features/water.js#L7) engine/src/water/looks.js, [L8](engine/features/water.js#L8) engine/src/water/floating.js, [L9](engine/features/water.js#L9) engine/src/water/sea.js, [L10](engine/features/water.js#L10) engine/src/water/noise.js

## [engine/features/weather-clock.js](engine/features/weather-clock.js)

- Exports · weatherClock

## [engine/features/weather.js](engine/features/weather.js)

- Exports · clearSky, cloudRequest, cloudSystem, dayCycle, dayWeather, daylightAir, daylightSettings, daylightSky, equinoxSun, hdriSky, interpolate, openSky, rainCover, rainStreaks, sampleCycle, sharedWind, skyKey, skyTint, solarDirection, solarPath, starField, starFrame, starSettings, sunDirection, weatherClock, weatherSettings, weatherState
- export · [L2](engine/features/weather.js#L2) engine/src/lighting/day-cycle.js, [L3](engine/features/weather.js#L3) engine/src/lighting/moon.js, [L4](engine/features/weather.js#L4) engine/src/render/shared-wind.js, [L5](engine/features/weather.js#L5) engine/src/clouds/weather-state.js, [L6](engine/features/weather.js#L6) engine/src/clouds/system.js, [L7](engine/features/weather.js#L7) engine/src/clouds/sky-picture.js, [L8](engine/features/weather.js#L8) engine/features/sky.js, [L9](engine/features/weather.js#L9) engine/features/weather-clock.js, [L10](engine/features/weather.js#L10) engine/src/lighting/daylight.js, [L11](engine/features/weather.js#L11) engine/src/clouds/settings.js, [L12](engine/features/weather.js#L12) engine/src/lighting/day-cycle.js, [L13](engine/features/weather.js#L13) engine/src/lighting/star-field.js, [L14](engine/features/weather.js#L14) engine/src/rain.js

## [engine/features/woodland.js](engine/features/woodland.js)

- Exports · woodlandModel
- import · [L1](engine/features/woodland.js#L1) engine/src/plant-model.js, [L2](engine/features/woodland.js#L2) engine/src/render/leaf.js, [L3](engine/features/woodland.js#L3) engine/src/render/surface-gather.js

## [engine/features/world.js](engine/features/world.js)

- Exports · HIGH, WorldParams, createWorld, lightSettings, randomStream, worldPost, worldQuality, worldRenderer
- export · [L3](engine/features/world.js#L3) engine/src/render/world-renderer.js, [L4](engine/features/world.js#L4) engine/src/render/world.js, [L5](engine/features/world.js#L5) engine/src/render/world-settings.js, [L6](engine/features/world.js#L6) engine/src/procedural.js, [L7](engine/features/world.js#L7) engine/src/render/world-settings.js

## [engine/index.js](engine/index.js)

- Exports · BREAKABLE, HIGH, WATER_QUALITY, actorMesh, characterBody, characterMaps, characterRig, characterTextures, createCharacter, createCharacterCrowd, createDestruction, createEngine, createFeelHUD, createFeelHaptics, createFeelSound, createGroundWorld, createLooseGround, createStructure, createWater, createWorld, crownField, dressGround, fabricMaterial, groundChanges, groundCollider, groundLoad, groundMaterial, groundMaterials, groundMatter, groundPress, groundSupport, groundSurface, groundTracks, groundWeather, groundWorldSurface, impactLayer, leafMaterial, loadFeelPresets, loadModel, matchBudgets, mediaLayer, mediaMask, mediaVolume, modelLoader, openMatchPack, plantLayout, plantParts, plantStand, pointPool, pointSet, prepareMatch, readBVH, registerGroundLayout, retargetMotion, sharedWater, skyProbe, sunGrid, sunShadow, surfaceDetail, surfaceGather, surfaceHeightAt, surfaceHeights, surfaceLights, terrainFinish, viewLayer, warmDestruction, waterPlan, worldQuality, worldRenderer
- import · [L32](engine/index.js#L32) engine/src/render/world-loop.js, [L33](engine/index.js#L33) engine/src/view-pass.js, [L34](engine/index.js#L34) engine/src/feel/session.js, [L37](engine/index.js#L37) engine/src/type-cache.js, [L38](engine/index.js#L38) engine/src/uniform-pages.js, [L39](engine/index.js#L39) engine/src/light-buffers.js, [L40](engine/index.js#L40) engine/src/material-limits.js, [L41](engine/index.js#L41) engine/src/pipeline-ready.js, [L42](engine/index.js#L42) engine/src/runtime.js, [L43](engine/index.js#L43) engine/src/streaming.js, [L44](engine/index.js#L44) engine/src/climate.js, [L46](engine/index.js#L46) engine/src/temporal.js, [L47](engine/index.js#L47) engine/src/settings.js, [L48](engine/index.js#L48) engine/src/map.js, [L49](engine/index.js#L49) engine/src/lights.js, [L50](engine/index.js#L50) engine/src/effects.js, [L51](engine/index.js#L51) engine/src/game-fx.js, [L52](engine/index.js#L52) engine/src/feedback.js, [L53](engine/index.js#L53) engine/src/metrics.js, [L54](engine/index.js#L54) engine/src/visibility.js, [L55](engine/index.js#L55) engine/src/actors.js, [L56](engine/index.js#L56) engine/src/cascades.js, [L57](engine/index.js#L57) engine/src/transmission.js, [L58](engine/index.js#L58) engine/src/queries.js
- export · [L1](engine/index.js#L1) engine/src/media.js, [L2](engine/index.js#L2) engine/src/render/impact-layer.js, [L3](engine/index.js#L3) engine/src/render/media-layer.js, [L4](engine/index.js#L4) engine/src/model-loader.js, [L5](engine/index.js#L5) engine/src/render/point-set.js, [L6](engine/index.js#L6) engine/src/render/point-pool.js, [L7](engine/index.js#L7) engine/src/render/surface-gather.js, [L8](engine/index.js#L8) engine/src/scene/surface-heights.js, [L9](engine/index.js#L9) engine/src/scene/surface-detail.js, [L10](engine/index.js#L10) engine/src/scene/fixtures.js, [L11](engine/index.js#L11) engine/src/crown-field.js, [L12](engine/index.js#L12) engine/src/plant-model.js, [L13](engine/index.js#L13) engine/src/plant-stand.js, [L14](engine/index.js#L14) engine/src/scene/motion.js, [L15](engine/index.js#L15) engine/src/characters/index.js, [L16](engine/index.js#L16) engine/src/characters/crowd.js, [L17](engine/index.js#L17) engine/src/character-textures.js, [L18](engine/index.js#L18) engine/src/render/fabric.js, [L19](engine/index.js#L19) engine/src/view-pass.js, [L20](engine/index.js#L20) engine/src/render/leaf.js, [L21](engine/index.js#L21) engine/src/render/world-renderer.js, [L22](engine/index.js#L22) engine/src/render/sun-coverage.js, [L23](engine/index.js#L23) engine/src/render/sky-probe.js, [L24](engine/index.js#L24) engine/src/render/sun-grid.js, [L25](engine/index.js#L25) engine/src/render/world.js, [L26](engine/index.js#L26) engine/src/destruction/destruction.js, [L27](engine/index.js#L27) engine/src/render/world-settings.js, [L28](engine/index.js#L28) engine/src/water/water.js, [L29](engine/index.js#L29) engine/src/water/plan.js, [L30](engine/index.js#L30) engine/src/water/shared.js, [L31](engine/index.js#L31) engine/src/ground/index.js, [L36](engine/index.js#L36) engine/src/feel/index.js, [L444](engine/index.js#L444) engine/src/match.js
- Settings · [preset:65](engine/index.js#L65), [scale:65](engine/index.js#L65), [shadowSize:81](engine/index.js#L81), [screenReflections:104](engine/index.js#L104), [reflectionProbes:104](engine/index.js#L104), [rain:105](engine/index.js#L105), [snowfall:105](engine/index.js#L105), [depthOfField:105](engine/index.js#L105), [motionVectors:105](engine/index.js#L105), [temporalAA:105](engine/index.js#L105), [temporalUpscale:106](engine/index.js#L106), [worldReflections:106](engine/index.js#L106), [hdr:107](engine/index.js#L107), [indirectDraws:108](engine/index.js#L108), [bloom:109](engine/index.js#L109), [reuseAttachments:110](engine/index.js#L110), [reserveHighLayout:111](engine/index.js#L111), [atlas:165](engine/index.js#L165), [streaming:185](engine/index.js#L185), [weather:192](engine/index.js#L192), [timeOfDay:195](engine/index.js#L195), [screenEffects:259](engine/index.js#L259), [actors:281](engine/index.js#L281), [lightning:289](engine/index.js#L289), [twilight:290](engine/index.js#L290), [sun:292](engine/index.js#L292), [storm:292](engine/index.js#L292), [shadows:299](engine/index.js#L299), [sky:302](engine/index.js#L302), [toneMapping:304](engine/index.js#L304), [actorLighting:313](engine/index.js#L313), [viewEffects:321](engine/index.js#L321), [effects:321](engine/index.js#L321), [viewmodel:322](engine/index.js#L322), [handLight:322](engine/index.js#L322), [water:380](engine/index.js#L380), [riverFlow:380](engine/index.js#L380), [shallowWater:380](engine/index.js#L380), [fogFlow:385](engine/index.js#L385), [groundMist:385](engine/index.js#L385), [froxelFog:385](engine/index.js#L385), [volumetrics:385](engine/index.js#L385)

## [engine/server.js](engine/server.js)

- Exports · checkpointQueue, checkpointReader, cloudRequest, contactView, createClient, createFollow, createGroundWorld, createLink, createLooseGround, createMovementWorld, createRooms, createShare, createSim, createSimulation, createStructure, createWebSocketTransport, crowdState, defaultNetworkRules, dryWorld, eyeHeight, floatStep, greenCountry, groundChanges, groundWeather, hostWorld, joinWorld, landscapeSquares, loadNavigation, memoryPage, networkRules, playerRadius, predict, protocolVersion, roomClock, sanitizeInput, sharedWater, snapshot, startWorldServer, waterFloats, waterForces, weatherHost, weatherModule, weatherState, worldClock
- import · [L3](engine/server.js#L3) engine/src/clouds/host.js
- export · [L5](engine/server.js#L5) engine/server/http.js, [L6](engine/server.js#L6) engine/server/rooms.js, [L7](engine/server.js#L7) engine/src/multiplayer/host.js, [L8](engine/server.js#L8) engine/src/multiplayer/checkpoints.js, [L9](engine/server.js#L9) engine/src/multiplayer/index.js, [L10](engine/server.js#L10) engine/src/physics/sim.js, [L11](engine/server.js#L11) engine/src/physics/share.js, [L12](engine/server.js#L12) engine/src/physics/follow.js, [L13](engine/server.js#L13) engine/src/water/shared.js, [L14](engine/server.js#L14) engine/src/water/floating.js, [L15](engine/server.js#L15) engine/src/destruction/structure.js, [L16](engine/server.js#L16) engine/src/ground/simulation.js, [L17](engine/server.js#L17) engine/src/ground/world.js, [L18](engine/server.js#L18) engine/src/ground/changes.js, [L19](engine/server.js#L19) engine/src/ground/climate.js, [L20](engine/server.js#L20) engine/src/physics/landscape.js, [L21](engine/server.js#L21) engine/src/biomes/dry/world.js, [L22](engine/server.js#L22) engine/src/biomes/green/country.js, [L24](engine/server.js#L24) engine/src/clouds/weather-state.js
- lazy · [L34](engine/server.js#L34) engine/server/nav/index.js

## [engine/server/http.js](engine/server/http.js)

- Exports · listen, memoryPage, startWorldServer
- import · [L3](engine/server/http.js#L3) engine/server/socket.js, [L4](engine/server/http.js#L4) engine/server/rooms.js, [L5](engine/server/http.js#L5) engine/src/multiplayer/net/world.js, [L6](engine/server/http.js#L6) engine/src/multiplayer/net/config.js, [L7](engine/server/http.js#L7) engine/src/multiplayer/host.js

## [engine/server/nav/agents.js](engine/server/nav/agents.js)

- Exports · createAgents

## [engine/server/nav/bake.js](engine/server/nav/bake.js)

- Exports · agent, bakeNav, discoverLinks, inputHash, loadNav, meshStats, navVersion, recastConfig, saveNav
- import · [L5](engine/server/nav/bake.js#L5) engine/server/nav/input.js

## [engine/server/nav/index.js](engine/server/nav/index.js)

- Exports · bakeNav, blockers, createAgents, createNav, inputHash, loadNav, meshStats, navDir, navFromMesh, navInput, recastConfig, saveNav, seeded
- import · [L5](engine/server/nav/index.js#L5) engine/server/nav/input.js, [L6](engine/server/nav/index.js#L6) engine/server/nav/bake.js, [L7](engine/server/nav/index.js#L7) engine/server/nav/query.js
- export · [L41](engine/server/nav/index.js#L41) engine/server/nav/bake.js, [L42](engine/server/nav/index.js#L42) engine/server/nav/input.js, [L43](engine/server/nav/index.js#L43) engine/server/nav/query.js, [L44](engine/server/nav/index.js#L44) engine/server/nav/agents.js
- resource · [L9](engine/server/nav/index.js#L9) engine/server/nav/baked/

## [engine/server/nav/input.js](engine/server/nav/input.js)

- Exports · blockers, navDefaults, navInput
- import · [L8](engine/server/nav/input.js#L8) engine/src/multiplayer/net/world.js

## [engine/server/nav/query.js](engine/server/nav/query.js)

- Exports · getNavMeshPositionsAndIndices, importNavMesh, init, navFromMesh, seeded
- import · [L3](engine/server/nav/query.js#L3) engine/server/nav/agents.js

## [engine/server/rooms.js](engine/server/rooms.js)

- Exports · createRooms
- import · [L1](engine/server/rooms.js#L1) engine/src/multiplayer/net/config.js, [L2](engine/server/rooms.js#L2) engine/src/multiplayer/net/simulation.js, [L3](engine/server/rooms.js#L3) engine/src/multiplayer/net/world.js, [L5](engine/server/rooms.js#L5) engine/server/snapshots.js, [L6](engine/server/rooms.js#L6) engine/src/multiplayer/net/codec.js

## [engine/server/snapshots.js](engine/server/snapshots.js)

- Exports · snapshotStream
- import · [L1](engine/server/snapshots.js#L1) engine/src/multiplayer/net/codec.js

## [engine/server/socket.js](engine/server/socket.js)

- Exports · upgrade

## [engine/src/actors.js](engine/src/actors.js)

- Exports · actorLighting
- Settings · [actorEffects:25](engine/src/actors.js#L25)

## [engine/src/aerial.js](engine/src/aerial.js)

- Exports · column, distantAir
- import · [L2](engine/src/aerial.js#L2) engine/src/indirect.js

## [engine/src/aerosols.js](engine/src/aerosols.js)

- Exports · aerosols, lobes, phaseValue

## [engine/src/alpine.js](engine/src/alpine.js)

- Exports · alpineRock, mountainLayer

## [engine/src/aperture.js](engine/src/aperture.js)

- Exports · aperture, apertureSamples, focusScale
- Settings · [preset:29](engine/src/aperture.js#L29), [depthOfField:108](engine/src/aperture.js#L108), [fStop:109](engine/src/aperture.js#L109)

## [engine/src/arrays.js](engine/src/arrays.js)

- Exports · arrays
- import · [L1](engine/src/arrays.js#L1) engine/src/render/three-adapter.js
- resource · [L31](engine/src/arrays.js#L31) engine/src/atlas-worker.js
- Settings · [streaming:85](engine/src/arrays.js#L85)

## [engine/src/atelier.js](engine/src/atelier.js)

- Exports · walls

## [engine/src/atlas-worker.js](engine/src/atlas-worker.js)

- import · [L1](engine/src/atlas-worker.js#L1) engine/src/atelier.js

## [engine/src/atmosphere.js](engine/src/atmosphere.js)

- Exports · atmosphere, fogRange, sliceDistance
- import · [L1](engine/src/atmosphere.js#L1) engine/src/fog-terrain.js, [L5](engine/src/atmosphere.js#L5) engine/src/aerosols.js, [L6](engine/src/atmosphere.js#L6) engine/src/volume-grid.js, [L7](engine/src/atmosphere.js#L7) engine/src/indirect.js, [L8](engine/src/atmosphere.js#L8) engine/src/smoke-detail.js, [L9](engine/src/atmosphere.js#L9) engine/src/mist-flow.js, [L10](engine/src/atmosphere.js#L10) engine/src/hearth.js

## [engine/src/authoring.js](engine/src/authoring.js)

- Exports · budgetFor, checkHook, recipe

## [engine/src/backlight.js](engine/src/backlight.js)

- Exports · backlight, backlightBindings, paintedLight

## [engine/src/bake.js](engine/src/bake.js)

- Exports · bakeMap, compatible, describeBake
- import · [L1](engine/src/bake.js#L1) engine/src/signature.js

## [engine/src/batches.js](engine/src/batches.js)

- Exports · detailFade, staticBatches
- import · [L1](engine/src/batches.js#L1) engine/src/scene/motion.js

## [engine/src/biomes/blend.js](engine/src/biomes/blend.js)

- Exports · biomeBlend
- import · [L1](engine/src/biomes/blend.js#L1) engine/src/landscape/noise.js

## [engine/src/biomes/dry/country.js](engine/src/biomes/dry/country.js)

- Exports · canyonField, desertField, sandstone, savannaField, washAxis
- import · [L1](engine/src/biomes/dry/country.js#L1) engine/src/landscape/noise.js, [L2](engine/src/biomes/dry/country.js#L2) engine/src/landscape/strata.js, [L3](engine/src/biomes/dry/country.js#L3) engine/src/biomes/dry/forms.js

## [engine/src/biomes/dry/cover.js](engine/src/biomes/dry/cover.js)

- Exports · dryCover, dryModels
- import · [L3](engine/src/biomes/dry/cover.js#L3) engine/src/crown-field.js, [L4](engine/src/biomes/dry/cover.js#L4) engine/src/render/changes.js, [L5](engine/src/biomes/dry/cover.js#L5) engine/src/render/wind.js, [L6](engine/src/biomes/dry/cover.js#L6) engine/src/render/placement-motion.js, [L7](engine/src/biomes/dry/cover.js#L7) engine/src/landscape/instance-pages.js, [L8](engine/src/biomes/dry/cover.js#L8) engine/src/landscape/region.js, [L9](engine/src/biomes/dry/cover.js#L9) engine/src/landscape/stone-form.js, [L10](engine/src/biomes/dry/cover.js#L10) engine/src/landscape/stone-material.js, [L11](engine/src/biomes/dry/cover.js#L11) engine/src/landscape/leaf-veins.js, [L12](engine/src/biomes/dry/cover.js#L12) engine/src/biomes/dry/plants.js, [L13](engine/src/biomes/dry/cover.js#L13) engine/src/biomes/dry/scatter.js
- resource · [L99](engine/src/biomes/dry/cover.js#L99) engine/src/biomes/dry/scatter-worker.js

## [engine/src/biomes/dry/forms.js](engine/src/biomes/dry/forms.js)

- Exports · duneField, mix, ramp, sandSection
- import · [L1](engine/src/biomes/dry/forms.js#L1) engine/src/landscape/noise.js

## [engine/src/biomes/dry/index.js](engine/src/biomes/dry/index.js)

- Exports · biomeBlend, dryBiomes, dryLandscape, dryWorld
- import · [L2](engine/src/biomes/dry/index.js#L2) engine/src/lighting/horizon.js, [L3](engine/src/biomes/dry/index.js#L3) engine/src/render/shared-wind.js, [L4](engine/src/biomes/dry/index.js#L4) engine/src/render/changes.js, [L5](engine/src/biomes/dry/index.js#L5) engine/src/biomes/dry/land.js, [L6](engine/src/biomes/dry/index.js#L6) engine/src/biomes/dry/cover.js
- export · [L8](engine/src/biomes/dry/index.js#L8) engine/src/biomes/dry/world.js, [L9](engine/src/biomes/dry/index.js#L9) engine/src/biomes/blend.js

## [engine/src/biomes/dry/land.js](engine/src/biomes/dry/land.js)

- Exports · dryLand, dryLightGrid
- import · [L2](engine/src/biomes/dry/land.js#L2) engine/src/landscape/landscape.js, [L3](engine/src/biomes/dry/land.js#L3) engine/src/landscape/generate.js, [L4](engine/src/biomes/dry/land.js#L4) engine/src/landscape/tile-worker.js, [L5](engine/src/biomes/dry/land.js#L5) engine/src/render/static-placement.js, [L6](engine/src/biomes/dry/land.js#L6) engine/src/worker-task.js, [L7](engine/src/biomes/dry/land.js#L7) engine/src/biomes/dry/source.js, [L8](engine/src/biomes/dry/land.js#L8) engine/src/biomes/dry/surface.js
- resource · [L10](engine/src/biomes/dry/land.js#L10) engine/src/biomes/dry/patch-worker.js

## [engine/src/biomes/dry/patch-worker.js](engine/src/biomes/dry/patch-worker.js)

- import · [L1](engine/src/biomes/dry/patch-worker.js#L1) engine/src/landscape/tile-worker.js, [L2](engine/src/biomes/dry/patch-worker.js#L2) engine/src/landscape/generate.js, [L3](engine/src/biomes/dry/patch-worker.js#L3) engine/src/biomes/dry/source.js, [L4](engine/src/biomes/dry/patch-worker.js#L4) engine/src/biomes/dry/world.js

## [engine/src/biomes/dry/plants.js](engine/src/biomes/dry/plants.js)

- Exports · straw, thorn
- import · [L2](engine/src/biomes/dry/plants.js#L2) engine/src/landscape/grass-seed.js, [L3](engine/src/biomes/dry/plants.js#L3) engine/src/landscape/leaf-veins.js, [L4](engine/src/biomes/dry/plants.js#L4) engine/src/landscape/plant-shape.js, [L5](engine/src/biomes/dry/plants.js#L5) engine/src/landscape/noise.js

## [engine/src/biomes/dry/scatter-worker.js](engine/src/biomes/dry/scatter-worker.js)

- import · [L1](engine/src/biomes/dry/scatter-worker.js#L1) engine/src/biomes/dry/scatter.js, [L2](engine/src/biomes/dry/scatter-worker.js#L2) engine/src/biomes/dry/world.js, [L3](engine/src/biomes/dry/scatter-worker.js#L3) engine/src/kept-answers.js

## [engine/src/biomes/dry/scatter.js](engine/src/biomes/dry/scatter.js)

- Exports · dryScatter, populations, scatterRows, stride
- import · [L1](engine/src/biomes/dry/scatter.js#L1) engine/src/landscape/noise.js, [L2](engine/src/biomes/dry/scatter.js#L2) engine/src/terrain/collision.js, [L3](engine/src/biomes/dry/scatter.js#L3) engine/src/biomes/dry/forms.js, [L4](engine/src/biomes/dry/scatter.js#L4) engine/src/biomes/dry/source.js

## [engine/src/biomes/dry/source.js](engine/src/biomes/dry/source.js)

- Exports · dryManifest, drySource, lightGrid, terrainSpan
- import · [L1](engine/src/biomes/dry/source.js#L1) engine/src/landscape/codec.js, [L2](engine/src/biomes/dry/source.js#L2) engine/src/landscape/terrain-maps.js
- Settings · [biome:18](engine/src/biomes/dry/source.js#L18), [datum:22](engine/src/biomes/dry/source.js#L22), [relief:23](engine/src/biomes/dry/source.js#L23)

## [engine/src/biomes/dry/surface.js](engine/src/biomes/dry/surface.js)

- Exports · drySurface
- import · [L3](engine/src/biomes/dry/surface.js#L3) engine/src/landscape/noise.js, [L4](engine/src/biomes/dry/surface.js#L4) engine/src/landscape/strata.js, [L5](engine/src/biomes/dry/surface.js#L5) engine/src/render/layer-sample.js, [L6](engine/src/biomes/dry/surface.js#L6) engine/src/biomes/dry/country.js

## [engine/src/biomes/dry/world.js](engine/src/biomes/dry/world.js)

- Exports · dryBiomes, dryWorld
- import · [L1](engine/src/biomes/dry/world.js#L1) engine/src/biomes/blend.js, [L2](engine/src/biomes/dry/world.js#L2) engine/src/landscape/noise.js, [L3](engine/src/biomes/dry/world.js#L3) engine/src/biomes/dry/forms.js, [L4](engine/src/biomes/dry/world.js#L4) engine/src/biomes/dry/country.js
- Settings · [pool:68](engine/src/biomes/dry/world.js#L68)

## [engine/src/biomes/green/canopy.js](engine/src/biomes/green/canopy.js)

- Exports · canopy, treePage
- import · [L2](engine/src/biomes/green/canopy.js#L2) engine/src/landscape/forest.js, [L3](engine/src/biomes/green/canopy.js#L3) engine/src/landscape/region.js, [L4](engine/src/biomes/green/canopy.js#L4) engine/src/landscape/forest-meshes.js, [L5](engine/src/biomes/green/canopy.js#L5) engine/src/landscape/distant-forest.js, [L6](engine/src/biomes/green/canopy.js#L6) engine/src/render/plant-atlas.js

## [engine/src/biomes/green/country.js](engine/src/biomes/green/country.js)

- Exports · greenBiomes, greenCountry, greenSource, ramp
- import · [L1](engine/src/biomes/green/country.js#L1) engine/src/biomes/blend.js, [L2](engine/src/biomes/green/country.js#L2) engine/src/landscape/noise.js

## [engine/src/biomes/green/forest.js](engine/src/biomes/green/forest.js)

- Exports · autumn, elephantEar, jungle, leaves
- import · [L1](engine/src/biomes/green/forest.js#L1) engine/src/landscape/plant-shape.js, [L2](engine/src/biomes/green/forest.js#L2) engine/src/landscape/lady-fern.js, [L3](engine/src/biomes/green/forest.js#L3) engine/src/landscape/noise.js, [L4](engine/src/biomes/green/forest.js#L4) engine/src/biomes/green/country.js, [L5](engine/src/biomes/green/forest.js#L5) engine/src/biomes/green/woods.js

## [engine/src/biomes/green/index.js](engine/src/biomes/green/index.js)

- Exports · greenBiomes, greenCountry, greenLandscape
- import · [L2](engine/src/biomes/green/index.js#L2) engine/src/biomes/green/country.js, [L3](engine/src/biomes/green/index.js#L3) engine/src/landscape/landscape.js, [L4](engine/src/biomes/green/index.js#L4) engine/src/biomes/green/source.js, [L5](engine/src/biomes/green/index.js#L5) engine/src/biomes/green/surface.js, [L6](engine/src/biomes/green/index.js#L6) engine/src/biomes/green/plants.js
- export · [L7](engine/src/biomes/green/index.js#L7) engine/src/biomes/green/country.js

## [engine/src/biomes/green/plants.js](engine/src/biomes/green/plants.js)

- Exports · populate, populations
- import · [L2](engine/src/biomes/green/plants.js#L2) engine/src/landscape/instance-pages.js, [L3](engine/src/biomes/green/plants.js#L3) engine/src/render/wind.js, [L4](engine/src/biomes/green/plants.js#L4) engine/src/render/placement-motion.js, [L5](engine/src/biomes/green/plants.js#L5) engine/src/crown-field.js, [L6](engine/src/biomes/green/plants.js#L6) engine/src/landscape/noise.js, [L7](engine/src/biomes/green/plants.js#L7) engine/src/landscape/short-fescue.js, [L8](engine/src/biomes/green/plants.js#L8) engine/src/landscape/feather-moss.js, [L9](engine/src/biomes/green/plants.js#L9) engine/src/biomes/green/reed.js, [L10](engine/src/biomes/green/plants.js#L10) engine/src/biomes/green/country.js, [L11](engine/src/biomes/green/plants.js#L11) engine/src/biomes/green/woods.js, [L12](engine/src/biomes/green/plants.js#L12) engine/src/biomes/green/tundra.js, [L13](engine/src/biomes/green/plants.js#L13) engine/src/biomes/green/forest.js, [L14](engine/src/biomes/green/plants.js#L14) engine/src/biomes/green/surface.js, [L15](engine/src/biomes/green/plants.js#L15) engine/src/biomes/green/canopy.js

## [engine/src/biomes/green/reed.js](engine/src/biomes/green/reed.js)

- Exports · lily, reed, reedBed
- import · [L1](engine/src/biomes/green/reed.js#L1) engine/src/landscape/plant-shape.js, [L2](engine/src/biomes/green/reed.js#L2) engine/src/landscape/noise.js

## [engine/src/biomes/green/source.js](engine/src/biomes/green/source.js)

- Exports · greenGround, greenSource
- import · [L1](engine/src/biomes/green/source.js#L1) engine/src/biomes/green/country.js, [L2](engine/src/biomes/green/source.js#L2) engine/src/terrain/collision.js, [L3](engine/src/biomes/green/source.js#L3) engine/src/landscape/terrain-maps.js, [L4](engine/src/biomes/green/source.js#L4) engine/src/landscape/generate.js, [L5](engine/src/biomes/green/source.js#L5) engine/src/landscape/tile-worker.js
- resource · [L41](engine/src/biomes/green/source.js#L41) engine/src/biomes/green/tile-worker.js

## [engine/src/biomes/green/surface.js](engine/src/biomes/green/surface.js)

- Exports · detailSurface, soil
- import · [L2](engine/src/biomes/green/surface.js#L2) engine/src/render/layer-sample.js

## [engine/src/biomes/green/tile-worker.js](engine/src/biomes/green/tile-worker.js)

- import · [L1](engine/src/biomes/green/tile-worker.js#L1) engine/src/landscape/tile-worker.js, [L2](engine/src/biomes/green/tile-worker.js#L2) engine/src/landscape/generate.js, [L3](engine/src/biomes/green/tile-worker.js#L3) engine/src/biomes/green/country.js

## [engine/src/biomes/green/tundra.js](engine/src/biomes/green/tundra.js)

- Exports · erratic, tundra
- import · [L2](engine/src/biomes/green/tundra.js#L2) engine/src/landscape/stone-form.js, [L3](engine/src/biomes/green/tundra.js#L3) engine/src/landscape/mountain-heath.js, [L4](engine/src/biomes/green/tundra.js#L4) engine/src/landscape/mountain-avens.js, [L5](engine/src/biomes/green/tundra.js#L5) engine/src/landscape/short-fescue.js, [L6](engine/src/biomes/green/tundra.js#L6) engine/src/landscape/noise.js, [L7](engine/src/biomes/green/tundra.js#L7) engine/src/biomes/green/country.js

## [engine/src/biomes/green/woods.js](engine/src/biomes/green/woods.js)

- Exports · broadleaf, twigTexture
- import · [L2](engine/src/biomes/green/woods.js#L2) engine/src/landscape/plant-shape.js, [L3](engine/src/biomes/green/woods.js#L3) engine/src/landscape/noise.js

## [engine/src/bracken.js](engine/src/bracken.js)

- Exports · bracken
- import · [L3](engine/src/bracken.js#L3) engine/src/valley.js, [L4](engine/src/bracken.js#L4) engine/src/deformation.js

## [engine/src/breakers.js](engine/src/breakers.js)

- Exports · bands, cells, waves, whitewater

## [engine/src/cascades.js](engine/src/cascades.js)

- Exports · cascades, snapTarget
- Settings · [shadowSize:23](engine/src/cascades.js#L23), [preset:23](engine/src/cascades.js#L23), [shadows:74](engine/src/cascades.js#L74), [sun:74](engine/src/cascades.js#L74), [cascadedShadows:74](engine/src/cascades.js#L74)

## [engine/src/caustics.js](engine/src/caustics.js)

- Exports · focus, focusGain, reflectedLight
- import · [L2](engine/src/caustics.js#L2) engine/src/breakers.js

## [engine/src/character-textures.js](engine/src/character-textures.js)

- Exports · chainBytes, characterMaps, characterTextures, uvDensity
- import · [L1](engine/src/character-textures.js#L1) engine/src/detail-pool.js, [L2](engine/src/character-textures.js#L2) engine/src/texture-package.js, [L3](engine/src/character-textures.js#L3) engine/src/render/device-profile.js, [L4](engine/src/character-textures.js#L4) engine/src/render/texture-uploads.js

## [engine/src/characters/crowd-pose.js](engine/src/characters/crowd-pose.js)

- Exports · crowdPose
- import · [L3](engine/src/characters/crowd-pose.js#L3) engine/src/characters/steps.js

## [engine/src/characters/crowd.js](engine/src/characters/crowd.js)

- Exports · createCharacterCrowd
- import · [L2](engine/src/characters/crowd.js#L2) engine/src/crowd.js, [L3](engine/src/characters/crowd.js#L3) engine/src/scene/motion.js, [L4](engine/src/characters/crowd.js#L4) engine/src/characters/index.js, [L5](engine/src/characters/crowd.js#L5) engine/src/characters/near.js, [L6](engine/src/characters/crowd.js#L6) engine/src/characters/stride.js, [L7](engine/src/characters/crowd.js#L7) engine/src/characters/crowd-pose.js, [L8](engine/src/characters/crowd.js#L8) engine/src/characters/supports.js

## [engine/src/characters/feet.js](engine/src/characters/feet.js)

- Exports · footPlacement

## [engine/src/characters/import.js](engine/src/characters/import.js)

- Exports · characterBody
- import · [L3](engine/src/characters/import.js#L3) engine/src/model-loader.js, [L4](engine/src/characters/import.js#L4) engine/src/scene/motion.js, [L5](engine/src/characters/import.js#L5) engine/src/characters/materials.js

## [engine/src/characters/index.js](engine/src/characters/index.js)

- Exports · characterAsset, characterBody, characterRig, createCharacter, readBVH, retargetMotion
- import · [L2](engine/src/characters/index.js#L2) engine/src/characters/import.js, [L3](engine/src/characters/index.js#L3) engine/src/characters/rig.js, [L4](engine/src/characters/index.js#L4) engine/src/model-loader.js, [L5](engine/src/characters/index.js#L5) engine/src/characters/feet.js, [L6](engine/src/characters/index.js#L6) engine/src/characters/stride.js, [L7](engine/src/characters/index.js#L7) engine/src/characters/secondary.js

## [engine/src/characters/materials.js](engine/src/characters/materials.js)

- Exports · characterMaterial
- import · [L3](engine/src/characters/materials.js#L3) engine/src/render/fabric.js, [L4](engine/src/characters/materials.js#L4) engine/src/render/dielectric.js, [L5](engine/src/characters/materials.js#L5) engine/src/render/subsurface.js

## [engine/src/characters/near.js](engine/src/characters/near.js)

- Exports · nearCharacters
- import · [L2](engine/src/characters/near.js#L2) engine/src/characters/index.js

## [engine/src/characters/rig.js](engine/src/characters/rig.js)

- Exports · characterRig, retargetMotion

## [engine/src/characters/secondary.js](engine/src/characters/secondary.js)

- Exports · secondaryPose

## [engine/src/characters/steps.js](engine/src/characters/steps.js)

- Exports · bakeStep, pivotStep, poseStep
- import · [L1](engine/src/characters/steps.js#L1) engine/src/characters/stride.js

## [engine/src/characters/stride.js](engine/src/characters/stride.js)

- Exports · arcChord, inPlaceCycle, movementAt

## [engine/src/characters/supports.js](engine/src/characters/supports.js)

- Exports · bakeSupports, supportHeight
- import · [L1](engine/src/characters/supports.js#L1) engine/src/crowd.js, [L2](engine/src/characters/supports.js#L2) engine/src/characters/feet.js, [L3](engine/src/characters/supports.js#L3) engine/src/characters/steps.js

## [engine/src/chunk-worker.js](engine/src/chunk-worker.js)

- import · [L1](engine/src/chunk-worker.js#L1) engine/src/chunk.js

## [engine/src/chunk.js](engine/src/chunk.js)

- Exports · decodePage, digestHex, readPage, verifyPage

## [engine/src/climate.js](engine/src/climate.js)

- Exports · airProfile, climateControls, flash, preserveOnPreset, sceneOptions, weatherFor, weatherKeys, weatherStates

## [engine/src/cloud-banks.js](engine/src/cloud-banks.js)

- Exports · cloudLighting, cloudOrders, iceVeil

## [engine/src/cloud-field.js](engine/src/cloud-field.js)

- Exports · cloudField, cloudTile, daylightFit, domeSchedule, liveDomeSchedule, opticalDepth

## [engine/src/cloud-texture.js](engine/src/cloud-texture.js)

- Exports · cloudTexture, drawStrip
- import · [L2](engine/src/cloud-texture.js#L2) engine/src/cloud-field.js

## [engine/src/clouds/air.js](engine/src/clouds/air.js)

- Exports · AIR_BYTES, VEIL, WHOLE, airResources, airView, airWgsl, inner, outer, viewWgsl
- import · [L2](engine/src/clouds/air.js#L2) engine/src/lighting/scattering.js

## [engine/src/clouds/answers.js](engine/src/clouds/answers.js)

- Exports · weatherAnswers, weatherDesk
- import · [L1](engine/src/clouds/answers.js#L1) engine/src/clouds/space-wgsl.js, [L2](engine/src/clouds/answers.js#L2) engine/src/clouds/lightning.js, [L3](engine/src/clouds/answers.js#L3) engine/src/clouds/wind.js, [L4](engine/src/clouds/answers.js#L4) engine/src/clouds/bolt.js, [L5](engine/src/clouds/answers.js#L5) engine/src/clouds/weather-state.js, [L6](engine/src/clouds/answers.js#L6) engine/src/clouds/ground.js

## [engine/src/clouds/bolt.js](engine/src/clouds/bolt.js)

- Exports · PIECES, channel, footOf, landHeight, landLevel
- import · [L1](engine/src/clouds/bolt.js#L1) engine/src/clouds/lightning.js

## [engine/src/clouds/core-worker.js](engine/src/clouds/core-worker.js)

- import · [L3](engine/src/clouds/core-worker.js#L3) engine/src/clouds/core.js

## [engine/src/clouds/core.js](engine/src/clouds/core.js)

- Exports · answer, cloudCrew, memoryOf, weatherCore, weatherMap, weatherModule
- import · [L1](engine/src/clouds/core.js#L1) engine/src/clouds/space-wgsl.js, [L2](engine/src/clouds/core.js#L2) engine/src/clouds/systems.js, [L3](engine/src/clouds/core.js#L3) engine/src/clouds/weather-state.js, [L4](engine/src/clouds/core.js#L4) engine/src/clouds/wind.js
- resource · [L7](engine/src/clouds/core.js#L7) engine/src/clouds/weather.wasm, [L355](engine/src/clouds/core.js#L355) engine/src/clouds/core-worker.js

## [engine/src/clouds/dome.js](engine/src/clouds/dome.js)

- Exports · DOME, cloudDome, domeRead
- import · [L1](engine/src/clouds/dome.js#L1) engine/src/clouds/view.js

## [engine/src/clouds/flash-light.js](engine/src/clouds/flash-light.js)

- Exports · flashLight
- import · [L1](engine/src/clouds/flash-light.js#L1) engine/src/clouds/space-wgsl.js, [L2](engine/src/clouds/flash-light.js#L2) engine/src/clouds/march-wgsl.js, [L3](engine/src/clouds/flash-light.js#L3) engine/src/clouds/flash-wgsl.js

## [engine/src/clouds/flash-view.js](engine/src/clouds/flash-view.js)

- Exports · flashView
- import · [L3](engine/src/clouds/flash-view.js#L3) engine/src/clouds/bolt.js, [L4](engine/src/clouds/flash-view.js#L4) engine/src/clouds/region-light.js

## [engine/src/clouds/flash-wgsl.js](engine/src/clouds/flash-wgsl.js)

- Exports · SPREAD, flashWgsl

## [engine/src/clouds/ground.js](engine/src/clouds/ground.js)

- Exports · HOLDS, wetGround
- import · [L1](engine/src/clouds/ground.js#L1) engine/src/clouds/wind.js, [L2](engine/src/clouds/ground.js#L2) engine/src/clouds/weather-state.js

## [engine/src/clouds/hdr.js](engine/src/clouds/hdr.js)

- Exports · hdrWriter, readHdr

## [engine/src/clouds/host.js](engine/src/clouds/host.js)

- Exports · weatherHost, weatherModule
- import · [L1](engine/src/clouds/host.js#L1) engine/src/clouds/core.js, [L2](engine/src/clouds/host.js#L2) engine/src/clouds/weather-state.js, [L3](engine/src/clouds/host.js#L3) engine/src/clouds/answers.js, [L4](engine/src/clouds/host.js#L4) engine/src/clouds/bolt.js
- export · [L5](engine/src/clouds/host.js#L5) engine/src/clouds/core.js

## [engine/src/clouds/kinds.js](engine/src/clouds/kinds.js)

- Exports · CLIMATE, DIALS, FRONTS, KINDS, LIMITS, ORDER, alike, between, coreRules, highWinds, weatherNumbers
- import · [L1](engine/src/clouds/kinds.js#L1) engine/src/clouds/systems.js

## [engine/src/clouds/light-wgsl.js](engine/src/clouds/light-wgsl.js)

- Exports · lightWgsl, ridgeWgsl

## [engine/src/clouds/light.js](engine/src/clouds/light.js)

- Exports · DAMP, HEIGHTS, LOOK, SKY_ROWS, SKY_VALUES, dampAt, horizon, keptSkyLight, lampOf, landLight, levelOf, relight, skyLight, skyValues
- import · [L1](engine/src/clouds/light.js#L1) engine/src/lighting/scattering.js, [L2](engine/src/clouds/light.js#L2) engine/src/clouds/space-wgsl.js

## [engine/src/clouds/lightning.js](engine/src/clouds/lightning.js)

- Exports · BEAT, flashAt, flashesBetween, share
- import · [L1](engine/src/clouds/lightning.js#L1) engine/src/clouds/space-wgsl.js, [L2](engine/src/clouds/lightning.js#L2) engine/src/clouds/wind.js

## [engine/src/clouds/march-wgsl.js](engine/src/clouds/march-wgsl.js)

- Exports · pathWgsl, readerWgsl, seenWgsl, shadeWgsl
- import · [L1](engine/src/clouds/march-wgsl.js#L1) engine/src/clouds/space-wgsl.js, [L2](engine/src/clouds/march-wgsl.js#L2) engine/src/lighting/scattering.js, [L3](engine/src/clouds/march-wgsl.js#L3) engine/src/clouds/air.js, [L4](engine/src/clouds/march-wgsl.js#L4) engine/src/clouds/light.js, [L5](engine/src/clouds/march-wgsl.js#L5) engine/src/clouds/flash-wgsl.js

## [engine/src/clouds/noise.js](engine/src/clouds/noise.js)

- Exports · DETAIL, detailNoise, hashWgsl

## [engine/src/clouds/paint.js](engine/src/clouds/paint.js)

- Exports · BLOCK, NEAR, STEP, TWICE, WIDE, behindWgsl, gainOf, sharedWgsl, skyPainter
- import · [L1](engine/src/clouds/paint.js#L1) engine/src/clouds/view.js

## [engine/src/clouds/rain-view.js](engine/src/clouds/rain-view.js)

- Exports · dropOf, rainView

## [engine/src/clouds/region-light.js](engine/src/clouds/region-light.js)

- Exports · RegionLight, country
- import · [L3](engine/src/clouds/region-light.js#L3) engine/src/render/per-render.js

## [engine/src/clouds/region.js](engine/src/clouds/region.js)

- Exports · REGION, cloudRegion, fromLand, shares
- import · [L1](engine/src/clouds/region.js#L1) engine/src/clouds/view.js

## [engine/src/clouds/ridges.js](engine/src/clouds/ridges.js)

- Exports · RIDGES, ridgeGrid, ridgeShadow

## [engine/src/clouds/schedule.js](engine/src/clouds/schedule.js)

- Exports · LEAP, cloudSchedule, gazeOf
- import · [L1](engine/src/clouds/schedule.js#L1) engine/src/clouds/space-wgsl.js

## [engine/src/clouds/settings.js](engine/src/clouds/settings.js)

- Exports · weatherSettings
- import · [L1](engine/src/clouds/settings.js#L1) engine/src/clouds/kinds.js

## [engine/src/clouds/shade-read.js](engine/src/clouds/shade-read.js)

- Exports · BELOW, CRISP, FAR, HIGH, MORE, PICTURES, SHADE, SHORT, shadeCells, shadeRead, shadeSampled
- import · [L1](engine/src/clouds/shade-read.js#L1) engine/src/clouds/space-wgsl.js

## [engine/src/clouds/shade.js](engine/src/clouds/shade.js)

- Exports · FAR, SHADE, cloudShade
- import · [L1](engine/src/clouds/shade.js#L1) engine/src/clouds/view.js, [L2](engine/src/clouds/shade.js#L2) engine/src/clouds/space-wgsl.js, [L3](engine/src/clouds/shade.js#L3) engine/src/clouds/space.js, [L4](engine/src/clouds/shade.js#L4) engine/src/clouds/shade-read.js

## [engine/src/clouds/sheet-wgsl.js](engine/src/clouds/sheet-wgsl.js)

- Exports · placeAloft, sheetWgsl
- import · [L1](engine/src/clouds/sheet-wgsl.js#L1) engine/src/clouds/space-wgsl.js

## [engine/src/clouds/sky-file.js](engine/src/clouds/sky-file.js)

- Exports · saveSky
- import · [L3](engine/src/clouds/sky-file.js#L3) engine/src/clouds/paint.js, [L4](engine/src/clouds/sky-file.js#L4) engine/src/clouds/hdr.js, [L5](engine/src/clouds/sky-file.js#L5) engine/src/lighting/scattering.js, [L6](engine/src/clouds/sky-file.js#L6) engine/src/clouds/three-clouds.js

## [engine/src/clouds/sky-picture.js](engine/src/clouds/sky-picture.js)

- Exports · openSky, pack, skyClouds, skyTables
- import · [L3](engine/src/clouds/sky-picture.js#L3) engine/src/clouds/hdr.js, [L4](engine/src/clouds/sky-picture.js#L4) engine/src/clouds/core.js, [L5](engine/src/clouds/sky-picture.js#L5) engine/src/clouds/weather-state.js, [L6](engine/src/clouds/sky-picture.js#L6) engine/src/clouds/answers.js, [L7](engine/src/clouds/sky-picture.js#L7) engine/src/clouds/wind.js, [L8](engine/src/clouds/sky-picture.js#L8) engine/src/clouds/system.js, [L9](engine/src/clouds/sky-picture.js#L9) engine/src/clouds/region-light.js, [L10](engine/src/clouds/sky-picture.js#L10) engine/src/lighting/scattering.js, [L11](engine/src/clouds/sky-picture.js#L11) engine/src/clouds/three-clouds.js

## [engine/src/clouds/space-wgsl.js](engine/src/clouds/space-wgsl.js)

- Exports · DENSE, GRID, HARDEST, LOOKS, bodyWgsl, densityWgsl, fieldWgsl, layerAltitude, spaceWgsl

## [engine/src/clouds/space.js](engine/src/clouds/space.js)

- Exports · BUBBLE_WORDS, LOW, REACH, SKY_BYTES, beyondWgsl, cloudSpace, roundsOf
- import · [L1](engine/src/clouds/space.js#L1) engine/src/clouds/light.js, [L2](engine/src/clouds/space.js#L2) engine/src/clouds/space-wgsl.js, [L3](engine/src/clouds/space.js#L3) engine/src/clouds/light-wgsl.js, [L4](engine/src/clouds/space.js#L4) engine/src/clouds/noise.js, [L5](engine/src/clouds/space.js#L5) engine/src/clouds/weather-map.js

## [engine/src/clouds/still-look.js](engine/src/clouds/still-look.js)

- Exports · lookWgsl, stillShown
- import · [L1](engine/src/clouds/still-look.js#L1) engine/src/clouds/air.js, [L2](engine/src/clouds/still-look.js#L2) engine/src/clouds/paint.js

## [engine/src/clouds/still-meter.js](engine/src/clouds/still-meter.js)

- Exports · stillMeter
- import · [L1](engine/src/clouds/still-meter.js#L1) engine/src/clouds/still-look.js

## [engine/src/clouds/still.js](engine/src/clouds/still.js)

- Exports · STILL, stillSize, stillSky
- import · [L1](engine/src/clouds/still.js#L1) engine/src/clouds/paint.js, [L2](engine/src/clouds/still.js#L2) engine/src/clouds/schedule.js, [L3](engine/src/clouds/still.js#L3) engine/src/lighting/scattering.js

## [engine/src/clouds/system.js](engine/src/clouds/system.js)

- Exports · QUALITY, cloudSystem
- import · [L1](engine/src/clouds/system.js#L1) engine/src/lighting/scattering.js, [L2](engine/src/clouds/system.js#L2) engine/src/clouds/space-wgsl.js, [L3](engine/src/clouds/system.js#L3) engine/src/clouds/space.js, [L4](engine/src/clouds/system.js#L4) engine/src/clouds/air.js, [L5](engine/src/clouds/system.js#L5) engine/src/clouds/core.js, [L6](engine/src/clouds/system.js#L6) engine/src/clouds/view.js, [L7](engine/src/clouds/system.js#L7) engine/src/clouds/shade.js, [L8](engine/src/clouds/system.js#L8) engine/src/clouds/dome.js, [L9](engine/src/clouds/system.js#L9) engine/src/clouds/region.js, [L10](engine/src/clouds/system.js#L10) engine/src/clouds/ridges.js, [L11](engine/src/clouds/system.js#L11) engine/src/clouds/schedule.js, [L12](engine/src/clouds/system.js#L12) engine/src/clouds/lightning.js, [L13](engine/src/clouds/system.js#L13) engine/src/clouds/flash-light.js, [L14](engine/src/clouds/system.js#L14) engine/src/clouds/wind.js, [L15](engine/src/clouds/system.js#L15) engine/src/clouds/bolt.js, [L16](engine/src/clouds/system.js#L16) engine/src/clouds/answers.js, [L17](engine/src/clouds/system.js#L17) engine/src/clouds/sheet-wgsl.js, [L18](engine/src/clouds/system.js#L18) engine/src/clouds/light.js

## [engine/src/clouds/systems.js](engine/src/clouds/systems.js)

- Exports · STORMS, STROKE, SYSTEM_KINDS, nearest, placedStorms, placedStroke, strokesOf, systemsAt
- import · [L1](engine/src/clouds/systems.js#L1) engine/src/clouds/space-wgsl.js

## [engine/src/clouds/three-clouds.js](engine/src/clouds/three-clouds.js)

- Exports · cloudPicture, cloudRequest, landLevel, raw, skyClouds
- import · [L3](engine/src/clouds/three-clouds.js#L3) engine/src/clouds/system.js, [L4](engine/src/clouds/three-clouds.js#L4) engine/src/clouds/light.js, [L5](engine/src/clouds/three-clouds.js#L5) engine/src/clouds/answers.js, [L6](engine/src/clouds/three-clouds.js#L6) engine/src/clouds/wind.js, [L9](engine/src/clouds/three-clouds.js#L9) engine/src/clouds/air.js, [L10](engine/src/clouds/three-clouds.js#L10) engine/src/clouds/view.js, [L11](engine/src/clouds/three-clouds.js#L11) engine/src/clouds/shade-read.js, [L12](engine/src/clouds/three-clouds.js#L12) engine/src/clouds/dome.js, [L13](engine/src/clouds/three-clouds.js#L13) engine/src/clouds/schedule.js, [L14](engine/src/clouds/three-clouds.js#L14) engine/src/clouds/flash-view.js, [L15](engine/src/clouds/three-clouds.js#L15) engine/src/clouds/rain-view.js, [L16](engine/src/clouds/three-clouds.js#L16) engine/src/clouds/still.js, [L17](engine/src/clouds/three-clouds.js#L17) engine/src/clouds/still-meter.js, [L18](engine/src/clouds/three-clouds.js#L18) engine/src/clouds/still-look.js, [L19](engine/src/clouds/three-clouds.js#L19) engine/src/clouds/paint.js, [L20](engine/src/clouds/three-clouds.js#L20) engine/src/clouds/region-light.js, [L21](engine/src/clouds/three-clouds.js#L21) engine/src/lighting/scattering.js, [L22](engine/src/clouds/three-clouds.js#L22) engine/src/lighting/moon.js, [L23](engine/src/clouds/three-clouds.js#L23) engine/src/lighting/night.js, [L24](engine/src/clouds/three-clouds.js#L24) engine/src/lighting/cloud-shadow.js, [L25](engine/src/clouds/three-clouds.js#L25) engine/src/lighting/sun-light.js, [L26](engine/src/clouds/three-clouds.js#L26) engine/src/render/per-render.js, [L27](engine/src/clouds/three-clouds.js#L27) engine/src/render/veil.js
- export · [L7](engine/src/clouds/three-clouds.js#L7) engine/src/clouds/weather-state.js, [L8](engine/src/clouds/three-clouds.js#L8) engine/src/clouds/bolt.js

## [engine/src/clouds/view.js](engine/src/clouds/view.js)

- Exports · FRAME_BYTES, cloudView, cloudsWgsl, hasteOf, sparkWgsl, traceShader
- import · [L1](engine/src/clouds/view.js#L1) engine/src/clouds/space-wgsl.js, [L2](engine/src/clouds/view.js#L2) engine/src/clouds/light-wgsl.js, [L3](engine/src/clouds/view.js#L3) engine/src/clouds/march-wgsl.js, [L4](engine/src/clouds/view.js#L4) engine/src/clouds/sheet-wgsl.js, [L5](engine/src/clouds/view.js#L5) engine/src/clouds/air.js

## [engine/src/clouds/weather-map.js](engine/src/clouds/weather-map.js)

- Exports · weatherMaps
- import · [L1](engine/src/clouds/weather-map.js#L1) engine/src/clouds/space-wgsl.js

## [engine/src/clouds/weather-state.js](engine/src/clouds/weather-state.js)

- Exports · EXTRAS, FROM, RAIN, REMEMBERS, STORM, cloudRequest, dawn, dayWeather, extrasAt, warmth, weatherState
- import · [L1](engine/src/clouds/weather-state.js#L1) engine/src/clouds/kinds.js, [L2](engine/src/clouds/weather-state.js#L2) engine/src/clouds/systems.js, [L3](engine/src/clouds/weather-state.js#L3) engine/src/clouds/space-wgsl.js

## [engine/src/clouds/wind.js](engine/src/clouds/wind.js)

- Exports · CELL, colder, dull, melts, pours, rainfall, snowIn, stormsBetween, stormsOn, swayOf, wetness, windNear
- import · [L1](engine/src/clouds/wind.js#L1) engine/src/clouds/space-wgsl.js

## [engine/src/clusters.js](engine/src/clusters.js)

- Exports · clusters

## [engine/src/compute.js](engine/src/compute.js)

- Exports · computePasses
- import · [L1](engine/src/compute.js#L1) engine/src/render/three-adapter.js

## [engine/src/contact.js](engine/src/contact.js)

- Exports · contactPass

## [engine/src/crowd.js](engine/src/crowd.js)

- Exports · BONE_TEXELS, bakeCrowd, crowd, crowdBounds, crowdFrame, crowdLevels, crowdVertex
- import · [L39](engine/src/crowd.js#L39) engine/src/scene/meshopt-core.js

## [engine/src/crown-field.js](engine/src/crown-field.js)

- Exports · crownField

## [engine/src/crown-profile.js](engine/src/crown-profile.js)

- Exports · crownProfile

## [engine/src/deformation.js](engine/src/deformation.js)

- Exports · deformation

## [engine/src/destruction/bodies.js](engine/src/destruction/bodies.js)

- Exports · groups, launch, stationary, worldPoint
- import · [L3](engine/src/destruction/bodies.js#L3) engine/src/physics/turns.js, [L4](engine/src/destruction/bodies.js#L4) engine/src/procedural.js

## [engine/src/destruction/cells.js](engine/src/destruction/cells.js)

- Exports · cell, cookCells
- import · [L3](engine/src/destruction/cells.js#L3) engine/src/destruction/materials.js

## [engine/src/destruction/debris.js](engine/src/destruction/debris.js)

- Exports · debris
- import · [L4](engine/src/destruction/debris.js#L4) engine/src/scene/motion.js, [L5](engine/src/destruction/debris.js#L5) engine/src/replay.js, [L6](engine/src/destruction/debris.js#L6) engine/src/physics/turns.js, [L7](engine/src/destruction/debris.js#L7) engine/src/procedural.js, [L8](engine/src/destruction/debris.js#L8) engine/src/destruction/bodies.js

## [engine/src/destruction/destruction.js](engine/src/destruction/destruction.js)

- Exports · BREAKABLE, createDestruction, createStructure, warmDestruction
- import · [L1](engine/src/destruction/destruction.js#L1) engine/src/physics/turns.js, [L2](engine/src/destruction/destruction.js#L2) engine/src/destruction/materials.js, [L3](engine/src/destruction/destruction.js#L3) engine/src/destruction/structure.js, [L4](engine/src/destruction/destruction.js#L4) engine/src/destruction/bodies.js, [L5](engine/src/destruction/destruction.js#L5) engine/src/destruction/view.js
- export · [L7](engine/src/destruction/destruction.js#L7) engine/src/destruction/structure.js, [L8](engine/src/destruction/destruction.js#L8) engine/src/destruction/materials.js

## [engine/src/destruction/materials.js](engine/src/destruction/materials.js)

- Exports · BREAKABLE, randomStream, recipe
- import · [L3](engine/src/destruction/materials.js#L3) engine/src/physics/matter.js, [L4](engine/src/destruction/materials.js#L4) engine/src/physics/turns.js
- export · [L40](engine/src/destruction/materials.js#L40) engine/src/procedural.js

## [engine/src/destruction/mesh.js](engine/src/destruction/mesh.js)

- Exports · panelMesh
- import · [L2](engine/src/destruction/mesh.js#L2) engine/src/scene/motion.js, [L3](engine/src/destruction/mesh.js#L3) engine/src/indexed-surface.js, [L4](engine/src/destruction/mesh.js#L4) engine/src/destruction/materials.js

## [engine/src/destruction/structure.js](engine/src/destruction/structure.js)

- Exports · createStructure
- import · [L3](engine/src/destruction/structure.js#L3) engine/src/physics/turns.js, [L4](engine/src/destruction/structure.js#L4) engine/src/media.js, [L5](engine/src/destruction/structure.js#L5) engine/src/destruction/materials.js, [L6](engine/src/destruction/structure.js#L6) engine/src/destruction/cells.js

## [engine/src/destruction/surface.js](engine/src/destruction/surface.js)

- Exports · surfaces
- import · [L5](engine/src/destruction/surface.js#L5) engine/src/layered/ask.js, [L6](engine/src/destruction/surface.js#L6) engine/src/layered/volumes.js

## [engine/src/destruction/view.js](engine/src/destruction/view.js)

- Exports · destructionView
- import · [L1](engine/src/destruction/view.js#L1) engine/src/destruction/mesh.js, [L2](engine/src/destruction/view.js#L2) engine/src/destruction/surface.js, [L3](engine/src/destruction/view.js#L3) engine/src/destruction/debris.js

## [engine/src/detail-pool.js](engine/src/detail-pool.js)

- Exports · detailPool, promoteMaps

## [engine/src/drapery.js](engine/src/drapery.js)

- Exports · across, clothGrid, down, knots, standardsGPU

## [engine/src/droplets.js](engine/src/droplets.js)

- Exports · phaseLobe

## [engine/src/effect-tiles.js](engine/src/effect-tiles.js)

- Exports · effectTiles

## [engine/src/effects.js](engine/src/effects.js)

- Exports · effectBindings, effects
- import · [L1](engine/src/effects.js#L1) engine/src/replay.js, [L3](engine/src/effects.js#L3) engine/src/lights.js, [L4](engine/src/effects.js#L4) engine/src/authoring.js, [L5](engine/src/effects.js#L5) engine/src/projector.js
- Settings · [effects:133](engine/src/effects.js#L133), [gpuParticles:133](engine/src/effects.js#L133), [decals:134](engine/src/effects.js#L134), [projectedDecals:134](engine/src/effects.js#L134)

## [engine/src/feedback.js](engine/src/feedback.js)

- Exports · actorStyles, feedback

## [engine/src/feel/adapter.js](engine/src/feel/adapter.js)

- Exports · createAdapter

## [engine/src/feel/hud.js](engine/src/feel/hud.js)

- Exports · createHUD

## [engine/src/feel/index.js](engine/src/feel/index.js)

- Exports · createAdapter, createFeel, createHUD, createHaptics, createInputs, createSound, loadPresets, presetURL
- export · [L2](engine/src/feel/index.js#L2) engine/src/feel/hud.js, [L3](engine/src/feel/index.js#L3) engine/src/feel/adapter.js, [L4](engine/src/feel/index.js#L4) engine/src/feel/sound.js, [L5](engine/src/feel/index.js#L5) engine/src/feel/inputs.js
- resource · [L6](engine/src/feel/index.js#L6) engine/src/feel/cues.json

## [engine/src/feel/inputs.js](engine/src/feel/inputs.js)

- Exports · createHaptics, createInputs

## [engine/src/feel/mixer.js](engine/src/feel/mixer.js)

- Exports · createMixer

## [engine/src/feel/session.js](engine/src/feel/session.js)

- Exports · presentation
- import · [L1](engine/src/feel/session.js#L1) engine/src/feel/index.js
- Settings · [feel:7](engine/src/feel/session.js#L7), [preset:32](engine/src/feel/session.js#L32)

## [engine/src/feel/sound.js](engine/src/feel/sound.js)

- Exports · createSound
- resource · [L5](engine/src/feel/sound.js#L5) engine/src/feel/mixer.js

## [engine/src/field-build.js](engine/src/field-build.js)

- Exports · fieldBuild
- import · [L1](engine/src/field-build.js#L1) engine/src/river-field.js
- resource · [L27](engine/src/field-build.js#L27) engine/src/field-worker.js
- Settings · [progressiveLOD:11](engine/src/field-build.js#L11), [preset:12](engine/src/field-build.js#L12)

## [engine/src/field-worker.js](engine/src/field-worker.js)

- import · [L2](engine/src/field-worker.js#L2) engine/src/river-field.js, [L3](engine/src/field-worker.js#L3) engine/src/volume-grid.js

## [engine/src/film.js](engine/src/film.js)

- Exports · lens, printStock

## [engine/src/flame.js](engine/src/flame.js)

- Exports · flames
- import · [L1](engine/src/flame.js#L1) engine/src/light-buffers.js

## [engine/src/fog-terrain.js](engine/src/fog-terrain.js)

- Exports · valleyField, valleyFog

## [engine/src/fog-visibility.js](engine/src/fog-visibility.js)

- Exports · fogCaster, fogSpan, fogVisibility, visibilityFrame
- import · [L1](engine/src/fog-visibility.js#L1) engine/src/scene/motion.js, [L2](engine/src/fog-visibility.js#L2) engine/src/indirect.js
- Settings · [preset:36](engine/src/fog-visibility.js#L36)

## [engine/src/game-fx.js](engine/src/game-fx.js)

- Exports · gameEffects, gamePass, submit
- import · [L2](engine/src/game-fx.js#L2) engine/src/render/three-adapter.js, [L3](engine/src/game-fx.js#L3) engine/src/outlines.js, [L4](engine/src/game-fx.js#L4) engine/src/compute.js, [L5](engine/src/game-fx.js#L5) engine/src/render/effect-media.js
- Settings · [outlines:225](engine/src/game-fx.js#L225), [reactiveEffects:226](engine/src/game-fx.js#L226), [gameEffects:230](engine/src/game-fx.js#L230), [effects:230](engine/src/game-fx.js#L230), [decals:236](engine/src/game-fx.js#L236), [customDecals:236](engine/src/game-fx.js#L236), [projectedDecals:236](engine/src/game-fx.js#L236)

## [engine/src/grass-field.js](engine/src/grass-field.js)

- Exports · grassField
- import · [L2](engine/src/grass-field.js#L2) engine/src/render/detail.js, [L3](engine/src/grass-field.js#L3) engine/src/render/per-render.js

## [engine/src/ground/bed.js](engine/src/ground/bed.js)

- Exports · block, change, clamp, depth, makeBed, mass, readCell, remove, surface, units, workBed, writeCell
- import · [L1](engine/src/ground/bed.js#L1) engine/src/ground/materials.js, [L2](engine/src/ground/bed.js#L2) engine/src/terrain/collision.js

## [engine/src/ground/changes.js](engine/src/ground/changes.js)

- Exports · groundChanges
- import · [L1](engine/src/ground/changes.js#L1) engine/src/water/changes.js, [L2](engine/src/ground/changes.js#L2) engine/src/ground/contact.js, [L3](engine/src/ground/changes.js#L3) engine/src/ground/climate.js

## [engine/src/ground/climate.js](engine/src/ground/climate.js)

- Exports · climate, groundWeather, soak, transport, weather
- import · [L1](engine/src/ground/climate.js#L1) engine/src/ground/materials.js, [L2](engine/src/ground/climate.js#L2) engine/src/ground/bed.js

## [engine/src/ground/contact.js](engine/src/ground/contact.js)

- Exports · contact, contactExtent, touch
- import · [L1](engine/src/ground/contact.js#L1) engine/src/layered/tread.js, [L2](engine/src/ground/contact.js#L2) engine/src/physics/turns.js, [L3](engine/src/ground/contact.js#L3) engine/src/ground/materials.js, [L4](engine/src/ground/contact.js#L4) engine/src/ground/bed.js

## [engine/src/ground/diamonds.js](engine/src/ground/diamonds.js)

- Exports · diamonds

## [engine/src/ground/grains.js](engine/src/ground/grains.js)

- Exports · grains

## [engine/src/ground/grid-terrain.js](engine/src/ground/grid-terrain.js)

- Exports · gridAdvance, gridTerrain, mantleShift, terrainGrid
- import · [L2](engine/src/ground/grid-terrain.js#L2) engine/src/ground/diamonds.js, [L3](engine/src/ground/grid-terrain.js#L3) engine/src/terrain/collision.js, [L4](engine/src/ground/grid-terrain.js#L4) engine/src/ground/bed.js, [L5](engine/src/ground/grid-terrain.js#L5) engine/src/ground/materials.js

## [engine/src/ground/index.js](engine/src/ground/index.js)

- Exports · createGroundWorld, createLooseGround, dressGround, groundChanges, groundCollider, groundLoad, groundMaterial, groundMaterials, groundMatter, groundPress, groundSupport, groundSurface, groundTracks, groundWeather, groundWorldSurface, registerGroundLayout, terrainFinish
- export · [L1](engine/src/ground/index.js#L1) engine/src/ground/simulation.js, [L2](engine/src/ground/index.js#L2) engine/src/ground/world.js, [L3](engine/src/ground/index.js#L3) engine/src/ground/changes.js, [L4](engine/src/ground/index.js#L4) engine/src/ground/world-surface.js, [L5](engine/src/ground/index.js#L5) engine/src/ground/terrain.js, [L6](engine/src/ground/index.js#L6) engine/src/ground/materials.js, [L7](engine/src/ground/index.js#L7) engine/src/ground/climate.js, [L8](engine/src/ground/index.js#L8) engine/src/ground/surface.js, [L9](engine/src/ground/index.js#L9) engine/src/ground/tracks.js, [L10](engine/src/ground/index.js#L10) engine/src/ground/press.js

## [engine/src/ground/materials.js](engine/src/ground/materials.js)

- Exports · groundMaterial, groundMaterials, groundMatter, range
- import · [L1](engine/src/ground/materials.js#L1) engine/src/physics/matter.js

## [engine/src/ground/pages.js](engine/src/ground/pages.js)

- Exports · findRow, key, sparsePages, tile
- import · [L1](engine/src/ground/pages.js#L1) engine/src/ground/bed.js, [L2](engine/src/ground/pages.js#L2) engine/src/ground/materials.js, [L3](engine/src/ground/pages.js#L3) engine/src/terrain/collision.js

## [engine/src/ground/press.js](engine/src/ground/press.js)

- Exports · groundPress
- import · [L2](engine/src/ground/press.js#L2) engine/src/layered/marks.js, [L3](engine/src/ground/press.js#L3) engine/src/ground/materials.js

## [engine/src/ground/refine.js](engine/src/ground/refine.js)

- Exports · refineTerrain
- import · [L2](engine/src/ground/refine.js#L2) engine/src/ground/bed.js

## [engine/src/ground/settle.js](engine/src/ground/settle.js)

- Exports · settle, settlePeriod
- import · [L1](engine/src/ground/settle.js#L1) engine/src/physics/turns.js, [L2](engine/src/ground/settle.js#L2) engine/src/ground/bed.js

## [engine/src/ground/simulation.js](engine/src/ground/simulation.js)

- Exports · createLooseGround
- import · [L1](engine/src/ground/simulation.js#L1) engine/src/ground/bed.js, [L2](engine/src/ground/simulation.js#L2) engine/src/ground/contact.js, [L3](engine/src/ground/simulation.js#L3) engine/src/ground/materials.js, [L4](engine/src/ground/simulation.js#L4) engine/src/ground/settle.js, [L5](engine/src/ground/simulation.js#L5) engine/src/ground/climate.js

## [engine/src/ground/surface.js](engine/src/ground/surface.js)

- Exports · groundLook, groundSurface
- import · [L4](engine/src/ground/surface.js#L4) engine/src/scene/motion.js, [L5](engine/src/ground/surface.js#L5) engine/src/ground/grains.js

## [engine/src/ground/terrain.js](engine/src/ground/terrain.js)

- Exports · dressGround, registerGroundLayout, terrainFinish
- import · [L2](engine/src/ground/terrain.js#L2) engine/src/render/compile-samples.js, [L3](engine/src/ground/terrain.js#L3) engine/src/queries.js, [L5](engine/src/ground/terrain.js#L5) engine/src/ground/grains.js, [L6](engine/src/ground/terrain.js#L6) engine/src/ground/surface.js, [L7](engine/src/ground/terrain.js#L7) engine/src/ground/refine.js, [L8](engine/src/ground/terrain.js#L8) engine/src/ground/bed.js, [L9](engine/src/ground/terrain.js#L9) engine/src/ground/world.js, [L10](engine/src/ground/terrain.js#L10) engine/src/ground/grid-terrain.js, [L11](engine/src/ground/terrain.js#L11) engine/src/terrain/collision.js

## [engine/src/ground/tracks.js](engine/src/ground/tracks.js)

- Exports · groundCollider, groundLoad, groundSupport, groundTracks
- import · [L1](engine/src/ground/tracks.js#L1) engine/src/physics/turns.js, [L2](engine/src/ground/tracks.js#L2) engine/src/ground/materials.js, [L3](engine/src/ground/tracks.js#L3) engine/src/ground/bed.js
- Settings · [grid:53](engine/src/ground/tracks.js#L53)

## [engine/src/ground/world-surface.js](engine/src/ground/world-surface.js)

- Exports · groundWorldSurface
- import · [L2](engine/src/ground/world-surface.js#L2) engine/src/scene/motion.js, [L3](engine/src/ground/world-surface.js#L3) engine/src/terrain/collision.js, [L4](engine/src/ground/world-surface.js#L4) engine/src/ground/grid-terrain.js, [L5](engine/src/ground/world-surface.js#L5) engine/src/ground/terrain.js

## [engine/src/ground/world-weather.js](engine/src/ground/world-weather.js)

- Exports · worldWeather
- import · [L1](engine/src/ground/world-weather.js#L1) engine/src/ground/bed.js, [L2](engine/src/ground/world-weather.js#L2) engine/src/ground/climate.js

## [engine/src/ground/world.js](engine/src/ground/world.js)

- Exports · createGroundWorld
- import · [L1](engine/src/ground/world.js#L1) engine/src/ground/bed.js, [L2](engine/src/ground/world.js#L2) engine/src/ground/contact.js, [L3](engine/src/ground/world.js#L3) engine/src/ground/materials.js, [L4](engine/src/ground/world.js#L4) engine/src/ground/pages.js, [L5](engine/src/ground/world.js#L5) engine/src/ground/settle.js, [L6](engine/src/ground/world.js#L6) engine/src/ground/climate.js, [L7](engine/src/ground/world.js#L7) engine/src/ground/world-weather.js

## [engine/src/hearth.js](engine/src/hearth.js)

- Exports · chimneys, hearthMap, plumes
- import · [L1](engine/src/hearth.js#L1) engine/src/scene/motion.js

## [engine/src/highlands.js](engine/src/highlands.js)

- Exports · highlands
- import · [L4](engine/src/highlands.js#L4) engine/src/ridges.js, [L5](engine/src/highlands.js#L5) engine/src/indirect.js
- Settings · [preset:12](engine/src/highlands.js#L12)

## [engine/src/incantation.js](engine/src/incantation.js)

- Exports · collect, spellPass
- import · [L1](engine/src/incantation.js#L1) engine/src/render/three-adapter.js, [L5](engine/src/incantation.js#L5) engine/src/weather.js, [L6](engine/src/incantation.js#L6) engine/src/effect-tiles.js, [L7](engine/src/incantation.js#L7) engine/src/particle-field.js
- Settings · [effects:12](engine/src/incantation.js#L12), [decals:13](engine/src/incantation.js#L13), [projectedDecals:13](engine/src/incantation.js#L13)

## [engine/src/indexed-surface.js](engine/src/indexed-surface.js)

- Exports · finishIndexedSurface

## [engine/src/indirect.js](engine/src/indirect.js)

- Exports · aperture, indirectLight, opening, surfaceVoxels
- import · [L1](engine/src/indirect.js#L1) engine/src/scene/motion.js, [L4](engine/src/indirect.js#L4) engine/src/volume-grid.js

## [engine/src/interiors.js](engine/src/interiors.js)

- Exports · interiors
- import · [L4](engine/src/interiors.js#L4) engine/src/relief.js, [L5](engine/src/interiors.js#L5) engine/src/atelier.js

## [engine/src/ivy.js](engine/src/ivy.js)

- Exports · ivyMap, ivyMaterial

## [engine/src/kept-answers.js](engine/src/kept-answers.js)

- Exports · answersOf, keepAnswers, keeping, keptTask
- import · [L19](engine/src/kept-answers.js#L19) engine/src/text-sum.js, [L20](engine/src/kept-answers.js#L20) engine/src/worker-task.js, [L21](engine/src/kept-answers.js#L21) engine/src/pressed.js

## [engine/src/kit.js](engine/src/kit.js)

- Exports · generatedGround, heightReader, paneLayer, recipe, sharedSidecars, upgrade
- import · [L1](engine/src/kit.js#L1) engine/src/backlight.js, [L2](engine/src/kit.js#L2) engine/src/surface-types.js, [L3](engine/src/kit.js#L3) engine/src/silt.js, [L8](engine/src/kit.js#L8) engine/src/relief.js, [L9](engine/src/kit.js#L9) engine/src/weather.js, [L10](engine/src/kit.js#L10) engine/src/roads.js, [L11](engine/src/kit.js#L11) engine/src/wet-film.js

## [engine/src/lamp-bake.js](engine/src/lamp-bake.js)

- Exports · bakeLamps, casters, faceMask
- import · [L4](engine/src/lamp-bake.js#L4) engine/src/scene/motion.js

## [engine/src/lamp-shadows.js](engine/src/lamp-shadows.js)

- Exports · lampShadows
- import · [L1](engine/src/lamp-shadows.js#L1) engine/src/light-buffers.js, [L4](engine/src/lamp-shadows.js#L4) engine/src/lamp-bake.js
- Settings · [lampShadows:68](engine/src/lamp-shadows.js#L68)

## [engine/src/landform.js](engine/src/landform.js)

- Exports · benches, carve, gullies, relief, smooth, straddle

## [engine/src/landscape/alpine.js](engine/src/landscape/alpine.js)

- Exports · alpineSettings, alpineSoil
- import · [L1](engine/src/landscape/alpine.js#L1) engine/src/landscape/bed-profile.js, [L2](engine/src/landscape/alpine.js#L2) engine/src/landscape/noise.js

## [engine/src/landscape/bank-film.js](engine/src/landscape/bank-film.js)

- Exports · bankFilm, waterProfile
- import · [L3](engine/src/landscape/bank-film.js#L3) engine/src/wet-film.js, [L4](engine/src/landscape/bank-film.js#L4) engine/src/liquid-surface.js

## [engine/src/landscape/bank-sand.js](engine/src/landscape/bank-sand.js)

- Exports · bankSand
- import · [L2](engine/src/landscape/bank-sand.js#L2) engine/src/render/layer-sample.js

## [engine/src/landscape/bed-profile.js](engine/src/landscape/bed-profile.js)

- Exports · bedProfile, gridSamples

## [engine/src/landscape/bell-veins.js](engine/src/landscape/bell-veins.js)

- Exports · bellPigment, bellUV, evergreenUV, glandUV, sepalUV
- import · [L1](engine/src/landscape/bell-veins.js#L1) engine/src/landscape/noise.js

## [engine/src/landscape/blanket-flower.js](engine/src/landscape/blanket-flower.js)

- Exports · blanketFlower
- import · [L1](engine/src/landscape/blanket-flower.js#L1) engine/src/landscape/noise.js, [L2](engine/src/landscape/blanket-flower.js#L2) engine/src/landscape/plant-shape.js

## [engine/src/landscape/boulder-beds.js](engine/src/landscape/boulder-beds.js)

- Exports · boulderBeds, prepareFootprints, stoneBeds, underBoulders
- import · [L1](engine/src/landscape/boulder-beds.js#L1) engine/src/landscape/deposits.js, [L2](engine/src/landscape/boulder-beds.js#L2) engine/src/landscape/nearby.js, [L3](engine/src/landscape/boulder-beds.js#L3) engine/src/landscape/stone-joints.js
- Settings · [cobbles:153](engine/src/landscape/boulder-beds.js#L153), [pebbles:153](engine/src/landscape/boulder-beds.js#L153), [sparse:170](engine/src/landscape/boulder-beds.js#L170)

## [engine/src/landscape/bunchberry.js](engine/src/landscape/bunchberry.js)

- Exports · bunchberry
- import · [L1](engine/src/landscape/bunchberry.js#L1) engine/src/landscape/leaf-veins.js, [L2](engine/src/landscape/bunchberry.js#L2) engine/src/landscape/noise.js, [L3](engine/src/landscape/bunchberry.js#L3) engine/src/landscape/plant-shape.js

## [engine/src/landscape/cirques.js](engine/src/landscape/cirques.js)

- Exports · cirqueSettings, cirques
- import · [L1](engine/src/landscape/cirques.js#L1) engine/src/landscape/noise.js

## [engine/src/landscape/cliff-relief.js](engine/src/landscape/cliff-relief.js)

- Exports · cliffMap, cliffSample
- import · [L3](engine/src/landscape/cliff-relief.js#L3) engine/src/landscape/noise.js

## [engine/src/landscape/codec.js](engine/src/landscape/codec.js)

- Exports · BORDER, bakeTile, inflate, packHeights, pageStep, quantum, slopingTile, unpackHeights

## [engine/src/landscape/conifer-spray.js](engine/src/landscape/conifer-spray.js)

- Exports · coniferSpray
- import · [L1](engine/src/landscape/conifer-spray.js#L1) engine/src/landscape/noise.js, [L2](engine/src/landscape/conifer-spray.js#L2) engine/src/landscape/plant-shape.js

## [engine/src/landscape/cover-barren.js](engine/src/landscape/cover-barren.js)

- Exports · barrenCover

## [engine/src/landscape/cover-cast.js](engine/src/landscape/cover-cast.js)

- Exports · castShape, casting

## [engine/src/landscape/cover-commands.js](engine/src/landscape/cover-commands.js)

- Exports · KEPT, VIEW_BYTES, bundleShape, coverCommands, coverSlots, coverTotals, joinCoverShapes, listRoom, putCode, resetCover

## [engine/src/landscape/cover-draw.js](engine/src/landscape/cover-draw.js)

- Exports · coverBatch, coverDraw, prepareCover, smallerCover
- import · [L3](engine/src/landscape/cover-draw.js#L3) engine/src/landscape/cover-commands.js, [L4](engine/src/landscape/cover-draw.js#L4) engine/src/landscape/cover-views.js, [L5](engine/src/landscape/cover-draw.js#L5) engine/src/landscape/cover-hidden.js, [L6](engine/src/landscape/cover-draw.js#L6) engine/src/landscape/cover-raster.js, [L7](engine/src/landscape/cover-draw.js#L7) engine/src/landscape/cover-reuse.js, [L8](engine/src/landscape/cover-draw.js#L8) engine/src/render/wind.js, [L9](engine/src/landscape/cover-draw.js#L9) engine/src/render/merged-draw.js, [L10](engine/src/landscape/cover-draw.js#L10) engine/src/render/per-render.js, [L11](engine/src/landscape/cover-draw.js#L11) engine/src/render/shadow-scroll.js, [L12](engine/src/landscape/cover-draw.js#L12) engine/src/render/three-adapter.js, [L13](engine/src/landscape/cover-draw.js#L13) engine/src/landscape/cover-wgsl.js

## [engine/src/landscape/cover-hidden.js](engine/src/landscape/cover-hidden.js)

- Exports · chooseCode, hiddenPipelines, hiddenShoots, hiding, plainPerspective, resolveCode
- import · [L2](engine/src/landscape/cover-hidden.js#L2) engine/src/render/wind.js, [L3](engine/src/landscape/cover-hidden.js#L3) engine/src/render/depth-pyramid.js, [L5](engine/src/landscape/cover-hidden.js#L5) engine/src/landscape/cover-commands.js, [L6](engine/src/landscape/cover-hidden.js#L6) engine/src/landscape/cover-outline.js, [L7](engine/src/landscape/cover-hidden.js#L7) engine/src/landscape/cover-views.js
- export · [L4](engine/src/landscape/cover-hidden.js#L4) engine/src/render/depth-pyramid.js

## [engine/src/landscape/cover-leaf.js](engine/src/landscape/cover-leaf.js)

- Exports · leafCode
- import · [L1](engine/src/landscape/cover-leaf.js#L1) engine/src/landscape/cover-wgsl.js

## [engine/src/landscape/cover-look.js](engine/src/landscape/cover-look.js)

- Exports · LISTS, LIST_WORDS, LOOK_FLOATS, coverLook, listCode, lookCode, nameCode, nearCorner
- import · [L2](engine/src/landscape/cover-look.js#L2) engine/src/landscape/cover-outline.js

## [engine/src/landscape/cover-mask.js](engine/src/landscape/cover-mask.js)

- Exports · coverMask

## [engine/src/landscape/cover-outline.js](engine/src/landscape/cover-outline.js)

- Exports · VIEW_FLOATS, coverShape, coverView, outlineCode, viewCode

## [engine/src/landscape/cover-pixels.js](engine/src/landscape/cover-pixels.js)

- Exports · pixelCode
- import · [L1](engine/src/landscape/cover-pixels.js#L1) engine/src/render/wind.js, [L2](engine/src/landscape/cover-pixels.js#L2) engine/src/landscape/cover-leaf.js, [L3](engine/src/landscape/cover-pixels.js#L3) engine/src/landscape/cover-look.js, [L4](engine/src/landscape/cover-pixels.js#L4) engine/src/landscape/cover-wgsl.js

## [engine/src/landscape/cover-raster.js](engine/src/landscape/cover-raster.js)

- Exports · coverStrips, planCode, stripBatches, stripCode, stripPipelines, strips, stripsFor
- import · [L2](engine/src/landscape/cover-raster.js#L2) engine/src/render/card-features.js, [L3](engine/src/landscape/cover-raster.js#L3) engine/src/render/history.js, [L4](engine/src/landscape/cover-raster.js#L4) engine/src/render/three-adapter.js, [L5](engine/src/landscape/cover-raster.js#L5) engine/src/render/wind.js, [L6](engine/src/landscape/cover-raster.js#L6) engine/src/landscape/cover-commands.js, [L7](engine/src/landscape/cover-raster.js#L7) engine/src/landscape/cover-hidden.js, [L8](engine/src/landscape/cover-raster.js#L8) engine/src/landscape/cover-leaf.js, [L9](engine/src/landscape/cover-raster.js#L9) engine/src/landscape/cover-look.js, [L10](engine/src/landscape/cover-raster.js#L10) engine/src/landscape/cover-pixels.js, [L11](engine/src/landscape/cover-raster.js#L11) engine/src/landscape/cover-wgsl.js

## [engine/src/landscape/cover-reuse.js](engine/src/landscape/cover-reuse.js)

- Exports · coverReuse
- import · [L1](engine/src/landscape/cover-reuse.js#L1) engine/src/landscape/cover-wgsl.js

## [engine/src/landscape/cover-surface.js](engine/src/landscape/cover-surface.js)

- Exports · coverSurface, surfaceFallback
- import · [L6](engine/src/landscape/cover-surface.js#L6) engine/src/render/three-adapter.js, [L7](engine/src/landscape/cover-surface.js#L7) engine/src/render/history.js, [L8](engine/src/landscape/cover-surface.js#L8) engine/src/render/depth-ahead.js, [L9](engine/src/landscape/cover-surface.js#L9) engine/src/render/pixel-ray.js, [L10](engine/src/landscape/cover-surface.js#L10) engine/src/landscape/grass-material.js

## [engine/src/landscape/cover-views.js](engine/src/landscape/cover-views.js)

- Exports · coverViews, selectCode, selectionWidth, visibility
- import · [L2](engine/src/landscape/cover-views.js#L2) engine/src/render/history.js, [L3](engine/src/landscape/cover-views.js#L3) engine/src/render/receiver-volume.js, [L4](engine/src/landscape/cover-views.js#L4) engine/src/landscape/cover-commands.js, [L5](engine/src/landscape/cover-views.js#L5) engine/src/landscape/cover-surface.js, [L6](engine/src/landscape/cover-views.js#L6) engine/src/landscape/cover-wgsl.js, [L7](engine/src/landscape/cover-views.js#L7) engine/src/render/shadow-marks.js, [L8](engine/src/landscape/cover-views.js#L8) engine/src/render/shadow-scroll.js

## [engine/src/landscape/cover-wgsl.js](engine/src/landscape/cover-wgsl.js)

- Exports · COVER_FLOATS, SHOOT_FLOATS, breezeCode, castCode, compactCode, curveCode, envelopeCode, shapeCode, shootCode, siteCode
- import · [L1](engine/src/landscape/cover-wgsl.js#L1) engine/src/landscape/tussock.js

## [engine/src/landscape/cover.js](engine/src/landscape/cover.js)

- Exports · COVER_FLOATS, coverBegins, coverDistance, coverGrid, coverRule, coverRules, groundCover, groundWithin, habitats, selectCover, viewEdges
- import · [L1](engine/src/landscape/cover.js#L1) engine/src/landscape/grass-material.js, [L2](engine/src/landscape/cover.js#L2) engine/src/landscape/pyramid.js, [L3](engine/src/landscape/cover.js#L3) engine/src/landscape/cover-draw.js, [L4](engine/src/landscape/cover.js#L4) engine/src/landscape/cover-outline.js, [L5](engine/src/landscape/cover.js#L5) engine/src/landscape/cover-cast.js, [L6](engine/src/landscape/cover.js#L6) engine/src/landscape/cover-wgsl.js, [L8](engine/src/landscape/cover.js#L8) engine/src/render/wind.js, [L9](engine/src/landscape/cover.js#L9) engine/src/render/merged-draw.js, [L10](engine/src/landscape/cover.js#L10) engine/src/render/detail.js, [L11](engine/src/landscape/cover.js#L11) engine/src/render/per-render.js
- Settings · [keel:376](engine/src/landscape/cover.js#L376), [wear:377](engine/src/landscape/cover.js#L377), [sparseLight:379](engine/src/landscape/cover.js#L379)

## [engine/src/landscape/deadwood.js](engine/src/landscape/deadwood.js)

- Exports · deadwood, underWood, woodClearance, woodOverlap, woodRadius, woodRecipe, woodSource, woodStride
- import · [L1](engine/src/landscape/deadwood.js#L1) engine/src/landscape/nearby.js, [L2](engine/src/landscape/deadwood.js#L2) engine/src/landscape/noise.js, [L3](engine/src/landscape/deadwood.js#L3) engine/src/landscape/forest.js, [L4](engine/src/landscape/deadwood.js#L4) engine/src/landscape/deposits.js, [L5](engine/src/landscape/deadwood.js#L5) engine/src/landscape/washed-wood.js, [L6](engine/src/landscape/deadwood.js#L6) engine/src/landscape/drift-branches.js, [L7](engine/src/landscape/deadwood.js#L7) engine/src/landscape/resting-span.js
- Settings · [shore:91](engine/src/landscape/deadwood.js#L91)

## [engine/src/landscape/debris-region.js](engine/src/landscape/debris-region.js)

- Exports · debrisRegion
- import · [L2](engine/src/landscape/debris-region.js#L2) engine/src/render/detail.js, [L3](engine/src/landscape/debris-region.js#L3) engine/src/landscape/region.js, [L4](engine/src/landscape/debris-region.js#L4) engine/src/landscape/ground-patches.js, [L5](engine/src/landscape/debris-region.js#L5) engine/src/landscape/forest-debris.js
- resource · [L11](engine/src/landscape/debris-region.js#L11) engine/src/landscape/debris-worker.js
- Settings · [reach:9](engine/src/landscape/debris-region.js#L9)

## [engine/src/landscape/debris-worker.js](engine/src/landscape/debris-worker.js)

- import · [L1](engine/src/landscape/debris-worker.js#L1) engine/src/landscape/forest-patch-worker.js, [L2](engine/src/landscape/debris-worker.js#L2) engine/src/landscape/forest-floor.js, [L3](engine/src/landscape/debris-worker.js#L3) engine/src/landscape/moss.js, [L4](engine/src/landscape/debris-worker.js#L4) engine/src/landscape/forest-debris.js

## [engine/src/landscape/deposit-worker.js](engine/src/landscape/deposit-worker.js)

- import · [L1](engine/src/landscape/deposit-worker.js#L1) engine/src/landscape/world-ground.js, [L2](engine/src/landscape/deposit-worker.js#L2) engine/src/landscape/deposits.js, [L3](engine/src/landscape/deposit-worker.js#L3) engine/src/landscape/boulder-beds.js, [L4](engine/src/landscape/deposit-worker.js#L4) engine/src/kept-answers.js
- Settings · [lichen:24](engine/src/landscape/deposit-worker.js#L24)

## [engine/src/landscape/deposits.js](engine/src/landscape/deposits.js)

- Exports · depositFootprints, depositLayer, depositRecipe, deposits, stoneStride
- import · [L1](engine/src/landscape/deposits.js#L1) engine/src/landscape/talus-plates.js, [L2](engine/src/landscape/deposits.js#L2) engine/src/landscape/talus-blocks.js, [L3](engine/src/landscape/deposits.js#L3) engine/src/landscape/noise.js, [L4](engine/src/landscape/deposits.js#L4) engine/src/landscape/shingle.js, [L5](engine/src/landscape/deposits.js#L5) engine/src/landscape/stone-exposure.js, [L6](engine/src/landscape/deposits.js#L6) engine/src/landscape/nearby.js, [L7](engine/src/landscape/deposits.js#L7) engine/src/landscape/stone-joints.js
- Settings · [tint:455](engine/src/landscape/deposits.js#L455), [cobbles:458](engine/src/landscape/deposits.js#L458)

## [engine/src/landscape/distant-forest.js](engine/src/landscape/distant-forest.js)

- Exports · distantForest, fixedTreeBlock
- import · [L2](engine/src/landscape/distant-forest.js#L2) engine/src/render/shadow-layer.js, [L3](engine/src/landscape/distant-forest.js#L3) engine/src/landscape/forest.js, [L4](engine/src/landscape/distant-forest.js#L4) engine/src/render/tree-cards.js, [L5](engine/src/landscape/distant-forest.js#L5) engine/src/render/merged-draw.js, [L6](engine/src/landscape/distant-forest.js#L6) engine/src/render/canopy-shadow.js, [L7](engine/src/landscape/distant-forest.js#L7) engine/src/render/draw-ranges.js, [L8](engine/src/landscape/distant-forest.js#L8) engine/src/render/geometry-pool.js, [L9](engine/src/landscape/distant-forest.js#L9) engine/src/render/changes.js

## [engine/src/landscape/drift-branches.js](engine/src/landscape/drift-branches.js)

- Exports · wrackPages, wrackSettings
- import · [L1](engine/src/landscape/drift-branches.js#L1) engine/src/landscape/noise.js, [L2](engine/src/landscape/drift-branches.js#L2) engine/src/landscape/nearby.js, [L3](engine/src/landscape/drift-branches.js#L3) engine/src/landscape/resting-span.js

## [engine/src/landscape/feather-moss.js](engine/src/landscape/feather-moss.js)

- Exports · featherMoss
- import · [L1](engine/src/landscape/feather-moss.js#L1) engine/src/landscape/noise.js, [L2](engine/src/landscape/feather-moss.js#L2) engine/src/landscape/plant-shape.js

## [engine/src/landscape/forest-cover.js](engine/src/landscape/forest-cover.js)

- Exports · forestCover, forestCoverSettings
- import · [L3](engine/src/landscape/forest-cover.js#L3) engine/src/render/three-adapter.js, [L4](engine/src/landscape/forest-cover.js#L4) engine/src/render/per-render.js, [L5](engine/src/landscape/forest-cover.js#L5) engine/src/landscape/forest-floor.js

## [engine/src/landscape/forest-debris.js](engine/src/landscape/forest-debris.js)

- Exports · debrisSettings, debrisSize, forestDebris
- import · [L1](engine/src/landscape/forest-debris.js#L1) engine/src/landscape/noise.js

## [engine/src/landscape/forest-floor.js](engine/src/landscape/forest-floor.js)

- Exports · floorProfiles, floorReach, forestFloor, groundPrints, underCanopy
- import · [L1](engine/src/landscape/forest-floor.js#L1) engine/src/landscape/forest.js, [L2](engine/src/landscape/forest-floor.js#L2) engine/src/landscape/nearby.js

## [engine/src/landscape/forest-meshes.js](engine/src/landscape/forest-meshes.js)

- Exports · forestMeshes, treeCells, treeDetail
- import · [L3](engine/src/landscape/forest-meshes.js#L3) engine/src/plant-stand.js, [L4](engine/src/landscape/forest-meshes.js#L4) engine/src/render/detail.js, [L5](engine/src/landscape/forest-meshes.js#L5) engine/src/render/changes.js, [L6](engine/src/landscape/forest-meshes.js#L6) engine/src/render/tree-transition.js, [L7](engine/src/landscape/forest-meshes.js#L7) engine/src/render/tree-cards.js, [L8](engine/src/landscape/forest-meshes.js#L8) engine/src/render/plant-atlas.js, [L9](engine/src/landscape/forest-meshes.js#L9) engine/src/virtual/index.js, [L10](engine/src/landscape/forest-meshes.js#L10) engine/src/landscape/forest.js

## [engine/src/landscape/forest-patch-worker.js](engine/src/landscape/forest-patch-worker.js)

- Exports · forestPatchWorker
- import · [L1](engine/src/landscape/forest-patch-worker.js#L1) engine/src/landscape/world-ground.js, [L2](engine/src/landscape/forest-patch-worker.js#L2) engine/src/landscape/forest.js, [L3](engine/src/landscape/forest-patch-worker.js#L3) engine/src/kept-answers.js

## [engine/src/landscape/forest-region.js](engine/src/landscape/forest-region.js)

- Exports · forestRegion
- import · [L1](engine/src/landscape/forest-region.js#L1) engine/src/landscape/forest.js, [L2](engine/src/landscape/forest-region.js#L2) engine/src/landscape/region.js
- resource · [L8](engine/src/landscape/forest-region.js#L8) engine/src/landscape/forest-worker.js

## [engine/src/landscape/forest-worker.js](engine/src/landscape/forest-worker.js)

- import · [L1](engine/src/landscape/forest-worker.js#L1) engine/src/landscape/world-ground.js, [L2](engine/src/landscape/forest-worker.js#L2) engine/src/landscape/forest.js, [L3](engine/src/landscape/forest-worker.js#L3) engine/src/kept-answers.js

## [engine/src/landscape/forest.js](engine/src/landscape/forest.js)

- Exports · forest, forestRecipe, treeStride
- import · [L1](engine/src/landscape/forest.js#L1) engine/src/crown-profile.js, [L2](engine/src/landscape/forest.js#L2) engine/src/landscape/timberline.js, [L3](engine/src/landscape/forest.js#L3) engine/src/landscape/noise.js

## [engine/src/landscape/fractured-stone.js](engine/src/landscape/fractured-stone.js)

- Exports · fractureMesh, fracturedStone
- import · [L2](engine/src/landscape/fractured-stone.js#L2) engine/src/indexed-surface.js, [L3](engine/src/landscape/fractured-stone.js#L3) engine/src/landscape/noise.js, [L4](engine/src/landscape/fractured-stone.js#L4) engine/src/landscape/stone-joints.js

## [engine/src/landscape/generate.js](engine/src/landscape/generate.js)

- Exports · DEFAULTS, generator, patchMask
- import · [L27](engine/src/landscape/generate.js#L27) engine/src/landscape/patch-heights.js, [L28](engine/src/landscape/generate.js#L28) engine/src/landscape/codec.js, [L30](engine/src/landscape/generate.js#L30) engine/src/landscape/noise.js, [L31](engine/src/landscape/generate.js#L31) engine/src/landscape/watershed.js

## [engine/src/landscape/glaciers.js](engine/src/landscape/glaciers.js)

- Exports · glacierSettings, glaciers
- import · [L1](engine/src/landscape/glaciers.js#L1) engine/src/landscape/noise.js

## [engine/src/landscape/grass-material.js](engine/src/landscape/grass-material.js)

- Exports · bladeMaterial, bladeSettings, bladeSurface, litBlade
- import · [L5](engine/src/landscape/grass-material.js#L5) engine/src/render/leaf.js, [L6](engine/src/landscape/grass-material.js#L6) engine/src/render/surface-gather.js

## [engine/src/landscape/grass-seed.js](engine/src/landscape/grass-seed.js)

- Exports · grassEar, grassPanicle
- import · [L1](engine/src/landscape/grass-seed.js#L1) engine/src/landscape/noise.js, [L2](engine/src/landscape/grass-seed.js#L2) engine/src/landscape/plant-shape.js

## [engine/src/landscape/gravel-contact.js](engine/src/landscape/gravel-contact.js)

- Exports · gravelContact
- import · [L3](engine/src/landscape/gravel-contact.js#L3) engine/src/landscape/gravel-print.js

## [engine/src/landscape/gravel-print.js](engine/src/landscape/gravel-print.js)

- Exports · contactBorder, contactSettings, gravelPrint
- import · [L1](engine/src/landscape/gravel-print.js#L1) engine/src/landscape/stone-joints.js

## [engine/src/landscape/gravel-relief.js](engine/src/landscape/gravel-relief.js)

- Exports · roundedGravel

## [engine/src/landscape/gravel-worker.js](engine/src/landscape/gravel-worker.js)

- import · [L1](engine/src/landscape/gravel-worker.js#L1) engine/src/landscape/world-ground.js, [L2](engine/src/landscape/gravel-worker.js#L2) engine/src/landscape/gravel-relief.js

## [engine/src/landscape/grit-bed.js](engine/src/landscape/grit-bed.js)

- Exports · gritBed
- import · [L1](engine/src/landscape/grit-bed.js#L1) engine/src/landscape/noise.js

## [engine/src/landscape/ground-patches.js](engine/src/landscape/ground-patches.js)

- Exports · groundPatches
- import · [L3](engine/src/landscape/ground-patches.js#L3) engine/src/render/per-render.js, [L4](engine/src/landscape/ground-patches.js#L4) engine/src/render/merged-draw.js, [L5](engine/src/landscape/ground-patches.js#L5) engine/src/render/draw-ranges.js, [L6](engine/src/landscape/ground-patches.js#L6) engine/src/render/geometry-pool.js, [L7](engine/src/landscape/ground-patches.js#L7) engine/src/render/compile-samples.js, [L8](engine/src/landscape/ground-patches.js#L8) engine/src/render/coverage-mask.js, [L9](engine/src/landscape/ground-patches.js#L9) engine/src/render/bare-shadows.js, [L10](engine/src/landscape/ground-patches.js#L10) engine/src/landscape/patch-geometry.js, [L11](engine/src/landscape/ground-patches.js#L11) engine/src/landscape/patch-refinement.js, [L12](engine/src/landscape/ground-patches.js#L12) engine/src/landscape/patch-transition.js, [L13](engine/src/landscape/ground-patches.js#L13) engine/src/landscape/region.js

## [engine/src/landscape/ground-reader-worker.js](engine/src/landscape/ground-reader-worker.js)

- import · [L1](engine/src/landscape/ground-reader-worker.js#L1) engine/src/landscape/world-ground.js, [L2](engine/src/landscape/ground-reader-worker.js#L2) engine/src/landscape/ground-reader.js, [L3](engine/src/landscape/ground-reader-worker.js#L3) engine/src/kept-answers.js

## [engine/src/landscape/ground-reader.js](engine/src/landscape/ground-reader.js)

- Exports · groundReader, readGround
- import · [L1](engine/src/landscape/ground-reader.js#L1) engine/src/kept-answers.js
- resource · [L11](engine/src/landscape/ground-reader.js#L11) engine/src/landscape/ground-reader-worker.js

## [engine/src/landscape/ground.js](engine/src/landscape/ground.js)

- Exports · groundParams, groundSurface, loadGround

## [engine/src/landscape/height-lookup.js](engine/src/landscape/height-lookup.js)

- Exports · heightIndex, heightLookup
- import · [L3](engine/src/landscape/height-lookup.js#L3) engine/src/render/per-render.js

## [engine/src/landscape/herb-library-worker.js](engine/src/landscape/herb-library-worker.js)

- import · [L1](engine/src/landscape/herb-library-worker.js#L1) engine/src/landscape/herb-library.js, [L2](engine/src/landscape/herb-library-worker.js#L2) engine/src/landscape/plant-shape.js, [L3](engine/src/landscape/herb-library-worker.js#L3) engine/src/kept-answers.js

## [engine/src/landscape/herb-library.js](engine/src/landscape/herb-library.js)

- Exports · growHerbs, herbModels
- import · [L1](engine/src/landscape/herb-library.js#L1) engine/src/landscape/plant-shape.js, [L2](engine/src/landscape/herb-library.js#L2) engine/src/landscape/blanket-flower.js, [L3](engine/src/landscape/herb-library.js#L3) engine/src/landscape/wildflowers.js, [L4](engine/src/landscape/herb-library.js#L4) engine/src/landscape/willow.js, [L5](engine/src/landscape/herb-library.js#L5) engine/src/landscape/huckleberry.js, [L6](engine/src/landscape/herb-library.js#L6) engine/src/landscape/bunchberry.js, [L7](engine/src/landscape/herb-library.js#L7) engine/src/landscape/short-fescue.js, [L8](engine/src/landscape/herb-library.js#L8) engine/src/landscape/sedge-spike.js, [L9](engine/src/landscape/herb-library.js#L9) engine/src/landscape/moss-campion.js, [L10](engine/src/landscape/herb-library.js#L10) engine/src/landscape/mountain-heath.js, [L11](engine/src/landscape/herb-library.js#L11) engine/src/landscape/mountain-avens.js, [L12](engine/src/landscape/herb-library.js#L12) engine/src/landscape/feather-moss.js, [L13](engine/src/landscape/herb-library.js#L13) engine/src/landscape/lady-fern.js, [L14](engine/src/landscape/herb-library.js#L14) engine/src/landscape/lingonberry.js, [L15](engine/src/landscape/herb-library.js#L15) engine/src/landscape/grass-seed.js

## [engine/src/landscape/herb-region.js](engine/src/landscape/herb-region.js)

- Exports · herbBeds, herbModels, herbRegion, herbRows, herbTaper, mossShootRegion, prepareHerbs
- import · [L2](engine/src/landscape/herb-region.js#L2) engine/src/render/leaf.js, [L3](engine/src/landscape/herb-region.js#L3) engine/src/render/surface-gather.js, [L4](engine/src/landscape/herb-region.js#L4) engine/src/render/detail.js, [L5](engine/src/landscape/herb-region.js#L5) engine/src/render/placement-motion.js, [L6](engine/src/landscape/herb-region.js#L6) engine/src/render/wind.js, [L7](engine/src/landscape/herb-region.js#L7) engine/src/landscape/region.js, [L8](engine/src/landscape/herb-region.js#L8) engine/src/landscape/instance-pages.js, [L9](engine/src/landscape/herb-region.js#L9) engine/src/landscape/herbs.js, [L10](engine/src/landscape/herb-region.js#L10) engine/src/landscape/leaf-veins.js, [L11](engine/src/landscape/herb-region.js#L11) engine/src/landscape/moss.js, [L12](engine/src/landscape/herb-region.js#L12) engine/src/landscape/herb-library.js, [L13](engine/src/landscape/herb-region.js#L13) engine/src/kept-answers.js
- resource · [L22](engine/src/landscape/herb-region.js#L22) engine/src/landscape/herb-library-worker.js, [L106](engine/src/landscape/herb-region.js#L106) engine/src/landscape/herb-worker.js
- Settings · [species:41](engine/src/landscape/herb-region.js#L41), [taper:73](engine/src/landscape/herb-region.js#L73), [bend:76](engine/src/landscape/herb-region.js#L76), [shoots:84](engine/src/landscape/herb-region.js#L84)

## [engine/src/landscape/herb-worker.js](engine/src/landscape/herb-worker.js)

- import · [L1](engine/src/landscape/herb-worker.js#L1) engine/src/landscape/world-ground.js, [L2](engine/src/landscape/herb-worker.js#L2) engine/src/landscape/forest.js, [L3](engine/src/landscape/herb-worker.js#L3) engine/src/landscape/forest-floor.js, [L4](engine/src/landscape/herb-worker.js#L4) engine/src/landscape/moss.js, [L5](engine/src/landscape/herb-worker.js#L5) engine/src/landscape/herbs.js, [L6](engine/src/landscape/herb-worker.js#L6) engine/src/landscape/deposits.js, [L7](engine/src/landscape/herb-worker.js#L7) engine/src/landscape/boulder-beds.js, [L8](engine/src/landscape/herb-worker.js#L8) engine/src/landscape/deadwood.js, [L9](engine/src/landscape/herb-worker.js#L9) engine/src/kept-answers.js
- Settings · [sparse:19](engine/src/landscape/herb-worker.js#L19)

## [engine/src/landscape/herbs.js](engine/src/landscape/herbs.js)

- Exports · herbStride, herbs
- import · [L1](engine/src/landscape/herbs.js#L1) engine/src/landscape/noise.js, [L2](engine/src/landscape/herbs.js#L2) engine/src/landscape/swale.js, [L3](engine/src/landscape/herbs.js#L3) engine/src/landscape/tussock.js

## [engine/src/landscape/huckleberry.js](engine/src/landscape/huckleberry.js)

- Exports · huckleberry
- import · [L1](engine/src/landscape/huckleberry.js#L1) engine/src/landscape/noise.js, [L2](engine/src/landscape/huckleberry.js#L2) engine/src/landscape/plant-shape.js, [L3](engine/src/landscape/huckleberry.js#L3) engine/src/landscape/leaf-veins.js, [L4](engine/src/landscape/huckleberry.js#L4) engine/src/landscape/lingonberry.js

## [engine/src/landscape/ice-relief.js](engine/src/landscape/ice-relief.js)

- Exports · iceRelief, iceReliefSettings
- import · [L1](engine/src/landscape/ice-relief.js#L1) engine/src/landscape/noise.js, [L2](engine/src/landscape/ice-relief.js#L2) engine/src/landscape/lifted-boxes.js

## [engine/src/landscape/ice-surface.js](engine/src/landscape/ice-surface.js)

- Exports · glacierMaterial, iceFinish
- import · [L2](engine/src/landscape/ice-surface.js#L2) engine/src/render/subsurface.js, [L3](engine/src/landscape/ice-surface.js#L3) engine/src/render/dielectric.js, [L4](engine/src/landscape/ice-surface.js#L4) engine/src/render/layer-sample.js, [L5](engine/src/landscape/ice-surface.js#L5) engine/src/render/in-block.js, [L6](engine/src/landscape/ice-surface.js#L6) engine/src/landscape/ice-volume.js

## [engine/src/landscape/ice-volume.js](engine/src/landscape/ice-volume.js)

- Exports · iceField, iceVolume
- import · [L3](engine/src/landscape/ice-volume.js#L3) engine/src/landscape/noise.js

## [engine/src/landscape/instance-pages.js](engine/src/landscape/instance-pages.js)

- Exports · instancePages
- import · [L2](engine/src/landscape/instance-pages.js#L2) engine/src/plant-stand.js, [L3](engine/src/landscape/instance-pages.js#L3) engine/src/landscape/region.js

## [engine/src/landscape/lady-fern.js](engine/src/landscape/lady-fern.js)

- Exports · ladyFern
- import · [L1](engine/src/landscape/lady-fern.js#L1) engine/src/landscape/noise.js, [L2](engine/src/landscape/lady-fern.js#L2) engine/src/landscape/plant-shape.js

## [engine/src/landscape/landscape.js](engine/src/landscape/landscape.js)

- Exports · landscape, prepareTerrainMaps
- import · [L1](engine/src/landscape/landscape.js#L1) engine/src/landscape/patch-uv.js, [L4](engine/src/landscape/landscape.js#L4) engine/src/landscape/patch-heights.js, [L5](engine/src/landscape/landscape.js#L5) engine/src/landscape/pyramid.js, [L6](engine/src/landscape/landscape.js#L6) engine/src/landscape/height-lookup.js, [L7](engine/src/landscape/landscape.js#L7) engine/src/landscape/stream.js, [L8](engine/src/landscape/landscape.js#L8) engine/src/landscape/tile-news.js, [L9](engine/src/landscape/landscape.js#L9) engine/src/landscape/terrain-maps.js, [L10](engine/src/landscape/landscape.js#L10) engine/src/kept-answers.js, [L11](engine/src/landscape/landscape.js#L11) engine/src/landscape/ground.js, [L12](engine/src/landscape/landscape.js#L12) engine/src/landscape/sediment.js, [L13](engine/src/landscape/landscape.js#L13) engine/src/landscape/cover.js, [L14](engine/src/landscape/landscape.js#L14) engine/src/landscape/cover-barren.js, [L15](engine/src/landscape/landscape.js#L15) engine/src/landscape/patch-views.js, [L16](engine/src/landscape/landscape.js#L16) engine/src/landscape/patch-light.js, [L17](engine/src/landscape/landscape.js#L17) engine/src/render/merged-draw.js, [L18](engine/src/landscape/landscape.js#L18) engine/src/render/detail.js, [L19](engine/src/landscape/landscape.js#L19) engine/src/render/three-adapter.js, [L20](engine/src/landscape/landscape.js#L20) engine/src/render/static-placement.js, [L21](engine/src/landscape/landscape.js#L21) engine/src/render/bare-shadows.js
- resource · [L26](engine/src/landscape/landscape.js#L26) engine/src/landscape/terrain-maps-worker.js, [L179](engine/src/landscape/landscape.js#L179) engine/src/landscape/tile-worker.js

## [engine/src/landscape/leaf-veins.js](engine/src/landscape/leaf-veins.js)

- Exports · bladeUV, bladeWidth, leafVeins
- import · [L2](engine/src/landscape/leaf-veins.js#L2) engine/src/landscape/noise.js, [L3](engine/src/landscape/leaf-veins.js#L3) engine/src/landscape/bell-veins.js

## [engine/src/landscape/lifted-boxes.js](engine/src/landscape/lifted-boxes.js)

- Exports · liftedBoxes

## [engine/src/landscape/lingonberry.js](engine/src/landscape/lingonberry.js)

- Exports · lingonberry, pendantBell
- import · [L1](engine/src/landscape/lingonberry.js#L1) engine/src/landscape/noise.js, [L2](engine/src/landscape/lingonberry.js#L2) engine/src/landscape/plant-shape.js

## [engine/src/landscape/loose-soil.js](engine/src/landscape/loose-soil.js)

- Exports · looseSoil, soilSettings, soilShading, soilSize
- import · [L1](engine/src/landscape/loose-soil.js#L1) engine/src/landscape/noise.js, [L2](engine/src/landscape/loose-soil.js#L2) engine/src/landscape/river-gravel.js, [L3](engine/src/landscape/loose-soil.js#L3) engine/src/landscape/gravel-print.js, [L4](engine/src/landscape/loose-soil.js#L4) engine/src/landscape/deposits.js, [L5](engine/src/landscape/loose-soil.js#L5) engine/src/landscape/stone-fragments.js
- Settings · [fines:42](engine/src/landscape/loose-soil.js#L42), [tint:155](engine/src/landscape/loose-soil.js#L155)

## [engine/src/landscape/meadow-cover.js](engine/src/landscape/meadow-cover.js)

- Exports · meadowCanopy, meadowColour
- import · [L2](engine/src/landscape/meadow-cover.js#L2) engine/src/landscape/turf-crowns.js, [L3](engine/src/landscape/meadow-cover.js#L3) engine/src/landscape/cover.js

## [engine/src/landscape/moss-campion.js](engine/src/landscape/moss-campion.js)

- Exports · mossCampion
- import · [L1](engine/src/landscape/moss-campion.js#L1) engine/src/landscape/noise.js, [L2](engine/src/landscape/moss-campion.js#L2) engine/src/landscape/bell-veins.js, [L3](engine/src/landscape/moss-campion.js#L3) engine/src/landscape/plant-shape.js

## [engine/src/landscape/moss-region.js](engine/src/landscape/moss-region.js)

- Exports · mossRegion
- import · [L3](engine/src/landscape/moss-region.js#L3) engine/src/render/detail.js, [L4](engine/src/landscape/moss-region.js#L4) engine/src/render/layer-sample.js, [L5](engine/src/landscape/moss-region.js#L5) engine/src/landscape/region.js, [L6](engine/src/landscape/moss-region.js#L6) engine/src/landscape/ground-patches.js, [L7](engine/src/landscape/moss-region.js#L7) engine/src/landscape/moss.js
- resource · [L19](engine/src/landscape/moss-region.js#L19) engine/src/landscape/moss-worker.js
- Settings · [turfDepth:11](engine/src/landscape/moss-region.js#L11), [reach:17](engine/src/landscape/moss-region.js#L17)

## [engine/src/landscape/moss-worker.js](engine/src/landscape/moss-worker.js)

- import · [L1](engine/src/landscape/moss-worker.js#L1) engine/src/landscape/forest-patch-worker.js, [L2](engine/src/landscape/moss-worker.js#L2) engine/src/landscape/forest-floor.js, [L3](engine/src/landscape/moss-worker.js#L3) engine/src/landscape/moss.js

## [engine/src/landscape/moss.js](engine/src/landscape/moss.js)

- Exports · moss, mossSettings, mossShoots, mossSize
- import · [L1](engine/src/landscape/moss.js#L1) engine/src/landscape/noise.js
- Settings · [shoots:161](engine/src/landscape/moss.js#L161)

## [engine/src/landscape/mountain-avens.js](engine/src/landscape/mountain-avens.js)

- Exports · mountainAvens
- import · [L1](engine/src/landscape/mountain-avens.js#L1) engine/src/landscape/noise.js, [L2](engine/src/landscape/mountain-avens.js#L2) engine/src/landscape/leaf-veins.js, [L3](engine/src/landscape/mountain-avens.js#L3) engine/src/landscape/plant-shape.js

## [engine/src/landscape/mountain-heath.js](engine/src/landscape/mountain-heath.js)

- Exports · mountainHeath
- import · [L1](engine/src/landscape/mountain-heath.js#L1) engine/src/landscape/noise.js, [L2](engine/src/landscape/mountain-heath.js#L2) engine/src/landscape/bell-veins.js, [L3](engine/src/landscape/mountain-heath.js#L3) engine/src/landscape/plant-shape.js

## [engine/src/landscape/mountain-surface.js](engine/src/landscape/mountain-surface.js)

- Exports · groundLayers, mountainSurface
- import · [L3](engine/src/landscape/mountain-surface.js#L3) engine/src/render/layer-sample.js, [L4](engine/src/landscape/mountain-surface.js#L4) engine/src/render/in-block.js, [L5](engine/src/landscape/mountain-surface.js#L5) engine/src/landscape/sediment-material.js, [L6](engine/src/landscape/mountain-surface.js#L6) engine/src/landscape/bank-sand.js, [L7](engine/src/landscape/mountain-surface.js#L7) engine/src/landscape/rock-material.js, [L8](engine/src/landscape/mountain-surface.js#L8) engine/src/landscape/meadow-cover.js, [L9](engine/src/landscape/mountain-surface.js#L9) engine/src/landscape/turf-mats.js, [L10](engine/src/landscape/mountain-surface.js#L10) engine/src/landscape/turf-crowns.js, [L11](engine/src/landscape/mountain-surface.js#L11) engine/src/landscape/ice-surface.js, [L12](engine/src/landscape/mountain-surface.js#L12) engine/src/landscape/snow-surface.js, [L13](engine/src/landscape/mountain-surface.js#L13) engine/src/liquid-surface.js

## [engine/src/landscape/nearby.js](engine/src/landscape/nearby.js)

- Exports · nearby

## [engine/src/landscape/noise.js](engine/src/landscape/noise.js)

- Exports · hash, noise

## [engine/src/landscape/outcrops.js](engine/src/landscape/outcrops.js)

- Exports · outcropSettings, outcrops
- import · [L1](engine/src/landscape/outcrops.js#L1) engine/src/landscape/bed-profile.js, [L2](engine/src/landscape/outcrops.js#L2) engine/src/landscape/noise.js

## [engine/src/landscape/patch-choice.js](engine/src/landscape/patch-choice.js)

- Exports · MORPH_END, MORPH_ROOM, NEIGHBOUR, PATCH_FLOATS, frustumPlanes, morphBand, patchAt, selectPatches, splitDistances
- import · [L3](engine/src/landscape/patch-choice.js#L3) engine/src/landscape/terrain-horizon.js

## [engine/src/landscape/patch-geometry.js](engine/src/landscape/patch-geometry.js)

- Exports · liftedVisibility, patchGeometry, patchSample
- import · [L2](engine/src/landscape/patch-geometry.js#L2) engine/src/landscape/lifted-boxes.js

## [engine/src/landscape/patch-heights.js](engine/src/landscape/patch-heights.js)

- Exports · groundBounds, patchHeights, quarterBounds, spanCells, tileSpans

## [engine/src/landscape/patch-light.js](engine/src/landscape/patch-light.js)

- Exports · patchLight
- import · [L4](engine/src/landscape/patch-light.js#L4) engine/src/render/three-adapter.js, [L5](engine/src/landscape/patch-light.js#L5) engine/src/render/depth-ahead.js, [L6](engine/src/landscape/patch-light.js#L6) engine/src/render/shade-blocks.js, [L7](engine/src/landscape/patch-light.js#L7) engine/src/render/material-record.js, [L8](engine/src/landscape/patch-light.js#L8) engine/src/landscape/pyramid.js

## [engine/src/landscape/patch-refinement.js](engine/src/landscape/patch-refinement.js)

- Exports · patchBytes, patchRefinement
- import · [L1](engine/src/landscape/patch-refinement.js#L1) engine/src/landscape/patch-geometry.js

## [engine/src/landscape/patch-transition.js](engine/src/landscape/patch-transition.js)

- Exports · patchTransition
- import · [L2](engine/src/landscape/patch-transition.js#L2) engine/src/landscape/region.js

## [engine/src/landscape/patch-uv.js](engine/src/landscape/patch-uv.js)

- Exports · patchUV

## [engine/src/landscape/patch-views.js](engine/src/landscape/patch-views.js)

- Exports · emptyHabitat, patchBounds, patchIndices, patchViews
- import · [L2](engine/src/landscape/patch-views.js#L2) engine/src/render/history.js, [L3](engine/src/landscape/patch-views.js#L3) engine/src/render/update-range.js, [L4](engine/src/landscape/patch-views.js#L4) engine/src/landscape/pyramid.js

## [engine/src/landscape/plant-shape.js](engine/src/landscape/plant-shape.js)

- Exports · mix, packPlant, plantBuffers, plantShape, radial, shift, tau, tint, unpackPlant, v
- import · [L1](engine/src/landscape/plant-shape.js#L1) engine/src/indexed-surface.js

## [engine/src/landscape/pyramid.js](engine/src/landscape/pyramid.js)

- Exports · MORPH_END, MORPH_ROOM, NEIGHBOUR, PATCH_FLOATS, PLACE_COOKED, PLACE_MADE, PLACE_MIXED, frustumPlanes, morphBand, openPyramid, patchAt, selectPatches, splitDistances
- import · [L17](engine/src/landscape/pyramid.js#L17) engine/src/landscape/patch-heights.js, [L18](engine/src/landscape/pyramid.js#L18) engine/src/landscape/codec.js, [L19](engine/src/landscape/pyramid.js#L19) engine/src/landscape/generate.js
- export · [L20](engine/src/landscape/pyramid.js#L20) engine/src/landscape/patch-choice.js

## [engine/src/landscape/region.js](engine/src/landscape/region.js)

- Exports · holdFirstView, pageRegion, pageWorkers
- import · [L1](engine/src/landscape/region.js#L1) engine/src/kept-answers.js

## [engine/src/landscape/resting-span.js](engine/src/landscape/resting-span.js)

- Exports · groundSection, restingSpan

## [engine/src/landscape/river-banks.js](engine/src/landscape/river-banks.js)

- Exports · bankSettings, riverBanks
- import · [L1](engine/src/landscape/river-banks.js#L1) engine/src/landscape/noise.js

## [engine/src/landscape/river-gravel.js](engine/src/landscape/river-gravel.js)

- Exports · gravelSettings, riverGravel
- import · [L1](engine/src/landscape/river-gravel.js#L1) engine/src/landscape/gravel-print.js, [L2](engine/src/landscape/river-gravel.js#L2) engine/src/landscape/deposits.js, [L3](engine/src/landscape/river-gravel.js#L3) engine/src/landscape/shingle.js, [L4](engine/src/landscape/river-gravel.js#L4) engine/src/landscape/nearby.js, [L5](engine/src/landscape/river-gravel.js#L5) engine/src/landscape/noise.js
- Settings · [tint:142](engine/src/landscape/river-gravel.js#L142)

## [engine/src/landscape/rock-material.js](engine/src/landscape/rock-material.js)

- Exports · rockMaterial, rockReading
- import · [L3](engine/src/landscape/rock-material.js#L3) engine/src/render/layer-sample.js, [L4](engine/src/landscape/rock-material.js#L4) engine/src/landscape/strata.js, [L5](engine/src/landscape/rock-material.js#L5) engine/src/landscape/shelf-relief.js, [L6](engine/src/landscape/rock-material.js#L6) engine/src/landscape/cliff-relief.js, [L7](engine/src/landscape/rock-material.js#L7) engine/src/landscape/stone-lichen.js, [L8](engine/src/landscape/rock-material.js#L8) engine/src/landscape/rock-sides.js

## [engine/src/landscape/rock-shelves.js](engine/src/landscape/rock-shelves.js)

- Exports · beddingCoordinate, rockShelves, shelfDistances, shelfSettings
- import · [L1](engine/src/landscape/rock-shelves.js#L1) engine/src/landscape/noise.js, [L2](engine/src/landscape/rock-shelves.js#L2) engine/src/landscape/shelf-collapse.js, [L3](engine/src/landscape/rock-shelves.js#L3) engine/src/landscape/lifted-boxes.js
- Settings · [grid:142](engine/src/landscape/rock-shelves.js#L142)

## [engine/src/landscape/rock-sides.js](engine/src/landscape/rock-sides.js)

- Exports · eachSide, oneStack, rockBeds, rockGrain
- import · [L2](engine/src/landscape/rock-sides.js#L2) engine/src/render/layer-sample.js, [L3](engine/src/landscape/rock-sides.js#L3) engine/src/render/in-block.js

## [engine/src/landscape/rockfall.js](engine/src/landscape/rockfall.js)

- Exports · fallSettings, rockfall, rockfallWork

## [engine/src/landscape/root-collar.js](engine/src/landscape/root-collar.js)

- Exports · rootCollar, sampleCollar

## [engine/src/landscape/root-earth.js](engine/src/landscape/root-earth.js)

- Exports · rootEarth
- import · [L2](engine/src/landscape/root-earth.js#L2) engine/src/landscape/noise.js

## [engine/src/landscape/root-region.js](engine/src/landscape/root-region.js)

- Exports · rootRegion
- import · [L1](engine/src/landscape/root-region.js#L1) engine/src/render/detail.js, [L2](engine/src/landscape/root-region.js#L2) engine/src/landscape/region.js, [L3](engine/src/landscape/root-region.js#L3) engine/src/landscape/ground-patches.js, [L4](engine/src/landscape/root-region.js#L4) engine/src/landscape/standing-roots.js, [L5](engine/src/landscape/root-region.js#L5) engine/src/landscape/root-collar.js
- resource · [L14](engine/src/landscape/root-region.js#L14) engine/src/landscape/root-relief-worker.js, [L42](engine/src/landscape/root-region.js#L42) engine/src/landscape/root-worker.js

## [engine/src/landscape/root-relief-worker.js](engine/src/landscape/root-relief-worker.js)

- import · [L2](engine/src/landscape/root-relief-worker.js#L2) engine/src/plant-relief.js, [L3](engine/src/landscape/root-relief-worker.js#L3) engine/src/landscape/patch-geometry.js

## [engine/src/landscape/root-worker.js](engine/src/landscape/root-worker.js)

- import · [L1](engine/src/landscape/root-worker.js#L1) engine/src/landscape/forest-patch-worker.js, [L2](engine/src/landscape/root-worker.js#L2) engine/src/landscape/standing-roots.js

## [engine/src/landscape/sedge-spike.js](engine/src/landscape/sedge-spike.js)

- Exports · sedgeSpike
- import · [L1](engine/src/landscape/sedge-spike.js#L1) engine/src/landscape/noise.js, [L2](engine/src/landscape/sedge-spike.js#L2) engine/src/landscape/plant-shape.js

## [engine/src/landscape/sediment-material.js](engine/src/landscape/sediment-material.js)

- Exports · sedimentMaterial, stoneGrading
- import · [L2](engine/src/landscape/sediment-material.js#L2) engine/src/render/layer-sample.js

## [engine/src/landscape/sediment.js](engine/src/landscape/sediment.js)

- Exports · sedimentAtlas

## [engine/src/landscape/shelf-collapse.js](engine/src/landscape/shelf-collapse.js)

- Exports · collapseShelves

## [engine/src/landscape/shelf-region.js](engine/src/landscape/shelf-region.js)

- Exports · iceRegion, shelfRegion
- import · [L3](engine/src/landscape/shelf-region.js#L3) engine/src/render/detail.js, [L4](engine/src/landscape/shelf-region.js#L4) engine/src/landscape/ground-patches.js, [L5](engine/src/landscape/shelf-region.js#L5) engine/src/landscape/region.js, [L6](engine/src/landscape/shelf-region.js#L6) engine/src/landscape/rock-shelves.js, [L7](engine/src/landscape/shelf-region.js#L7) engine/src/landscape/ice-relief.js
- resource · [L14](engine/src/landscape/shelf-region.js#L14) engine/src/landscape/shelf-worker.js
- Settings · [reach:10](engine/src/landscape/shelf-region.js#L10), [hold:10](engine/src/landscape/shelf-region.js#L10), [grid:15](engine/src/landscape/shelf-region.js#L15), [fineRadius:15](engine/src/landscape/shelf-region.js#L15), [fineFade:23](engine/src/landscape/shelf-region.js#L23), [fineStep:23](engine/src/landscape/shelf-region.js#L23), [fade:26](engine/src/landscape/shelf-region.js#L26)

## [engine/src/landscape/shelf-relief.js](engine/src/landscape/shelf-relief.js)

- Exports · shelfLayers, shelfRelief
- import · [L3](engine/src/landscape/shelf-relief.js#L3) engine/src/landscape/rock-shelves.js

## [engine/src/landscape/shelf-worker.js](engine/src/landscape/shelf-worker.js)

- import · [L1](engine/src/landscape/shelf-worker.js#L1) engine/src/landscape/world-ground.js, [L2](engine/src/landscape/shelf-worker.js#L2) engine/src/landscape/rock-shelves.js, [L3](engine/src/landscape/shelf-worker.js#L3) engine/src/landscape/ice-relief.js, [L4](engine/src/landscape/shelf-worker.js#L4) engine/src/kept-answers.js

## [engine/src/landscape/shingle.js](engine/src/landscape/shingle.js)

- Exports · settleStone, shingleBand
- import · [L1](engine/src/landscape/shingle.js#L1) engine/src/landscape/noise.js

## [engine/src/landscape/short-fescue.js](engine/src/landscape/short-fescue.js)

- Exports · shortFescue
- import · [L1](engine/src/landscape/short-fescue.js#L1) engine/src/landscape/noise.js, [L2](engine/src/landscape/short-fescue.js#L2) engine/src/landscape/plant-shape.js

## [engine/src/landscape/snow-drifts.js](engine/src/landscape/snow-drifts.js)

- Exports · driftSettings, meltDepth, snowDrifts
- import · [L1](engine/src/landscape/snow-drifts.js#L1) engine/src/landscape/bed-profile.js, [L2](engine/src/landscape/snow-drifts.js#L2) engine/src/landscape/noise.js

## [engine/src/landscape/snow-surface.js](engine/src/landscape/snow-surface.js)

- Exports · snowFinish, snowMaterial
- import · [L2](engine/src/landscape/snow-surface.js#L2) engine/src/render/layer-sample.js

## [engine/src/landscape/spray-anchors.js](engine/src/landscape/spray-anchors.js)

- Exports · joinLeaders, sprayAnchors, sprayGrid, sprayQuads
- import · [L2](engine/src/landscape/spray-anchors.js#L2) engine/src/plant-crown.js

## [engine/src/landscape/spray-imprint.js](engine/src/landscape/spray-imprint.js)

- Exports · imprintLevels, sprayImprint
- import · [L1](engine/src/landscape/spray-imprint.js#L1) engine/src/landscape/spray-anchors.js

## [engine/src/landscape/spray-library.js](engine/src/landscape/spray-library.js)

- Exports · growSprays, sprayBuffers, sprayLibrary, sprayPlans
- import · [L2](engine/src/landscape/spray-library.js#L2) engine/src/landscape/plant-shape.js, [L3](engine/src/landscape/spray-library.js#L3) engine/src/landscape/conifer-spray.js, [L4](engine/src/landscape/spray-library.js#L4) engine/src/landscape/spray-anchors.js, [L5](engine/src/landscape/spray-library.js#L5) engine/src/landscape/spray-imprint.js

## [engine/src/landscape/spray-region.js](engine/src/landscape/spray-region.js)

- Exports · prepareSprays, sprayRegion
- import · [L1](engine/src/landscape/spray-region.js#L1) engine/src/kept-answers.js, [L4](engine/src/landscape/spray-region.js#L4) engine/src/render/detail.js, [L5](engine/src/landscape/spray-region.js#L5) engine/src/render/sun-coverage.js, [L6](engine/src/landscape/spray-region.js#L6) engine/src/render/per-render.js, [L7](engine/src/landscape/spray-region.js#L7) engine/src/render/leaf.js, [L8](engine/src/landscape/spray-region.js#L8) engine/src/render/surface-gather.js, [L9](engine/src/landscape/spray-region.js#L9) engine/src/render/plant-cutout.js, [L10](engine/src/landscape/spray-region.js#L10) engine/src/render/stipple.js, [L11](engine/src/landscape/spray-region.js#L11) engine/src/plant-stand.js, [L12](engine/src/landscape/spray-region.js#L12) engine/src/landscape/forest.js, [L13](engine/src/landscape/spray-region.js#L13) engine/src/landscape/noise.js, [L14](engine/src/landscape/spray-region.js#L14) engine/src/landscape/spray-library.js, [L15](engine/src/landscape/spray-region.js#L15) engine/src/landscape/spray-anchors.js, [L16](engine/src/landscape/spray-region.js#L16) engine/src/landscape/spray-twigs.js, [L17](engine/src/landscape/spray-region.js#L17) engine/src/landscape/spray-shelter.js
- resource · [L69](engine/src/landscape/spray-region.js#L69) engine/src/landscape/spray-worker.js
- Settings · [needle:191](engine/src/landscape/spray-region.js#L191), [wood:219](engine/src/landscape/spray-region.js#L219)

## [engine/src/landscape/spray-sheets.js](engine/src/landscape/spray-sheets.js)

- Exports · spraySheets
- import · [L1](engine/src/landscape/spray-sheets.js#L1) engine/src/landscape/plant-shape.js

## [engine/src/landscape/spray-shelter.js](engine/src/landscape/spray-shelter.js)

- Exports · exposedSprays

## [engine/src/landscape/spray-twigs.js](engine/src/landscape/spray-twigs.js)

- Exports · extendBranches, pairedShoots

## [engine/src/landscape/spray-worker.js](engine/src/landscape/spray-worker.js)

- import · [L1](engine/src/landscape/spray-worker.js#L1) engine/src/landscape/spray-library.js, [L2](engine/src/landscape/spray-worker.js#L2) engine/src/kept-answers.js

## [engine/src/landscape/standing-roots.js](engine/src/landscape/standing-roots.js)

- Exports · rootProfile, standingRoots
- import · [L1](engine/src/landscape/standing-roots.js#L1) engine/src/indexed-surface.js, [L3](engine/src/landscape/standing-roots.js#L3) engine/src/landscape/noise.js, [L4](engine/src/landscape/standing-roots.js#L4) engine/src/landscape/forest.js, [L5](engine/src/landscape/standing-roots.js#L5) engine/src/landscape/root-collar.js, [L6](engine/src/landscape/standing-roots.js#L6) engine/src/landscape/nearby.js

## [engine/src/landscape/stone-exposure.js](engine/src/landscape/stone-exposure.js)

- Exports · stoneExposure
- import · [L1](engine/src/landscape/stone-exposure.js#L1) engine/src/landscape/noise.js

## [engine/src/landscape/stone-form.js](engine/src/landscape/stone-form.js)

- Exports · stoneForm
- import · [L1](engine/src/landscape/stone-form.js#L1) engine/src/indexed-surface.js, [L4](engine/src/landscape/stone-form.js#L4) engine/src/landscape/noise.js

## [engine/src/landscape/stone-fragments.js](engine/src/landscape/stone-fragments.js)

- Exports · fragments

## [engine/src/landscape/stone-grit-worker.js](engine/src/landscape/stone-grit-worker.js)

- import · [L1](engine/src/landscape/stone-grit-worker.js#L1) engine/src/landscape/world-ground.js, [L2](engine/src/landscape/stone-grit-worker.js#L2) engine/src/landscape/loose-soil.js, [L3](engine/src/landscape/stone-grit-worker.js#L3) engine/src/landscape/stone-grit.js, [L4](engine/src/landscape/stone-grit-worker.js#L4) engine/src/kept-answers.js

## [engine/src/landscape/stone-grit.js](engine/src/landscape/stone-grit.js)

- Exports · gritSettings, gritSize, stoneCut, stoneGrit
- import · [L2](engine/src/landscape/stone-grit.js#L2) engine/src/landscape/deposits.js, [L3](engine/src/landscape/stone-grit.js#L3) engine/src/landscape/stone-fragments.js, [L4](engine/src/landscape/stone-grit.js#L4) engine/src/landscape/grit-bed.js, [L5](engine/src/landscape/stone-grit.js#L5) engine/src/landscape/noise.js
- Settings · [grit:55](engine/src/landscape/stone-grit.js#L55)

## [engine/src/landscape/stone-joints.js](engine/src/landscape/stone-joints.js)

- Exports · blockClearance, blockMargin, blockProfile, fractureCount, jointSkin, joints, stoneJoints, stoneSeed
- import · [L2](engine/src/landscape/stone-joints.js#L2) engine/src/landscape/noise.js

## [engine/src/landscape/stone-lichen.js](engine/src/landscape/stone-lichen.js)

- Exports · rockLichen, stoneLichen
- import · [L2](engine/src/landscape/stone-lichen.js#L2) engine/src/liquid-surface.js, [L3](engine/src/landscape/stone-lichen.js#L3) engine/src/render/layer-sample.js
- Settings · [density:70](engine/src/landscape/stone-lichen.js#L70)

## [engine/src/landscape/stone-material.js](engine/src/landscape/stone-material.js)

- Exports · stoneModels, stoneSurface
- import · [L3](engine/src/landscape/stone-material.js#L3) engine/src/render/bare-shadows.js, [L4](engine/src/landscape/stone-material.js#L4) engine/src/render/layer-sample.js, [L5](engine/src/landscape/stone-material.js#L5) engine/src/landscape/fractured-stone.js, [L6](engine/src/landscape/stone-material.js#L6) engine/src/landscape/stone-joints.js, [L7](engine/src/landscape/stone-material.js#L7) engine/src/landscape/stone-lichen.js, [L8](engine/src/landscape/stone-material.js#L8) engine/src/landscape/stone-form.js

## [engine/src/landscape/stone-region.js](engine/src/landscape/stone-region.js)

- Exports · stoneRegion, stoneRows
- import · [L1](engine/src/landscape/stone-region.js#L1) engine/src/landscape/region.js, [L4](engine/src/landscape/stone-region.js#L4) engine/src/render/layer-sample.js, [L5](engine/src/landscape/stone-region.js#L5) engine/src/render/placement-motion.js, [L6](engine/src/landscape/stone-region.js#L6) engine/src/render/detail.js, [L7](engine/src/landscape/stone-region.js#L7) engine/src/render/changes.js, [L8](engine/src/landscape/stone-region.js#L8) engine/src/landscape/ground-patches.js, [L9](engine/src/landscape/stone-region.js#L9) engine/src/landscape/gravel-contact.js, [L10](engine/src/landscape/stone-region.js#L10) engine/src/landscape/loose-soil.js, [L11](engine/src/landscape/stone-region.js#L11) engine/src/landscape/stone-grit.js, [L12](engine/src/landscape/stone-region.js#L12) engine/src/landscape/instance-pages.js, [L13](engine/src/landscape/stone-region.js#L13) engine/src/landscape/deposits.js, [L14](engine/src/landscape/stone-region.js#L14) engine/src/landscape/boulder-beds.js, [L15](engine/src/landscape/stone-region.js#L15) engine/src/landscape/stone-material.js
- resource · [L58](engine/src/landscape/stone-region.js#L58) engine/src/landscape/stone-grit-worker.js, [L90](engine/src/landscape/stone-region.js#L90) engine/src/landscape/gravel-worker.js, [L133](engine/src/landscape/stone-region.js#L133) engine/src/landscape/deposit-worker.js
- Settings · [grit:61](engine/src/landscape/stone-region.js#L61), [fines:102](engine/src/landscape/stone-region.js#L102), [soilContact:116](engine/src/landscape/stone-region.js#L116), [lichen:118](engine/src/landscape/stone-region.js#L118), [tint:122](engine/src/landscape/stone-region.js#L122)

## [engine/src/landscape/strata.js](engine/src/landscape/strata.js)

- Exports · bedStrip, beds, rockColumn

## [engine/src/landscape/stream.js](engine/src/landscape/stream.js)

- Exports · tileStream

## [engine/src/landscape/swale.js](engine/src/landscape/swale.js)

- Exports · swaleWater
- import · [L1](engine/src/landscape/swale.js#L1) engine/src/landscape/bed-profile.js

## [engine/src/landscape/talus-blocks.js](engine/src/landscape/talus-blocks.js)

- Exports · talusBlocks
- import · [L1](engine/src/landscape/talus-blocks.js#L1) engine/src/landscape/noise.js, [L2](engine/src/landscape/talus-blocks.js#L2) engine/src/landscape/nearby.js, [L3](engine/src/landscape/talus-blocks.js#L3) engine/src/landscape/stone-joints.js, [L4](engine/src/landscape/talus-blocks.js#L4) engine/src/landscape/stone-exposure.js

## [engine/src/landscape/talus-plates.js](engine/src/landscape/talus-plates.js)

- Exports · cliffSources, talusPlates
- import · [L1](engine/src/landscape/talus-plates.js#L1) engine/src/landscape/bed-profile.js, [L2](engine/src/landscape/talus-plates.js#L2) engine/src/landscape/noise.js, [L3](engine/src/landscape/talus-plates.js#L3) engine/src/landscape/nearby.js

## [engine/src/landscape/talus.js](engine/src/landscape/talus.js)

- Exports · settleStone, talusCover, talusFans, talusSettings
- import · [L1](engine/src/landscape/talus.js#L1) engine/src/landscape/bed-profile.js, [L2](engine/src/landscape/talus.js#L2) engine/src/landscape/noise.js

## [engine/src/landscape/terrain-horizon.js](engine/src/landscape/terrain-horizon.js)

- Exports · skyline

## [engine/src/landscape/terrain-maps-worker.js](engine/src/landscape/terrain-maps-worker.js)

- import · [L1](engine/src/landscape/terrain-maps-worker.js#L1) engine/src/landscape/watershed.js, [L2](engine/src/landscape/terrain-maps-worker.js#L2) engine/src/landscape/terrain-maps.js, [L3](engine/src/landscape/terrain-maps-worker.js#L3) engine/src/kept-answers.js

## [engine/src/landscape/terrain-maps.js](engine/src/landscape/terrain-maps.js)

- Exports · joinTerrain, terrainFall, terrainMaps, terrainMapsFrom, terrainStrip
- import · [L1](engine/src/landscape/terrain-maps.js#L1) engine/src/landscape/watershed.js, [L2](engine/src/landscape/terrain-maps.js#L2) engine/src/landscape/rockfall.js, [L3](engine/src/landscape/terrain-maps.js#L3) engine/src/kept-answers.js, [L4](engine/src/landscape/terrain-maps.js#L4) engine/src/pressed.js

## [engine/src/landscape/tile-news.js](engine/src/landscape/tile-news.js)

- Exports · tileNews

## [engine/src/landscape/tile-worker.js](engine/src/landscape/tile-worker.js)

- Exports · tileRequest
- import · [L6](engine/src/landscape/tile-worker.js#L6) engine/src/landscape/codec.js, [L7](engine/src/landscape/tile-worker.js#L7) engine/src/landscape/generate.js, [L8](engine/src/landscape/tile-worker.js#L8) engine/src/landscape/patch-heights.js, [L9](engine/src/landscape/tile-worker.js#L9) engine/src/pressed.js

## [engine/src/landscape/timberline.js](engine/src/landscape/timberline.js)

- Exports · timberline, timberlineSettings
- import · [L1](engine/src/landscape/timberline.js#L1) engine/src/crown-profile.js, [L2](engine/src/landscape/timberline.js#L2) engine/src/landscape/noise.js
- Settings · [crown:19](engine/src/landscape/timberline.js#L19)

## [engine/src/landscape/turf-crowns.js](engine/src/landscape/turf-crowns.js)

- Exports · leafAgeBands, turfCrowns
- import · [L2](engine/src/landscape/turf-crowns.js#L2) engine/src/render/wind.js, [L3](engine/src/landscape/turf-crowns.js#L3) engine/src/landscape/tussock.js

## [engine/src/landscape/turf-mats.js](engine/src/landscape/turf-mats.js)

- Exports · turfMats
- import · [L2](engine/src/landscape/turf-mats.js#L2) engine/src/render/wind.js, [L3](engine/src/landscape/turf-mats.js#L3) engine/src/landscape/tussock.js

## [engine/src/landscape/tussock.js](engine/src/landscape/tussock.js)

- Exports · ageCode, crownCode, growthCode, tussockRoot

## [engine/src/landscape/valley-cuts.js](engine/src/landscape/valley-cuts.js)

- Exports · foothillSettings, foothills, valleyCuts, valleyFlanks
- import · [L1](engine/src/landscape/valley-cuts.js#L1) engine/src/landscape/noise.js

## [engine/src/landscape/washed-wood.js](engine/src/landscape/washed-wood.js)

- Exports · washedProfile, washedSettings
- import · [L1](engine/src/landscape/washed-wood.js#L1) engine/src/landscape/noise.js

## [engine/src/landscape/watershed.js](engine/src/landscape/watershed.js)

- Exports · watershed, watershedRecipe
- import · [L1](engine/src/landscape/watershed.js#L1) engine/src/landscape/talus.js, [L2](engine/src/landscape/watershed.js#L2) engine/src/landscape/outcrops.js, [L3](engine/src/landscape/watershed.js#L3) engine/src/landscape/river-banks.js, [L4](engine/src/landscape/watershed.js#L4) engine/src/landscape/valley-cuts.js, [L5](engine/src/landscape/watershed.js#L5) engine/src/landscape/snow-drifts.js, [L6](engine/src/landscape/watershed.js#L6) engine/src/landscape/alpine.js, [L7](engine/src/landscape/watershed.js#L7) engine/src/landscape/glaciers.js, [L8](engine/src/landscape/watershed.js#L8) engine/src/landscape/cirques.js, [L9](engine/src/landscape/watershed.js#L9) engine/src/landscape/noise.js, [L10](engine/src/landscape/watershed.js#L10) engine/src/landscape/strata.js

## [engine/src/landscape/waterway.js](engine/src/landscape/waterway.js)

- Exports · waterway

## [engine/src/landscape/wildflowers.js](engine/src/landscape/wildflowers.js)

- Exports · harebell, yarrow
- import · [L1](engine/src/landscape/wildflowers.js#L1) engine/src/landscape/noise.js, [L2](engine/src/landscape/wildflowers.js#L2) engine/src/landscape/plant-shape.js

## [engine/src/landscape/willow.js](engine/src/landscape/willow.js)

- Exports · willow
- import · [L1](engine/src/landscape/willow.js#L1) engine/src/landscape/spray-sheets.js, [L2](engine/src/landscape/willow.js#L2) engine/src/landscape/noise.js, [L3](engine/src/landscape/willow.js#L3) engine/src/landscape/plant-shape.js, [L4](engine/src/landscape/willow.js#L4) engine/src/landscape/leaf-veins.js

## [engine/src/landscape/wood-form.js](engine/src/landscape/wood-form.js)

- Exports · woodForm
- import · [L1](engine/src/landscape/wood-form.js#L1) engine/src/indexed-surface.js, [L2](engine/src/landscape/wood-form.js#L2) engine/src/landscape/root-earth.js, [L3](engine/src/landscape/wood-form.js#L3) engine/src/landscape/washed-wood.js, [L4](engine/src/landscape/wood-form.js#L4) engine/src/landscape/wood-roots.js, [L6](engine/src/landscape/wood-form.js#L6) engine/src/landscape/noise.js

## [engine/src/landscape/wood-material.js](engine/src/landscape/wood-material.js)

- Exports · woodMaterial

## [engine/src/landscape/wood-region.js](engine/src/landscape/wood-region.js)

- Exports · woodAspect, woodFootprints, woodModels, woodRegion, woodRows
- import · [L2](engine/src/landscape/wood-region.js#L2) engine/src/landscape/region.js, [L3](engine/src/landscape/wood-region.js#L3) engine/src/landscape/instance-pages.js, [L4](engine/src/landscape/wood-region.js#L4) engine/src/landscape/deadwood.js, [L5](engine/src/landscape/wood-region.js#L5) engine/src/landscape/wood-material.js, [L6](engine/src/landscape/wood-region.js#L6) engine/src/render/bare-shadows.js, [L7](engine/src/landscape/wood-region.js#L7) engine/src/landscape/wood-form.js
- resource · [L66](engine/src/landscape/wood-region.js#L66) engine/src/landscape/wood-worker.js
- Settings · [surface:63](engine/src/landscape/wood-region.js#L63)

## [engine/src/landscape/wood-roots.js](engine/src/landscape/wood-roots.js)

- Exports · rootPlate
- import · [L2](engine/src/landscape/wood-roots.js#L2) engine/src/landscape/noise.js

## [engine/src/landscape/wood-worker.js](engine/src/landscape/wood-worker.js)

- import · [L1](engine/src/landscape/wood-worker.js#L1) engine/src/landscape/world-ground.js, [L2](engine/src/landscape/wood-worker.js#L2) engine/src/landscape/deadwood.js, [L3](engine/src/landscape/wood-worker.js#L3) engine/src/kept-answers.js

## [engine/src/landscape/world-ground.js](engine/src/landscape/world-ground.js)

- Exports · worldGround
- import · [L1](engine/src/landscape/world-ground.js#L1) engine/src/landscape/watershed.js

## [engine/src/layered/around.js](engine/src/layered/around.js)

- Exports · bending, distances, evened, sharpSides, sideOf, withoutFins

## [engine/src/layered/ask.js](engine/src/layered/ask.js)

- Exports · asker, blockReader
- import · [L7](engine/src/layered/ask.js#L7) engine/src/layered/stack.js, [L8](engine/src/layered/ask.js#L8) engine/src/layered/pieces.js, [L9](engine/src/layered/ask.js#L9) engine/src/layered/volumes.js, [L10](engine/src/layered/ask.js#L10) engine/src/layered/pictures.js

## [engine/src/layered/cast.js](engine/src/layered/cast.js)

- Exports · reliefShadows
- import · [L33](engine/src/layered/cast.js#L33) engine/src/layered/words.js
- Settings · [set:178](engine/src/layered/cast.js#L178)

## [engine/src/layered/evaluate.js](engine/src/layered/evaluate.js)

- Exports · EXTRAS, evaluator
- import · [L11](engine/src/layered/evaluate.js#L11) engine/src/render/layer-sample.js, [L12](engine/src/layered/evaluate.js#L12) engine/src/layered/maps.js, [L13](engine/src/layered/evaluate.js#L13) engine/src/layered/pieces.js, [L14](engine/src/layered/evaluate.js#L14) engine/src/layered/volumes.js, [L15](engine/src/layered/evaluate.js#L15) engine/src/layered/pictures.js, [L16](engine/src/layered/evaluate.js#L16) engine/src/layered/patches.js, [L17](engine/src/layered/evaluate.js#L17) engine/src/layered/stack.js, [L18](engine/src/layered/evaluate.js#L18) engine/src/layered/words.js

## [engine/src/layered/footing.js](engine/src/layered/footing.js)

- Exports · footing, fromAbove

## [engine/src/layered/index.js](engine/src/layered/index.js)

- Exports · createLayered, loadSurfaces, patchesOf, stackOf, surfacesOf
- import · [L34](engine/src/layered/index.js#L34) engine/src/layered/pack.js, [L35](engine/src/layered/index.js#L35) engine/src/layered/stack.js, [L36](engine/src/layered/index.js#L36) engine/src/layered/evaluate.js, [L37](engine/src/layered/index.js#L37) engine/src/layered/volumes.js, [L38](engine/src/layered/index.js#L38) engine/src/layered/patches.js, [L39](engine/src/layered/index.js#L39) engine/src/layered/shapes.js, [L40](engine/src/layered/index.js#L40) engine/src/layered/tessellate.js, [L41](engine/src/layered/index.js#L41) engine/src/layered/material.js, [L42](engine/src/layered/index.js#L42) engine/src/layered/once.js, [L43](engine/src/layered/index.js#L43) engine/src/layered/model.js, [L44](engine/src/layered/index.js#L44) engine/src/layered/ask.js, [L45](engine/src/layered/index.js#L45) engine/src/layered/footing.js, [L46](engine/src/layered/index.js#L46) engine/src/layered/pictures.js, [L47](engine/src/layered/index.js#L47) engine/src/layered/weather.js

## [engine/src/layered/maps.js](engine/src/layered/maps.js)

- Exports · CHANNELS, fitDepth, isPicture, mapsOfMaterial, quantiles, recognise, sourcesOf

## [engine/src/layered/marks.js](engine/src/layered/marks.js)

- Exports · boot, pressMap, sheet, tyre
- export · [L25](engine/src/layered/marks.js#L25) engine/src/layered/tread.js

## [engine/src/layered/material.js](engine/src/layered/material.js)

- Exports · castWhole, layeredHalves, layeredMaterial, roomFor
- import · [L10](engine/src/layered/material.js#L10) engine/src/layered/words.js, [L11](engine/src/layered/material.js#L11) engine/src/layered/maps.js

## [engine/src/layered/model.js](engine/src/layered/model.js)

- Exports · dressed, kept, partOf, surfacesOf
- import · [L9](engine/src/layered/model.js#L9) engine/src/layered/maps.js

## [engine/src/layered/once.js](engine/src/layered/once.js)

- Exports · shadeOnce
- import · [L36](engine/src/layered/once.js#L36) engine/src/render/three-adapter.js, [L37](engine/src/layered/once.js#L37) engine/src/virtual/nodes.js, [L38](engine/src/layered/once.js#L38) engine/src/layered/cast.js, [L39](engine/src/layered/once.js#L39) engine/src/layered/tessellate.js, [L40](engine/src/layered/once.js#L40) engine/src/layered/words.js

## [engine/src/layered/pack.js](engine/src/layered/pack.js)

- Exports · loadSurfaces
- import · [L17](engine/src/layered/pack.js#L17) engine/src/render/three-adapter.js, [L18](engine/src/layered/pack.js#L18) engine/src/layered/maps.js

## [engine/src/layered/patches.js](engine/src/layered/patches.js)

- Exports · CORNERS, DEEPEST, EASE, FINEST, PART, ROUND, SEAM, SIDE, WALLS, half, hasInside, levelsOf, originOf, patchesOf, presence, triangleOf, unhalf, unocta, vertexAt, vertexOf
- import · [L12](engine/src/layered/patches.js#L12) engine/src/scene/meshopt-core.js, [L13](engine/src/layered/patches.js#L13) engine/src/mesh-numbers.js, [L14](engine/src/layered/patches.js#L14) engine/src/layered/around.js, [L15](engine/src/layered/patches.js#L15) engine/src/layered/rounder.js

## [engine/src/layered/pictures.js](engine/src/layered/pictures.js)

- Exports · forMask, pictureIn, rangeOf, repeats, sizeOf, steepestOf
- import · [L9](engine/src/layered/pictures.js#L9) engine/src/render/three-adapter.js

## [engine/src/layered/pieces.js](engine/src/layered/pieces.js)

- Exports · ballAt, pieceAt, pieceNodes, pieceTable, sideAt
- import · [L16](engine/src/layered/pieces.js#L16) engine/src/layered/volumes.js, [L17](engine/src/layered/pieces.js#L17) engine/src/layered/words.js

## [engine/src/layered/rounder.js](engine/src/layered/rounder.js)

- Exports · filled, partsIn, partsOf, rounder
- import · [L13](engine/src/layered/rounder.js#L13) engine/src/layered/around.js, [L14](engine/src/layered/rounder.js#L14) engine/src/mesh-numbers.js

## [engine/src/layered/shapes-worker.js](engine/src/layered/shapes-worker.js)

- import · [L2](engine/src/layered/shapes-worker.js#L2) engine/src/scene/meshopt-core.js, [L3](engine/src/layered/shapes-worker.js#L3) engine/src/layered/patches.js, [L4](engine/src/layered/shapes-worker.js#L4) engine/src/layered/shapes.js

## [engine/src/layered/shapes.js](engine/src/layered/shapes.js)

- Exports · meshLike, shapesOf
- import · [L4](engine/src/layered/shapes.js#L4) engine/src/layered/patches.js, [L5](engine/src/layered/shapes.js#L5) engine/src/layered/rounder.js, [L6](engine/src/layered/shapes.js#L6) engine/src/mesh-numbers.js
- resource · [L41](engine/src/layered/shapes.js#L41) engine/src/layered/shapes-worker.js

## [engine/src/layered/stack.js](engine/src/layered/stack.js)

- Exports · BOTH, KINDS, PROJECTIONS, RULES, VIEWS, dipOf, ease, frays, join, levelFor, recognise, stackOf
- import · [L32](engine/src/layered/stack.js#L32) engine/src/layered/maps.js

## [engine/src/layered/tessellate.js](engine/src/layered/tessellate.js)

- Exports · boundTo, createRoom, sharesOf, steer, tessellator, turnOf, unfair, unfold, versionFor
- import · [L31](engine/src/layered/tessellate.js#L31) engine/src/virtual/nodes.js, [L32](engine/src/layered/tessellate.js#L32) engine/src/virtual/hooks.js, [L33](engine/src/layered/tessellate.js#L33) engine/src/render/lean-shaders.js, [L34](engine/src/layered/tessellate.js#L34) engine/src/layered/patches.js

## [engine/src/layered/tread.js](engine/src/layered/tread.js)

- Exports · boot, bootPressure, inside, tyre, tyrePressure
- import · [L1](engine/src/layered/tread.js#L1) engine/src/physics/turns.js

## [engine/src/layered/volumes.js](engine/src/layered/volumes.js)

- Exports · ASKEW, askew, noiseVolume, sendLevels, stampVolume, straight

## [engine/src/layered/weather.js](engine/src/layered/weather.js)

- Exports · byWeather, standing

## [engine/src/layered/words.js](engine/src/layered/words.js)

- Exports · ACROSS, BESIDE, BYTES, FOLD, MORE, SMALL, UNFOLD, across, beside, bytes, fold, over, pick, unfold, worked

## [engine/src/leaf-coverage.js](engine/src/leaf-coverage.js)

- Exports · leafCoverage

## [engine/src/light-buffers.js](engine/src/light-buffers.js)

- Exports · lightArray, lightBuffers
- Settings · [sharedLightBuffers:41](engine/src/light-buffers.js#L41)

## [engine/src/lighting/box-field.js](engine/src/lighting/box-field.js)

- Exports · appendBox, boxField

## [engine/src/lighting/cloud-layer.js](engine/src/lighting/cloud-layer.js)

- Exports · cloudLayer
- import · [L3](engine/src/lighting/cloud-layer.js#L3) engine/src/lighting/moon.js, [L4](engine/src/lighting/cloud-layer.js#L4) engine/src/cloud-field.js, [L5](engine/src/lighting/cloud-layer.js#L5) engine/src/cloud-texture.js, [L6](engine/src/lighting/cloud-layer.js#L6) engine/src/lighting/cloud-radiance.js, [L7](engine/src/lighting/cloud-layer.js#L7) engine/src/lighting/weather.js, [L8](engine/src/lighting/cloud-layer.js#L8) engine/src/lighting/cloud-shadow.js, [L9](engine/src/lighting/cloud-layer.js#L9) engine/src/lighting/sun-light.js, [L10](engine/src/lighting/cloud-layer.js#L10) engine/src/render/per-render.js

## [engine/src/lighting/cloud-radiance.js](engine/src/lighting/cloud-radiance.js)

- Exports · cloudRows, cloudShadowNode, cloudVolume, cloudySkyNode
- import · [L3](engine/src/lighting/cloud-radiance.js#L3) engine/src/cloud-banks.js, [L4](engine/src/lighting/cloud-radiance.js#L4) engine/src/cloud-texture.js, [L5](engine/src/lighting/cloud-radiance.js#L5) engine/src/lighting/weather.js, [L6](engine/src/lighting/cloud-radiance.js#L6) engine/src/lighting/scattering.js

## [engine/src/lighting/cloud-shadow.js](engine/src/lighting/cloud-shadow.js)

- Exports · cloudShade, cloudShadow, projectClouds

## [engine/src/lighting/day-cycle.js](engine/src/lighting/day-cycle.js)

- Exports · dayCycle, equinoxSun, interpolate, sampleCycle, skyTint, solarDirection, solarPath

## [engine/src/lighting/daylight.js](engine/src/lighting/daylight.js)

- Exports · daylightAir, daylightSettings, daylightSky, pictureSun, requestedClouds, requestedHaze, requestedWeather
- import · [L3](engine/src/lighting/daylight.js#L3) engine/src/render/per-render.js, [L4](engine/src/lighting/daylight.js#L4) engine/src/lighting/haze-shadows.js, [L5](engine/src/lighting/daylight.js#L5) engine/src/lighting/haze.js, [L6](engine/src/lighting/daylight.js#L6) engine/src/lighting/cloud-layer.js, [L7](engine/src/lighting/daylight.js#L7) engine/src/lighting/weather.js, [L8](engine/src/lighting/daylight.js#L8) engine/src/render/sky-probe.js, [L9](engine/src/lighting/daylight.js#L9) engine/src/render/sun-grid.js, [L10](engine/src/lighting/daylight.js#L10) engine/src/lighting/scattering.js, [L11](engine/src/lighting/daylight.js#L11) engine/src/lighting/moon.js, [L12](engine/src/lighting/daylight.js#L12) engine/src/lighting/star-light.js, [L13](engine/src/lighting/daylight.js#L13) engine/src/lighting/night.js, [L14](engine/src/lighting/daylight.js#L14) engine/src/lighting/sky-radiance.js, [L15](engine/src/lighting/daylight.js#L15) engine/src/lighting/sun-light.js

## [engine/src/lighting/haze-shadows.js](engine/src/lighting/haze-shadows.js)

- Exports · hazeShadows
- import · [L3](engine/src/lighting/haze-shadows.js#L3) engine/src/render/per-render.js, [L4](engine/src/lighting/haze-shadows.js#L4) engine/src/lighting/scattering.js, [L5](engine/src/lighting/haze-shadows.js#L5) engine/src/lighting/cloud-shadow.js, [L6](engine/src/lighting/haze-shadows.js#L6) engine/src/clouds/shade-read.js, [L7](engine/src/lighting/haze-shadows.js#L7) engine/src/lighting/horizon.js

## [engine/src/lighting/haze.js](engine/src/lighting/haze.js)

- Exports · daylightHaze, hazeSettings
- import · [L3](engine/src/lighting/haze.js#L3) engine/src/render/per-render.js, [L4](engine/src/lighting/haze.js#L4) engine/src/lighting/moon.js, [L5](engine/src/lighting/haze.js#L5) engine/src/lighting/scattering.js

## [engine/src/lighting/horizon.js](engine/src/lighting/horizon.js)

- Exports · horizonGrid, horizonShader, rayPlan, terrainHorizon, terrainShade, terrainShadow
- import · [L3](engine/src/lighting/horizon.js#L3) engine/src/lighting/scattering.js, [L4](engine/src/lighting/horizon.js#L4) engine/src/lighting/sun-light.js

## [engine/src/lighting/moon.js](engine/src/lighting/moon.js)

- Exports · beam, moonSettings, moonWeight, moonrise, skyKey

## [engine/src/lighting/night.js](engine/src/lighting/night.js)

- Exports · airglow, nightSettings, nightSky, nightWeight, shell, twilight
- import · [L1](engine/src/lighting/night.js#L1) engine/src/lighting/moon.js, [L2](engine/src/lighting/night.js#L2) engine/src/lighting/star-field.js, [L3](engine/src/lighting/night.js#L3) engine/src/lighting/scattering.js
- Settings · [zenith:36](engine/src/lighting/night.js#L36)

## [engine/src/lighting/probe-worker.js](engine/src/lighting/probe-worker.js)

- import · [L1](engine/src/lighting/probe-worker.js#L1) engine/src/lighting/box-field.js, [L2](engine/src/lighting/probe-worker.js#L2) engine/src/lighting/transport.js

## [engine/src/lighting/scattering.js](engine/src/lighting/scattering.js)

- Exports · aerosolPhase, atmosphereTables, earth, skyCeiling, skyRadiance, skyRay, viewColumns

## [engine/src/lighting/sky-radiance.js](engine/src/lighting/sky-radiance.js)

- Exports · inner, outer, skyLighting, skyRadianceNode
- import · [L3](engine/src/lighting/sky-radiance.js#L3) engine/src/lighting/moon.js, [L4](engine/src/lighting/sky-radiance.js#L4) engine/src/lighting/night.js, [L5](engine/src/lighting/sky-radiance.js#L5) engine/src/lighting/scattering.js

## [engine/src/lighting/star-field.js](engine/src/lighting/star-field.js)

- Exports · bin, grid, pad, starField, starFrame, starSettings

## [engine/src/lighting/star-light.js](engine/src/lighting/star-light.js)

- Exports · starLight
- import · [L3](engine/src/lighting/star-light.js#L3) engine/src/lighting/star-field.js, [L4](engine/src/lighting/star-light.js#L4) engine/src/lighting/night.js
- Settings · [brightness:38](engine/src/lighting/star-light.js#L38)

## [engine/src/lighting/sun-light.js](engine/src/lighting/sun-light.js)

- Exports · sunLight, sunRise
- import · [L3](engine/src/lighting/sun-light.js#L3) engine/src/render/per-render.js

## [engine/src/lighting/transport.js](engine/src/lighting/transport.js)

- Exports · directions, farPitch, indirect, pitch, probeCell, probeLattice, volumeSize

## [engine/src/lighting/weather.js](engine/src/lighting/weather.js)

- Exports · cloudSettings, shadowSpan, sunPlane, weatherMap, weatherSpan

## [engine/src/lights.js](engine/src/lights.js)

- Exports · makeLights, vector
- import · [L1](engine/src/lights.js#L1) engine/src/surface-types.js, [L2](engine/src/lights.js#L2) engine/src/droplets.js, [L3](engine/src/lights.js#L3) engine/src/light-buffers.js, [L6](engine/src/lights.js#L6) engine/src/clusters.js, [L7](engine/src/lights.js#L7) engine/src/local-shadows.js, [L8](engine/src/lights.js#L8) engine/src/volumes.js, [L9](engine/src/lights.js#L9) engine/src/lamp-shadows.js, [L10](engine/src/lights.js#L10) engine/src/flame.js, [L11](engine/src/lights.js#L11) engine/src/authoring.js
- Settings · [volumeEffects:188](engine/src/lights.js#L188), [effects:188](engine/src/lights.js#L188), [sun:190](engine/src/lights.js#L190), [twilight:190](engine/src/lights.js#L190), [spellShadows:197](engine/src/lights.js#L197), [lampShadows:198](engine/src/lights.js#L198), [spellLights:208](engine/src/lights.js#L208), [lanterns:210](engine/src/lights.js#L210), [fixtureLights:218](engine/src/lights.js#L218), [spellBounce:224](engine/src/lights.js#L224), [clusteredLights:225](engine/src/lights.js#L225)

## [engine/src/liquid-bed.js](engine/src/liquid-bed.js)

- Exports · bedFromMeshes, liquidBed

## [engine/src/liquid-cook.js](engine/src/liquid-cook.js)

- Exports · cookLiquid, cookLiquids, packLiquid, unpackLiquid
- import · [L13](engine/src/liquid-cook.js#L13) engine/src/liquid-stack.js, [L14](engine/src/liquid-cook.js#L14) engine/src/liquid-sim.js, [L15](engine/src/liquid-cook.js#L15) engine/src/liquid-bed.js, [L16](engine/src/liquid-cook.js#L16) engine/src/liquids.js

## [engine/src/liquid-falls.js](engine/src/liquid-falls.js)

- Exports · waterfallBands, waterfallGeometry, waterfallImpacts, waterfallMesh
- import · [L3](engine/src/liquid-falls.js#L3) engine/src/liquid-surface.js

## [engine/src/liquid-glint.js](engine/src/liquid-glint.js)

- Exports · WaveMaterial, glintRatio

## [engine/src/liquid-light.js](engine/src/liquid-light.js)

- Exports · LiquidBedMaterial
- import · [L3](engine/src/liquid-light.js#L3) engine/src/caustics.js, [L4](engine/src/liquid-light.js#L4) engine/src/liquid-waves.js

## [engine/src/liquid-material.js](engine/src/liquid-material.js)

- Exports · liquidMaterial

## [engine/src/liquid-optics.js](engine/src/liquid-optics.js)

- Exports · bedColumn, waterMirror

## [engine/src/liquid-ripples.js](engine/src/liquid-ripples.js)

- Exports · FOAM, foamFade, foamRate, liquidRipples, rippleReference, rippleSpeed, rippleWorld, splashImpulses
- import · [L3](engine/src/liquid-ripples.js#L3) engine/src/render/per-render.js

## [engine/src/liquid-sim.js](engine/src/liquid-sim.js)

- Exports · SIM_KINDS, SIM_MEETS, SIM_SUB, liquidCore, liquidModule, liquidSim, simWords, stepCells
- import · [L19](engine/src/liquid-sim.js#L19) engine/src/media.js
- resource · [L29](engine/src/liquid-sim.js#L29) engine/src/liquid-sim.wasm

## [engine/src/liquid-spray.js](engine/src/liquid-spray.js)

- Exports · PLUNGE, SPRAY, liquidSpray, sprayOf, waterfallSpray

## [engine/src/liquid-stack-textures.js](engine/src/liquid-stack-textures.js)

- Exports · regionSheet, stackTextures, tableTexture
- import · [L3](engine/src/liquid-stack-textures.js#L3) engine/src/liquid-stack.js, [L4](engine/src/liquid-stack-textures.js#L4) engine/src/liquids.js

## [engine/src/liquid-stack.js](engine/src/liquid-stack.js)

- Exports · STACK_BYTES, STACK_FLOATS, channel, levelHalf, liquidRegion, liquidStack, stackDatum, toHalf

## [engine/src/liquid-surface.js](engine/src/liquid-surface.js)

- Exports · liquidNoise, liquidSurface
- import · [L1](engine/src/liquid-surface.js#L1) engine/src/liquid-waves.js, [L2](engine/src/liquid-surface.js#L2) engine/src/liquid-optics.js, [L3](engine/src/liquid-surface.js#L3) engine/src/liquid-glint.js, [L4](engine/src/liquid-surface.js#L4) engine/src/liquid-swell.js, [L5](engine/src/liquid-surface.js#L5) engine/src/water/scene-copy.js, [L6](engine/src/liquid-surface.js#L6) engine/src/render/veil.js, [L7](engine/src/liquid-surface.js#L7) engine/src/render/three-adapter.js

## [engine/src/liquid-swell.js](engine/src/liquid-swell.js)

- Exports · surfaceSwell, swellSettings, swellSheet, swellSpectrum, swellWash

## [engine/src/liquid-thread-worker.js](engine/src/liquid-thread-worker.js)

- import · [L3](engine/src/liquid-thread-worker.js#L3) engine/src/liquid-thread.js

## [engine/src/liquid-thread.js](engine/src/liquid-thread.js)

- Exports · liquidThread, liquidThreadHost
- import · [L32](engine/src/liquid-thread.js#L32) engine/src/liquid-stack.js, [L33](engine/src/liquid-thread.js#L33) engine/src/liquid-sim.js, [L34](engine/src/liquid-thread.js#L34) engine/src/liquid-cook.js, [L35](engine/src/liquid-thread.js#L35) engine/src/liquids.js
- resource · [L323](engine/src/liquid-thread.js#L323) engine/src/liquid-thread-worker.js

## [engine/src/liquid-waves.js](engine/src/liquid-waves.js)

- Exports · WAVE_LOOP, believedSpeed, seenSlope, shownCover, waveDrift, waveSample, waveSlope, waveSpectrum, waveTiles

## [engine/src/liquid-wet.js](engine/src/liquid-wet.js)

- Exports · sprayField, sprayWash
- import · [L3](engine/src/liquid-wet.js#L3) engine/src/liquid-surface.js

## [engine/src/liquid-writers.js](engine/src/liquid-writers.js)

- Exports · basin, courseRegion, vesselRegion, waterlineDry, waterwayRegion
- import · [L9](engine/src/liquid-writers.js#L9) engine/src/liquid-stack.js

## [engine/src/liquid.js](engine/src/liquid.js)

- Exports · liquidMotion, liquidPlane, liquidProfile, volumeBelow

## [engine/src/liquids.js](engine/src/liquids.js)

- Exports · LIQUIDS, LIQUID_FLOATS, REACTIONS, WATERS, liquidTable, mixDye

## [engine/src/local-shadows.js](engine/src/local-shadows.js)

- Exports · localShadows

## [engine/src/map.js](engine/src/map.js)

- Exports · buildMap, decodeChunk, groundMeshes, mapInputs, validate
- import · [L1](engine/src/map.js#L1) engine/src/scene/motion.js, [L2](engine/src/map.js#L2) engine/src/match.js, [L3](engine/src/map.js#L3) engine/src/material-pool.js, [L4](engine/src/map.js#L4) engine/src/alpine.js, [L5](engine/src/map.js#L5) engine/src/backlight.js, [L6](engine/src/map.js#L6) engine/src/openings.js, [L7](engine/src/map.js#L7) engine/src/leaf-coverage.js, [L8](engine/src/map.js#L8) engine/src/talus.js, [L9](engine/src/map.js#L9) engine/src/runtime.js, [L10](engine/src/map.js#L10) engine/src/probe.js, [L11](engine/src/map.js#L11) engine/src/field-build.js, [L12](engine/src/map.js#L12) engine/src/streaming.js, [L14](engine/src/map.js#L14) engine/src/queries.js, [L15](engine/src/map.js#L15) engine/src/hearth.js, [L16](engine/src/map.js#L16) engine/src/kit.js, [L17](engine/src/map.js#L17) engine/src/model-loader.js, [L20](engine/src/map.js#L20) engine/src/surfaces.js, [L21](engine/src/map.js#L21) engine/src/batches.js, [L22](engine/src/map.js#L22) engine/src/road-rain.js, [L23](engine/src/map.js#L23) engine/src/river-ribbon.js, [L24](engine/src/map.js#L24) engine/src/prop-lights.js, [L25](engine/src/map.js#L25) engine/src/scene/fixtures.js, [L26](engine/src/map.js#L26) engine/src/rain.js
- lazy · [L389](engine/src/map.js#L389) engine/src/woodland.js
- Settings · [preset:196](engine/src/map.js#L196), [sharedKitMaterials:254](engine/src/map.js#L254), [progressiveLOD:269](engine/src/map.js#L269), [rainImpacts:347](engine/src/map.js#L347), [rain:347](engine/src/map.js#L347), [wetness:347](engine/src/map.js#L347), [groundMist:356](engine/src/map.js#L356), [snowfall:356](engine/src/map.js#L356), [water:371](engine/src/map.js#L371)

## [engine/src/match.js](engine/src/match.js)

- Exports · checkBudget, matchBudgets, matchFiles, matchGate, openMatchPack, prepareMatch

## [engine/src/material-coats.js](engine/src/material-coats.js)

- Exports · coatControls, coatDefaults, coats, reliefWindow, textureRelief
- import · [L2](engine/src/material-coats.js#L2) engine/src/surface-types.js

## [engine/src/material-limits.js](engine/src/material-limits.js)

- Exports · bindingBudget, compactFields, materialLimits, roadMips, weatherLayers

## [engine/src/material-pool.js](engine/src/material-pool.js)

- Exports · masonryPool

## [engine/src/media.js](engine/src/media.js)

- Exports · FULL, mediaBytes, mediaMask, mediaVolume, packWords, unpackWords

## [engine/src/mesh-numbers.js](engine/src/mesh-numbers.js)

- Exports · fromHalf, plainAttribute, reader, readerOf, stretchOf, valuesOf

## [engine/src/meter.js](engine/src/meter.js)

- Exports · exposureMeter

## [engine/src/metrics.js](engine/src/metrics.js)

- Exports · metrics
- import · [L1](engine/src/metrics.js#L1) engine/src/pass-timing.js

## [engine/src/mip-pages.js](engine/src/mip-pages.js)

- Exports · mipPlan, uploadMipPages, validateMipTail, validateRGBA8Pages

## [engine/src/mist-flow.js](engine/src/mist-flow.js)

- Exports · airSources, gustInput, mistFlow

## [engine/src/model-loader.js](engine/src/model-loader.js)

- Exports · fileType, loadModel, modelLoader, readBVH
- import · [L3](engine/src/model-loader.js#L3) engine/src/streaming.js

## [engine/src/multiplayer/checkpoints.js](engine/src/multiplayer/checkpoints.js)

- Exports · checkpointQueue, checkpointReader, crowdState, snapshot

## [engine/src/multiplayer/client.js](engine/src/multiplayer/client.js)

- Exports · joinWorld, worldClock
- import · [L1](engine/src/multiplayer/client.js#L1) engine/src/multiplayer/net/client.js, [L2](engine/src/multiplayer/client.js#L2) engine/src/multiplayer/net/world.js, [L3](engine/src/multiplayer/client.js#L3) engine/src/multiplayer/net/config.js, [L4](engine/src/multiplayer/client.js#L4) engine/src/multiplayer/net/transport.js, [L5](engine/src/multiplayer/client.js#L5) engine/src/lighting/day-cycle.js, [L6](engine/src/multiplayer/client.js#L6) engine/src/multiplayer/clock.js, [L7](engine/src/multiplayer/client.js#L7) engine/src/multiplayer/checkpoints.js

## [engine/src/multiplayer/clock.js](engine/src/multiplayer/clock.js)

- Exports · roomClock

## [engine/src/multiplayer/contact.js](engine/src/multiplayer/contact.js)

- Exports · contactView
- Settings · [settle:98](engine/src/multiplayer/contact.js#L98), [finishAtRest:109](engine/src/multiplayer/contact.js#L109), [maxDistance:118](engine/src/multiplayer/contact.js#L118)

## [engine/src/multiplayer/host.js](engine/src/multiplayer/host.js)

- Exports · hostWorld
- import · [L3](engine/src/multiplayer/host.js#L3) engine/src/lighting/day-cycle.js, [L4](engine/src/multiplayer/host.js#L4) engine/src/clouds/weather-state.js, [L5](engine/src/multiplayer/host.js#L5) engine/src/water/shared.js, [L6](engine/src/multiplayer/host.js#L6) engine/src/physics/sim.js, [L7](engine/src/multiplayer/host.js#L7) engine/src/physics/share.js, [L8](engine/src/multiplayer/host.js#L8) engine/src/multiplayer/checkpoints.js

## [engine/src/multiplayer/index.js](engine/src/multiplayer/index.js)

- Exports · checkpointReader, contactView, createClient, createLink, createMovementWorld, createSimulation, createWebSocketTransport, crowdState, defaultNetworkRules, eyeHeight, joinWorld, networkRules, playerRadius, predict, protocolVersion, roomClock, sanitizeInput, worldClock
- export · [L3](engine/src/multiplayer/index.js#L3) engine/src/multiplayer/client.js, [L4](engine/src/multiplayer/index.js#L4) engine/src/multiplayer/clock.js, [L5](engine/src/multiplayer/index.js#L5) engine/src/multiplayer/contact.js, [L6](engine/src/multiplayer/index.js#L6) engine/src/multiplayer/checkpoints.js, [L7](engine/src/multiplayer/index.js#L7) engine/src/multiplayer/net/transport.js, [L8](engine/src/multiplayer/index.js#L8) engine/src/multiplayer/net/world.js, [L9](engine/src/multiplayer/index.js#L9) engine/src/multiplayer/net/simulation.js, [L10](engine/src/multiplayer/index.js#L10) engine/src/multiplayer/net/client.js, [L11](engine/src/multiplayer/index.js#L11) engine/src/multiplayer/net/config.js

## [engine/src/multiplayer/net/client.js](engine/src/multiplayer/net/client.js)

- Exports · createClient
- import · [L1](engine/src/multiplayer/net/client.js#L1) engine/src/multiplayer/net/config.js, [L2](engine/src/multiplayer/net/client.js#L2) engine/src/multiplayer/net/simulation.js, [L3](engine/src/multiplayer/net/client.js#L3) engine/src/multiplayer/net/codec.js, [L4](engine/src/multiplayer/net/client.js#L4) engine/src/multiplayer/net/world.js

## [engine/src/multiplayer/net/codec.js](engine/src/multiplayer/net/codec.js)

- Exports · Reader, Writer, codec, decodeDelta, decodeInput, encodeDelta, encodeInput, readPlayers, writePlayers

## [engine/src/multiplayer/net/config.js](engine/src/multiplayer/net/config.js)

- Exports · defaultNetworkRules, networkRules, protocolVersion, validateRules

## [engine/src/multiplayer/net/simulation.js](engine/src/multiplayer/net/simulation.js)

- Exports · createSimulation, inputQueue, predict, sanitizeInput
- import · [L1](engine/src/multiplayer/net/simulation.js#L1) engine/src/multiplayer/net/config.js, [L2](engine/src/multiplayer/net/simulation.js#L2) engine/src/multiplayer/net/world.js

## [engine/src/multiplayer/net/transport.js](engine/src/multiplayer/net/transport.js)

- Exports · createLink, createWebSocketTransport

## [engine/src/multiplayer/net/world.js](engine/src/multiplayer/net/world.js)

- Exports · createMovementWorld, eyeHeight, playerRadius

## [engine/src/openings.js](engine/src/openings.js)

- Exports · openings, windowBindings, windowGlass

## [engine/src/optics.js](engine/src/optics.js)

- Exports · optics
- import · [L2](engine/src/optics.js#L2) engine/src/authoring.js, [L3](engine/src/optics.js#L3) engine/src/aperture.js, [L4](engine/src/optics.js#L4) engine/src/film.js, [L5](engine/src/optics.js#L5) engine/src/meter.js

## [engine/src/outlines.js](engine/src/outlines.js)

- Exports · silhouettes

## [engine/src/pacing.js](engine/src/pacing.js)

- Exports · boundFrameQueue, framePacing, pacingStats

## [engine/src/page-queue.js](engine/src/page-queue.js)

- Exports · pageQueue
- import · [L1](engine/src/page-queue.js#L1) engine/src/chunk.js
- resource · [L11](engine/src/page-queue.js#L11) engine/src/chunk-worker.js

## [engine/src/particle-field.js](engine/src/particle-field.js)

- Exports · curlTexture, packet, particlePlan

## [engine/src/particles.js](engine/src/particles.js)

- Exports · PARTICLE_KINDS, emitted, particleLamps, particleSystem

## [engine/src/pass-timing.js](engine/src/pass-timing.js)

- Exports · intervalMs, passTiming, sumPairs

## [engine/src/physics/air.js](engine/src/physics/air.js)

- Exports · breeze, gone, sameWind
- import · [L15](engine/src/physics/air.js#L15) engine/src/physics/turns.js

## [engine/src/physics/anew.js](engine/src/physics/anew.js)

- Exports · askAgain, jointAgain, ordersAgain, pathAgain, thingAgain

## [engine/src/physics/assembly.js](engine/src/physics/assembly.js)

- Exports · assemble, placed
- import · [L12](engine/src/physics/assembly.js#L12) engine/src/physics/turns.js

## [engine/src/physics/carve.js](engine/src/physics/carve.js)

- Exports · carveModule, carveReady, solid
- import · [L9](engine/src/physics/carve.js#L9) engine/src/physics/coarse.js, [L10](engine/src/physics/carve.js#L10) engine/src/physics/turns.js
- resource · [L12](engine/src/physics/carve.js#L12) engine/src/physics/carve.wasm

## [engine/src/physics/chain.js](engine/src/physics/chain.js)

- Exports · chain, sag, turnFrom
- import · [L23](engine/src/physics/chain.js#L23) engine/src/physics/matter.js, [L24](engine/src/physics/chain.js#L24) engine/src/physics/turns.js

## [engine/src/physics/coarse.js](engine/src/physics/coarse.js)

- Exports · coarseReady, coarser, withoutLeaves, withoutTwigs
- import · [L4](engine/src/physics/coarse.js#L4) engine/src/scene/meshopt-core.js

## [engine/src/physics/colliders.js](engine/src/physics/colliders.js)

- Exports · describeLevel, describeObject, describeScenery, isObject, placeIn, wishOf
- import · [L20](engine/src/physics/colliders.js#L20) engine/src/physics/matter.js, [L21](engine/src/physics/colliders.js#L21) engine/src/physics/trunks.js, [L22](engine/src/physics/colliders.js#L22) engine/src/physics/turns.js, [L23](engine/src/physics/colliders.js#L23) engine/src/physics/twins.js

## [engine/src/physics/core.js](engine/src/physics/core.js)

- Exports · physicsCore, physicsModule, stopped
- import · [L5](engine/src/physics/core.js#L5) engine/src/physics/rescue.js
- resource · [L7](engine/src/physics/core.js#L7) engine/src/physics/physics.wasm

## [engine/src/physics/follow.js](engine/src/physics/follow.js)

- Exports · createFollow
- import · [L49](engine/src/physics/follow.js#L49) engine/src/physics/history.js, [L50](engine/src/physics/follow.js#L50) engine/src/physics/share.js, [L51](engine/src/physics/follow.js#L51) engine/src/physics/sim.js, [L52](engine/src/physics/follow.js#L52) engine/src/physics/turns.js, [L53](engine/src/physics/follow.js#L53) engine/src/physics/wire.js

## [engine/src/physics/following.js](engine/src/physics/following.js)

- Exports · following
- import · [L6](engine/src/physics/following.js#L6) engine/src/physics/follow.js

## [engine/src/physics/history.js](engine/src/physics/history.js)

- Exports · createHistory
- import · [L12](engine/src/physics/history.js#L12) engine/src/physics/sim.js

## [engine/src/physics/host.js](engine/src/physics/host.js)

- Exports · RECORDS, physicsHost
- import · [L29](engine/src/physics/host.js#L29) engine/src/physics/core.js, [L30](engine/src/physics/host.js#L30) engine/src/physics/following.js, [L31](engine/src/physics/host.js#L31) engine/src/physics/sim.js, [L32](engine/src/physics/host.js#L32) engine/src/physics/squares.js, [L33](engine/src/physics/host.js#L33) engine/src/physics/turns.js

## [engine/src/physics/items.js](engine/src/physics/items.js)

- Exports · countOf, itemOf
- import · [L12](engine/src/physics/items.js#L12) engine/src/physics/matter.js, [L13](engine/src/physics/items.js#L13) engine/src/physics/shapes.js, [L14](engine/src/physics/items.js#L14) engine/src/physics/turns.js

## [engine/src/physics/joints.js](engine/src/physics/joints.js)

- Exports · checkJoint, checkTuning, readJoint, writeJoint
- import · [L39](engine/src/physics/joints.js#L39) engine/src/physics/turns.js

## [engine/src/physics/landscape-worker.js](engine/src/physics/landscape-worker.js)

- import · [L3](engine/src/physics/landscape-worker.js#L3) engine/src/physics/squares.js, [L4](engine/src/physics/landscape-worker.js#L4) engine/src/physics/landscape.js

## [engine/src/physics/landscape.js](engine/src/physics/landscape.js)

- Exports · LANDSCAPE, STANDS, landscapeGround, landscapeSquares
- import · [L18](engine/src/physics/landscape.js#L18) engine/src/landscape/world-ground.js, [L19](engine/src/physics/landscape.js#L19) engine/src/landscape/forest.js, [L20](engine/src/physics/landscape.js#L20) engine/src/landscape/deposits.js, [L21](engine/src/physics/landscape.js#L21) engine/src/landscape/deadwood.js, [L22](engine/src/physics/landscape.js#L22) engine/src/landscape/stone-joints.js, [L23](engine/src/physics/landscape.js#L23) engine/src/landscape/fractured-stone.js, [L24](engine/src/physics/landscape.js#L24) engine/src/landscape/stone-form.js, [L25](engine/src/physics/landscape.js#L25) engine/src/landscape/wood-form.js, [L26](engine/src/physics/landscape.js#L26) engine/src/physics/squares.js, [L27](engine/src/physics/landscape.js#L27) engine/src/physics/trunks.js, [L28](engine/src/physics/landscape.js#L28) engine/src/physics/turns.js
- resource · [L144](engine/src/physics/landscape.js#L144) engine/src/physics/landscape-worker.js
- Settings · [size:144](engine/src/physics/landscape.js#L144)

## [engine/src/physics/ledger.js](engine/src/physics/ledger.js)

- Exports · createLedger

## [engine/src/physics/matter.js](engine/src/physics/matter.js)

- Exports · MATTER, feltCalled, matterCalled, matterTable, nameOf
- import · [L15](engine/src/physics/matter.js#L15) engine/src/physics/turns.js

## [engine/src/physics/outline.js](engine/src/physics/outline.js)

- Exports · COLOURS, Outline
- import · [L18](engine/src/physics/outline.js#L18) engine/src/physics/sim.js

## [engine/src/physics/pages.js](engine/src/physics/pages.js)

- Exports · PAGES, checkPages, createPages, squaresAround
- import · [L51](engine/src/physics/pages.js#L51) engine/src/physics/core.js, [L52](engine/src/physics/pages.js#L52) engine/src/physics/sim.js, [L53](engine/src/physics/pages.js#L53) engine/src/physics/turns.js

## [engine/src/physics/paths.js](engine/src/physics/paths.js)

- Exports · along, pathOf
- import · [L17](engine/src/physics/paths.js#L17) engine/src/physics/turns.js

## [engine/src/physics/physics-worker.js](engine/src/physics/physics-worker.js)

- import · [L2](engine/src/physics/physics-worker.js#L2) engine/src/physics/host.js

## [engine/src/physics/physics.js](engine/src/physics/physics.js)

- Exports · createPhysics
- import · [L46](engine/src/physics/physics.js#L46) engine/src/physics/anew.js, [L47](engine/src/physics/physics.js#L47) engine/src/physics/host.js, [L48](engine/src/physics/physics.js#L48) engine/src/physics/sim.js, [L49](engine/src/physics/physics.js#L49) engine/src/physics/air.js, [L50](engine/src/physics/physics.js#L50) engine/src/physics/assembly.js, [L51](engine/src/physics/physics.js#L51) engine/src/physics/colliders.js, [L52](engine/src/physics/physics.js#L52) engine/src/physics/items.js, [L53](engine/src/physics/physics.js#L53) engine/src/physics/joints.js, [L54](engine/src/physics/physics.js#L54) engine/src/physics/pages.js, [L55](engine/src/physics/physics.js#L55) engine/src/physics/paths.js, [L56](engine/src/physics/physics.js#L56) engine/src/physics/player.js, [L57](engine/src/physics/physics.js#L57) engine/src/physics/shown.js, [L58](engine/src/physics/physics.js#L58) engine/src/physics/turns.js, [L59](engine/src/physics/physics.js#L59) engine/src/scene/motion.js
- lazy · [L1144](engine/src/physics/physics.js#L1144) engine/src/physics/outline.js
- resource · [L86](engine/src/physics/physics.js#L86) engine/src/physics/physics-worker.js

## [engine/src/physics/player.js](engine/src/physics/player.js)

- Exports · createPlayer
- import · [L9](engine/src/physics/player.js#L9) engine/src/physics/wire.js

## [engine/src/physics/puppet.js](engine/src/physics/puppet.js)

- Exports · PEOPLE, puppet
- import · [L26](engine/src/physics/puppet.js#L26) engine/src/physics/chain.js, [L27](engine/src/physics/puppet.js#L27) engine/src/physics/turns.js

## [engine/src/physics/ready.js](engine/src/physics/ready.js)

- Exports · createMaker
- import · [L21](engine/src/physics/ready.js#L21) engine/src/physics/core.js, [L22](engine/src/physics/ready.js#L22) engine/src/physics/coarse.js, [L23](engine/src/physics/ready.js#L23) engine/src/physics/shapes.js

## [engine/src/physics/rescue.js](engine/src/physics/rescue.js)

- Exports · createRescue, putter

## [engine/src/physics/saving.js](engine/src/physics/saving.js)

- Exports · saving

## [engine/src/physics/shapes.js](engine/src/physics/shapes.js)

- Exports · MADE, ROW, corners, reach, shapeKit, threeOf
- import · [L36](engine/src/physics/shapes.js#L36) engine/src/physics/coarse.js, [L37](engine/src/physics/shapes.js#L37) engine/src/physics/matter.js, [L38](engine/src/physics/shapes.js#L38) engine/src/physics/turns.js

## [engine/src/physics/share.js](engine/src/physics/share.js)

- Exports · EVENT, RING, beginning, createShare
- import · [L35](engine/src/physics/share.js#L35) engine/src/physics/sim.js, [L36](engine/src/physics/share.js#L36) engine/src/physics/turns.js, [L37](engine/src/physics/share.js#L37) engine/src/physics/wire.js

## [engine/src/physics/shown.js](engine/src/physics/shown.js)

- Exports · createShown, instanceSize
- import · [L7](engine/src/physics/shown.js#L7) engine/src/physics/turns.js

## [engine/src/physics/sim.js](engine/src/physics/sim.js)

- Exports · LINES, LONGEST, ROW, SIM_DEFAULTS, WAITS, WALKER, checkThing, checkValues, createSim
- import · [L25](engine/src/physics/sim.js#L25) engine/src/physics/assembly.js, [L26](engine/src/physics/sim.js#L26) engine/src/physics/core.js, [L27](engine/src/physics/sim.js#L27) engine/src/physics/air.js, [L28](engine/src/physics/sim.js#L28) engine/src/physics/items.js, [L29](engine/src/physics/sim.js#L29) engine/src/physics/joints.js, [L30](engine/src/physics/sim.js#L30) engine/src/physics/ledger.js, [L31](engine/src/physics/sim.js#L31) engine/src/physics/matter.js, [L32](engine/src/physics/sim.js#L32) engine/src/physics/pages.js, [L33](engine/src/physics/sim.js#L33) engine/src/physics/paths.js, [L34](engine/src/physics/sim.js#L34) engine/src/physics/saving.js, [L35](engine/src/physics/sim.js#L35) engine/src/physics/carve.js, [L36](engine/src/physics/sim.js#L36) engine/src/physics/coarse.js, [L37](engine/src/physics/sim.js#L37) engine/src/physics/shapes.js, [L38](engine/src/physics/sim.js#L38) engine/src/physics/turns.js
- Settings · [gravity:133](engine/src/physics/sim.js#L133), [hit:133](engine/src/physics/sim.js#L133), [bounce:133](engine/src/physics/sim.js#L133), [fastest:133](engine/src/physics/sim.js#L133), [room:133](engine/src/physics/sim.js#L133), [floor:134](engine/src/physics/sim.js#L134), [air:135](engine/src/physics/sim.js#L135), [matter:138](engine/src/physics/sim.js#L138), [pairs:142](engine/src/physics/sim.js#L142), [kinds:144](engine/src/physics/sim.js#L144), [passes:148](engine/src/physics/sim.js#L148)

## [engine/src/physics/squares.js](engine/src/physics/squares.js)

- Exports · SQUARES, answerSquares, groundSquares, squaresFrom, squaresThrough
- import · [L38](engine/src/physics/squares.js#L38) engine/src/physics/ready.js, [L39](engine/src/physics/squares.js#L39) engine/src/physics/turns.js

## [engine/src/physics/trunks.js](engine/src/physics/trunks.js)

- Exports · stemsOf, trunk

## [engine/src/physics/turns.js](engine/src/physics/turns.js)

- Exports · LARGEST, MOST, about, component, cos, degreesOf, number, numbers, plain, sin, sinCosDegrees, spot, turnTurn, turnVector, turned, unit, vector, whole

## [engine/src/physics/twins.js](engine/src/physics/twins.js)

- Exports · createTwins

## [engine/src/physics/wire.js](engine/src/physics/wire.js)

- Exports · PLACE, SPEED, SPIN, asKept, does, headOf, jointOf, lessFrom, lessKnown, packed, read, reader, runs, stateFrom, stateOf, thingOf, unrun, withFrom, withKnown, write, writer
- import · [L9](engine/src/physics/wire.js#L9) engine/src/physics/sim.js, [L10](engine/src/physics/wire.js#L10) engine/src/physics/turns.js

## [engine/src/pipeline-ready.js](engine/src/pipeline-ready.js)

- Exports · pipelineReadiness, renderDescriptor

## [engine/src/placed-plants.js](engine/src/placed-plants.js)

- Exports · placedPage, placementBounds, placementMatrices

## [engine/src/plant-breaks.js](engine/src/plant-breaks.js)

- Exports · brokenLimbs
- import · [L1](engine/src/plant-breaks.js#L1) engine/src/indexed-surface.js, [L3](engine/src/plant-breaks.js#L3) engine/src/plant-fracture.js, [L4](engine/src/plant-breaks.js#L4) engine/src/landscape/noise.js

## [engine/src/plant-crown.js](engine/src/plant-crown.js)

- Exports · crownForms, islands, stemFoot
- import · [L1](engine/src/plant-crown.js#L1) engine/src/crown-profile.js

## [engine/src/plant-fracture.js](engine/src/plant-fracture.js)

- Exports · fracture

## [engine/src/plant-model.js](engine/src/plant-model.js)

- Exports · plantParts, stemMapping

## [engine/src/plant-pieces.js](engine/src/plant-pieces.js)

- Exports · scalePieces

## [engine/src/plant-relief-worker.js](engine/src/plant-relief-worker.js)

- import · [L2](engine/src/plant-relief-worker.js#L2) engine/src/plant-relief.js, [L3](engine/src/plant-relief-worker.js#L3) engine/src/scene/linear-image.js

## [engine/src/plant-relief.js](engine/src/plant-relief.js)

- Exports · patchRelief, stemRelief
- import · [L1](engine/src/plant-relief.js#L1) engine/src/indexed-surface.js, [L2](engine/src/plant-relief.js#L2) engine/src/stem-knots.js

## [engine/src/plant-stand.js](engine/src/plant-stand.js)

- Exports · plantLayout, plantLevel, plantPopulation, plantStand
- import · [L1](engine/src/plant-stand.js#L1) engine/src/render/placement-motion.js, [L2](engine/src/plant-stand.js#L2) engine/src/render/detail.js, [L3](engine/src/plant-stand.js#L3) engine/src/render/sun-coverage.js, [L4](engine/src/plant-stand.js#L4) engine/src/plant-views.js, [L5](engine/src/plant-stand.js#L5) engine/src/virtual/plants.js, [L6](engine/src/plant-stand.js#L6) engine/src/virtual/index.js, [L7](engine/src/plant-stand.js#L7) engine/src/placed-plants.js, [L9](engine/src/plant-stand.js#L9) engine/src/scene/source.js

## [engine/src/plant-stems.js](engine/src/plant-stems.js)

- Exports · closeStems, prepareStems
- import · [L1](engine/src/plant-stems.js#L1) engine/src/worker-task.js
- resource · [L38](engine/src/plant-stems.js#L38) engine/src/plant-relief-worker.js

## [engine/src/plant-views.js](engine/src/plant-views.js)

- Exports · drawMaterial, intersectsPlant, outsidePlantRadius, plantViews, staticPosition, viewBatches
- import · [L3](engine/src/plant-views.js#L3) engine/src/render/update-range.js, [L4](engine/src/plant-views.js#L4) engine/src/render/three-adapter.js, [L5](engine/src/plant-views.js#L5) engine/src/render/static-placement.js, [L6](engine/src/plant-views.js#L6) engine/src/render/plant-cutout.js, [L7](engine/src/plant-views.js#L7) engine/src/render/merged-draw.js, [L8](engine/src/plant-views.js#L8) engine/src/render/history.js, [L9](engine/src/plant-views.js#L9) engine/src/render/sun-coverage.js, [L10](engine/src/plant-views.js#L10) engine/src/render/receiver-volume.js, [L11](engine/src/plant-views.js#L11) engine/src/render/shadow-scroll.js, [L12](engine/src/plant-views.js#L12) engine/src/scene/source.js
- Settings · [matchShadow:531](engine/src/plant-views.js#L531)

## [engine/src/pressed.js](engine/src/pressed.js)

- Exports · buffersOf, deflated, flat, opened, pressed

## [engine/src/probe.js](engine/src/probe.js)

- Exports · compactScene, probeLight
- import · [L1](engine/src/probe.js#L1) engine/src/scene/motion.js, [L5](engine/src/probe.js#L5) engine/src/relief.js

## [engine/src/procedural.js](engine/src/procedural.js)

- Exports · randomStream

## [engine/src/projector.js](engine/src/projector.js)

- Exports · projector

## [engine/src/prop-lights.js](engine/src/prop-lights.js)

- Exports · lightProps
- import · [L1](engine/src/prop-lights.js#L1) engine/src/scene/motion.js

## [engine/src/queries.js](engine/src/queries.js)

- Exports · fuel, sceneQueries, surfaceIndex, texel, wetSurface
- import · [L1](engine/src/queries.js#L1) engine/src/scene/motion.js, [L2](engine/src/queries.js#L2) engine/src/roads.js, [L3](engine/src/queries.js#L3) engine/src/mesh-numbers.js

## [engine/src/rain.js](engine/src/rain.js)

- Exports · rainCover, rainStreaks, rainfall, ripples
- import · [L1](engine/src/rain.js#L1) engine/src/scene/motion.js, [L2](engine/src/rain.js#L2) engine/src/river.js

## [engine/src/reflections.js](engine/src/reflections.js)

- Exports · composite, depthRange, reflectionSizes, reflections, reflectorOutput
- import · [L2](engine/src/reflections.js#L2) engine/src/river-field.js
- Settings · [worldReflections:194](engine/src/reflections.js#L194), [preset:194](engine/src/reflections.js#L194), [screenReflections:198](engine/src/reflections.js#L198), [reflectionProbes:203](engine/src/reflections.js#L203), [compactProbes:215](engine/src/reflections.js#L215), [twilight:216](engine/src/reflections.js#L216), [lanterns:216](engine/src/reflections.js#L216), [sun:216](engine/src/reflections.js#L216), [sky:216](engine/src/reflections.js#L216), [clouds:217](engine/src/reflections.js#L217), [volumetricClouds:217](engine/src/reflections.js#L217), [storm:217](engine/src/reflections.js#L217), [fog:217](engine/src/reflections.js#L217), [cloudBanks:218](engine/src/reflections.js#L218), [atmosphericSky:218](engine/src/reflections.js#L218), [snowfall:218](engine/src/reflections.js#L218)

## [engine/src/relief.js](engine/src/relief.js)

- Exports · layered, stoneSurface, surfaceNormal, traceHeight

## [engine/src/render/bare-shadows.js](engine/src/render/bare-shadows.js)

- Exports · bareShadows, castsWhole, depthTarget

## [engine/src/render/blind-pixels.js](engine/src/render/blind-pixels.js)

- Exports · blindPixels

## [engine/src/render/block-encoder.js](engine/src/render/block-encoder.js)

- Exports · blockEncoder, blockShaders, prepareBlocks

## [engine/src/render/canopy-shadow.js](engine/src/render/canopy-shadow.js)

- Exports · canopySettings, canopyShadow
- import · [L3](engine/src/render/canopy-shadow.js#L3) engine/src/render/per-render.js, [L4](engine/src/render/canopy-shadow.js#L4) engine/src/render/sun-grid.js, [L5](engine/src/render/canopy-shadow.js#L5) engine/src/render/three-adapter.js, [L6](engine/src/render/canopy-shadow.js#L6) engine/src/render/bare-shadows.js, [L7](engine/src/render/canopy-shadow.js#L7) engine/src/lighting/sun-light.js

## [engine/src/render/card-features.js](engine/src/render/card-features.js)

- Exports · NEAREST, cardFeatures, spareFeatures

## [engine/src/render/changes.js](engine/src/render/changes.js)

- Exports · together

## [engine/src/render/compile-samples.js](engine/src/render/compile-samples.js)

- Exports · attachSamples, compileSamples, withCompileSamples

## [engine/src/render/contact-depth.js](engine/src/render/contact-depth.js)

- Exports · contactDepth, thinCode, thinSize
- import · [L2](engine/src/render/contact-depth.js#L2) engine/src/render/contact-integral.js, [L3](engine/src/render/contact-depth.js#L3) engine/src/render/pipeline-ahead.js

## [engine/src/render/contact-integral.js](engine/src/render/contact-integral.js)

- Exports · THINNED, contactCode, contactIntegral, plainContact

## [engine/src/render/contact.js](engine/src/render/contact.js)

- Exports · SceneContact, closeContact, compareContact, contactMode, contactRadius, inlineContact, sizeContact
- import · [L3](engine/src/render/contact.js#L3) engine/src/render/contact-depth.js, [L4](engine/src/render/contact.js#L4) engine/src/render/contact-integral.js

## [engine/src/render/coverage-mask.js](engine/src/render/coverage-mask.js)

- Exports · coverageMask

## [engine/src/render/cutout.js](engine/src/render/cutout.js)

- Exports · packAlpha, packMap

## [engine/src/render/depth-ahead.js](engine/src/render/depth-ahead.js)

- Exports · ASKS, HIDES, depthsSoFar, tellDepth
- import · [L1](engine/src/render/depth-ahead.js#L1) engine/src/render/three-adapter.js

## [engine/src/render/depth-pyramid.js](engine/src/render/depth-pyramid.js)

- Exports · PYRAMID_LEVELS, PYRAMID_WORDS, askCode, depthPyramid, hiddenCode, plainPerspective, pyramidCode, pyramidLayout, pyramidPipeline, pyramidSettings
- Settings · [size:178](engine/src/render/depth-pyramid.js#L178), [destroy:199](engine/src/render/depth-pyramid.js#L199)

## [engine/src/render/detail.js](engine/src/render/detail.js)

- Exports · configureDetail, detailRadius, detailReport, detailSettings

## [engine/src/render/device-profile.js](engine/src/render/device-profile.js)

- Exports · deviceProfile, minStagingBudget

## [engine/src/render/dielectric.js](engine/src/render/dielectric.js)

- Exports · DielectricLighting, dielectric

## [engine/src/render/display.js](engine/src/render/display.js)

- Exports · displayCurve, displaySettings, mapLuminance, meteredOutput
- import · [L3](engine/src/render/display.js#L3) engine/src/render/shade-balance.js, [L4](engine/src/render/display.js#L4) engine/src/render/local-exposure.js
- Settings · [curve:87](engine/src/render/display.js#L87), [shadeBalance:92](engine/src/render/display.js#L92)

## [engine/src/render/dither.js](engine/src/render/dither.js)

- Exports · dithered

## [engine/src/render/draw-ranges.js](engine/src/render/draw-ranges.js)

- Exports · drawPagesApart, drawRanges, drawsTogether
- import · [L2](engine/src/render/draw-ranges.js#L2) engine/src/render/three-adapter.js

## [engine/src/render/drawn-once.js](engine/src/render/drawn-once.js)

- Exports · keepDrawnOnce

## [engine/src/render/effect-media.js](engine/src/render/effect-media.js)

- Exports · effectMedia
- import · [L3](engine/src/render/effect-media.js#L3) engine/src/render/three-adapter.js

## [engine/src/render/exposure.js](engine/src/render/exposure.js)

- Exports · cameraExposure, exposureSettings, iris, meterReading, newScene
- Settings · [skyWeight:145](engine/src/render/exposure.js#L145), [interval:158](engine/src/render/exposure.js#L158)

## [engine/src/render/fabric.js](engine/src/render/fabric.js)

- Exports · fabricMaterial, staticFabric

## [engine/src/render/finish.js](engine/src/render/finish.js)

- Exports · worldFinish
- import · [L1](engine/src/render/finish.js#L1) engine/src/water/scene-copy.js, [L2](engine/src/render/finish.js#L2) engine/src/render/spatial-finish.js, [L3](engine/src/render/finish.js#L3) engine/src/render/temporal-finish.js, [L4](engine/src/render/finish.js#L4) engine/src/render/display.js, [L5](engine/src/render/finish.js#L5) engine/src/render/dither.js, [L8](engine/src/render/finish.js#L8) engine/src/render/contact.js, [L9](engine/src/render/finish.js#L9) engine/src/render/lighting.js, [L10](engine/src/render/finish.js#L10) engine/src/render/post.js, [L11](engine/src/render/finish.js#L11) engine/src/render/three-adapter.js

## [engine/src/render/frame-sequence.js](engine/src/render/frame-sequence.js)

- Exports · frameSequence, frameTime
- import · [L1](engine/src/render/frame-sequence.js#L1) engine/src/render/detail.js

## [engine/src/render/geometry-pool.js](engine/src/render/geometry-pool.js)

- Exports · geometryPool, rowLike, rowSpans

## [engine/src/render/glow.js](engine/src/render/glow.js)

- Exports · glowBlur, glowShares, glowSum, glowTaps, steppedGlow
- import · [L3](engine/src/render/glow.js#L3) engine/src/render/pipeline-ahead.js

## [engine/src/render/grid-clusters.js](engine/src/render/grid-clusters.js)

- Exports · compactGridWGSL, gridClusters, gridColumns, gridReference, slack

## [engine/src/render/grid-draw.js](engine/src/render/grid-draw.js)

- Exports · clusteredGrid
- import · [L2](engine/src/render/grid-draw.js#L2) engine/src/render/grid-clusters.js

## [engine/src/render/history.js](engine/src/render/history.js)

- Exports · coveragePhase, earlierView, frameHistory, hasStandardMotion, jitter, lensCut, lensProjection, lensShifted, lensTurn, motionOf, motionOutputs, motionTexture, pixelLens, resolutionBudget, resolveNode, skyReprojection, surfaceMotion, unseenMotion, visibilityProjection
- import · [L2](engine/src/render/history.js#L2) engine/src/render/three-adapter.js, [L3](engine/src/render/history.js#L3) engine/src/render/per-render.js
- Settings · [temporalAA:565](engine/src/render/history.js#L565), [temporalUpscale:565](engine/src/render/history.js#L565), [reactive:572](engine/src/render/history.js#L572), [motionVectors:592](engine/src/render/history.js#L592), [smoothZoom:614](engine/src/render/history.js#L614), [skyCoverage:619](engine/src/render/history.js#L619), [edgeResolve:620](engine/src/render/history.js#L620)

## [engine/src/render/image-layers.js](engine/src/render/image-layers.js)

- Exports · imageLayers, loadImageLayers, loadImageMap
- import · [L2](engine/src/render/image-layers.js#L2) engine/src/render/three-adapter.js, [L3](engine/src/render/image-layers.js#L3) engine/src/render/block-encoder.js

## [engine/src/render/impact-layer.js](engine/src/render/impact-layer.js)

- Exports · impactLayer
- import · [L3](engine/src/render/impact-layer.js#L3) engine/src/effects.js, [L4](engine/src/render/impact-layer.js#L4) engine/src/game-fx.js, [L5](engine/src/render/impact-layer.js#L5) engine/src/incantation.js, [L6](engine/src/render/impact-layer.js#L6) engine/src/render/history.js, [L7](engine/src/render/impact-layer.js#L7) engine/src/render/three-adapter.js
- Settings · [decals:18](engine/src/render/impact-layer.js#L18), [denseParticles:36](engine/src/render/impact-layer.js#L36), [reactiveEffects:36](engine/src/render/impact-layer.js#L36)

## [engine/src/render/in-block.js](engine/src/render/in-block.js)

- Exports · anyOfBlock, blockCode, inBlock

## [engine/src/render/index.js](engine/src/render/index.js)

- Exports · HIGH, StaticShadowPage, actorMesh, clusteredGrid, compareContact, configureDetail, contactMode, coverEmptyBatch, createViewLists, createWorld, detailRadius, detailReport, deviceProfile, fabricMaterial, frameExtent, frameSequence, frameTime, glowFilter, guidedVolume, imageLayers, impactLayer, inlineContact, instanceAttribute, instancePosition, instances, leafMaterial, loadImageLayers, loadImageMap, localPoint, occlusionAdmission, openVirtual, pipelineLibrary, pointBatch, postProfile, preparePipelines, presentation, reflectionField, residencyMeter, resolveColour, screenBudget, separateShadowMaterials, shadowAdmission, shapeClusters, skyProbe, staticOcclusion, steadyShadowKeys, sunGrid, sunShadow, textureUploads, viewLayer, virtualGeometry, virtualLacks, virtualOf, virtualSceneGeometry, warmLibrary, worldExtent, worldFinish, worldLoop, worldPost, worldQuality, worldRenderer
- export · [L1](engine/src/render/index.js#L1) engine/src/render/impact-layer.js, [L2](engine/src/render/index.js#L2) engine/src/view-pass.js, [L3](engine/src/render/index.js#L3) engine/src/scene/motion.js, [L4](engine/src/render/index.js#L4) engine/src/render/image-layers.js, [L5](engine/src/render/index.js#L5) engine/src/render/fabric.js, [L6](engine/src/render/index.js#L6) engine/src/render/leaf.js, [L7](engine/src/render/index.js#L7) engine/src/render/instances.js, [L8](engine/src/render/index.js#L8) engine/src/render/view-lists.js, [L9](engine/src/render/index.js#L9) engine/src/render/prepare.js, [L10](engine/src/render/index.js#L10) engine/src/render/reflection-field.js, [L11](engine/src/render/index.js#L11) engine/src/render/lighting.js, [L12](engine/src/render/index.js#L12) engine/src/render/residency.js, [L13](engine/src/render/index.js#L13) engine/src/render/device-profile.js, [L14](engine/src/render/index.js#L14) engine/src/render/texture-uploads.js, [L15](engine/src/render/index.js#L15) engine/src/render/pipeline-library.js, [L16](engine/src/render/index.js#L16) engine/src/render/shadow-materials.js, [L17](engine/src/render/index.js#L17) engine/src/render/grid-draw.js, [L18](engine/src/render/index.js#L18) engine/src/render/shape-draw.js, [L19](engine/src/render/index.js#L19) engine/src/render/sun-coverage.js, [L20](engine/src/render/index.js#L20) engine/src/render/sky-probe.js, [L21](engine/src/render/index.js#L21) engine/src/render/sun-grid.js, [L22](engine/src/render/index.js#L22) engine/src/render/shadow-cache.js, [L23](engine/src/render/index.js#L23) engine/src/render/shadow-keys.js, [L24](engine/src/render/index.js#L24) engine/src/render/static-occlusion.js, [L25](engine/src/render/index.js#L25) engine/src/render/post.js, [L26](engine/src/render/index.js#L26) engine/src/render/contact.js, [L27](engine/src/render/index.js#L27) engine/src/render/screen-budget.js, [L28](engine/src/render/index.js#L28) engine/src/render/point-batch.js, [L29](engine/src/render/index.js#L29) engine/src/render/finish.js, [L30](engine/src/render/index.js#L30) engine/src/render/world-loop.js, [L31](engine/src/render/index.js#L31) engine/src/render/world.js, [L32](engine/src/render/index.js#L32) engine/src/render/world-settings.js, [L33](engine/src/render/index.js#L33) engine/src/render/world-renderer.js, [L34](engine/src/render/index.js#L34) engine/src/render/detail.js, [L35](engine/src/render/index.js#L35) engine/src/virtual/index.js, [L36](engine/src/render/index.js#L36) engine/src/render/frame-sequence.js

## [engine/src/render/instances.js](engine/src/render/instances.js)

- Exports · drawList, instanceAttribute, instancePosition, instanceTable, instances, lanes, rowFloats, rowLayout, shareStaticRows, stride
- import · [L2](engine/src/render/instances.js#L2) engine/src/render/static-placement.js

## [engine/src/render/layer-sample.js](engine/src/render/layer-sample.js)

- Exports · copyReads, latticePattern, layerMasks, layerPair, layerSample, noticed, preparedLayerPair, projectedNormal, projectedSlope, tilePattern, tiling
- import · [L2](engine/src/render/layer-sample.js#L2) engine/src/render/slope-map.js

## [engine/src/render/leaf.js](engine/src/render/leaf.js)

- Exports · isLeaf, leafMaterial, staticLeaf

## [engine/src/render/lean-shaders.js](engine/src/render/lean-shaders.js)

- Exports · EXACT, leanShaders, staysExact
- import · [L1](engine/src/render/lean-shaders.js#L1) engine/src/render/lean-wgsl.js
- resource · [L33](engine/src/render/lean-shaders.js#L33) engine/src/render/lean-worker.js

## [engine/src/render/lean-wgsl.js](engine/src/render/lean-wgsl.js)

- Exports · leanWgsl, over, ramp
- import · [L1](engine/src/render/lean-wgsl.js#L1) engine/src/render/wgsl-tree.js

## [engine/src/render/lean-worker.js](engine/src/render/lean-worker.js)

- import · [L1](engine/src/render/lean-worker.js#L1) engine/src/render/lean-wgsl.js

## [engine/src/render/lighting.js](engine/src/render/lighting.js)

- Exports · guidedVolume, localPoint, prepareDirect

## [engine/src/render/lit-blocks.js](engine/src/render/lit-blocks.js)

- Exports · listShader, litBlocks
- import · [L3](engine/src/render/lit-blocks.js#L3) engine/src/render/shade-blocks.js, [L4](engine/src/render/lit-blocks.js#L4) engine/src/render/pipeline-ahead.js, [L5](engine/src/render/lit-blocks.js#L5) engine/src/render/three-adapter.js

## [engine/src/render/local-exposure.js](engine/src/render/local-exposure.js)

- Exports · localExposure

## [engine/src/render/material-record.js](engine/src/render/material-record.js)

- Exports · RECORD_BYTES, materialRecord, placesOf, wholeClone

## [engine/src/render/media-layer.js](engine/src/render/media-layer.js)

- Exports · mediaLayer, mediaPlan
- import · [L5](engine/src/render/media-layer.js#L5) engine/src/scene/gpu-media.js, [L6](engine/src/render/media-layer.js#L6) engine/src/scene/three-media.js, [L7](engine/src/render/media-layer.js#L7) engine/src/scene/media-wgsl.js

## [engine/src/render/merged-draw.js](engine/src/render/merged-draw.js)

- Exports · bundleStatic, bundlesBeforeGlass, cullStatic, depthFirst, mergeStatic, streamedDepth
- import · [L37](engine/src/render/merged-draw.js#L37) engine/src/scene/motion.js, [L40](engine/src/render/merged-draw.js#L40) engine/src/render/plant-cutout.js, [L41](engine/src/render/merged-draw.js#L41) engine/src/render/three-adapter.js, [L42](engine/src/render/merged-draw.js#L42) engine/src/mesh-numbers.js

## [engine/src/render/occlusion-kernel.js](engine/src/render/occlusion-kernel.js)

- Exports · blockerWGSL, reduceWGSL, rejectWGSL

## [engine/src/render/per-render.js](engine/src/render/per-render.js)

- Exports · perRender, perRenderArray, previousFrame
- import · [L16](engine/src/render/per-render.js#L16) engine/src/render/three-adapter.js

## [engine/src/render/pipeline-ahead.js](engine/src/render/pipeline-ahead.js)

- Exports · pipelineAhead, pipelineNow

## [engine/src/render/pipeline-library.js](engine/src/render/pipeline-library.js)

- Exports · pipelineLibrary, warmLibrary
- import · [L1](engine/src/render/pipeline-library.js#L1) engine/src/chunk.js

## [engine/src/render/pixel-ray.js](engine/src/render/pixel-ray.js)

- Exports · pixelLens, pixelRay, rayLens
- import · [L7](engine/src/render/pixel-ray.js#L7) engine/src/render/per-render.js

## [engine/src/render/placement-motion.js](engine/src/render/placement-motion.js)

- Exports · distanceTaper, motionOf, placementMotion
- import · [L3](engine/src/render/placement-motion.js#L3) engine/src/render/per-render.js, [L4](engine/src/render/placement-motion.js#L4) engine/src/render/static-placement.js

## [engine/src/render/plant-atlas.js](engine/src/render/plant-atlas.js)

- Exports · foliageCapture, plantAtlas, plantBounds
- import · [L3](engine/src/render/plant-atlas.js#L3) engine/src/render/plant-cutout.js, [L4](engine/src/render/plant-atlas.js#L4) engine/src/render/three-adapter.js

## [engine/src/render/plant-cutout.js](engine/src/render/plant-cutout.js)

- Exports · hidePlantCutout, plantCutout, plantMatrix, plantShadowCutout, plantTest
- import · [L4](engine/src/render/plant-cutout.js#L4) engine/src/render/static-placement.js

## [engine/src/render/point-batch.js](engine/src/render/point-batch.js)

- Exports · packPoints, pointBatch, sharedPoints
- import · [L1](engine/src/render/point-batch.js#L1) engine/src/render/point-grid.js, [L2](engine/src/render/point-batch.js#L2) engine/src/render/lighting.js

## [engine/src/render/point-grid.js](engine/src/render/point-grid.js)

- Exports · NX, NY, NZ, pointGrid

## [engine/src/render/point-pool.js](engine/src/render/point-pool.js)

- Exports · pointPool
- import · [L2](engine/src/render/point-pool.js#L2) engine/src/render/point-set.js

## [engine/src/render/point-set.js](engine/src/render/point-set.js)

- Exports · pointSet, shadowSources, sourceSpread
- import · [L3](engine/src/render/point-set.js#L3) engine/src/lamp-shadows.js, [L4](engine/src/render/point-set.js#L4) engine/src/render/point-batch.js

## [engine/src/render/post.js](engine/src/render/post.js)

- Exports · blurKernel, glowFilter, postProfile, presentation, resolveColour
- import · [L5](engine/src/render/post.js#L5) engine/src/render/glow.js

## [engine/src/render/prepare.js](engine/src/render/prepare.js)

- Exports · coverEmptyBatch, preparePipelines
- import · [L1](engine/src/render/prepare.js#L1) engine/src/pipeline-ready.js, [L2](engine/src/render/prepare.js#L2) engine/src/render/drawn-once.js

## [engine/src/render/probe-volume.js](engine/src/render/probe-volume.js)

- Exports · probeVolume
- import · [L3](engine/src/render/probe-volume.js#L3) engine/src/lighting/transport.js
- resource · [L7](engine/src/render/probe-volume.js#L7) engine/src/lighting/probe-worker.js

## [engine/src/render/quick-draws.js](engine/src/render/quick-draws.js)

- Exports · follows, quickDraws, quickDrawsOf

## [engine/src/render/receiver-plane.js](engine/src/render/receiver-plane.js)

- Exports · sunFilter
- import · [L4](engine/src/render/receiver-plane.js#L4) engine/src/render/stipple.js

## [engine/src/render/receiver-volume.js](engine/src/render/receiver-volume.js)

- Exports · hiddenColumns, localReceivers, movingReceivers, observeMoving, observeReceivers, observerOf, receiverPlanes, seeFurther, shadowReceivers, stillHold, stillThere
- import · [L2](engine/src/render/receiver-volume.js#L2) engine/src/render/history.js

## [engine/src/render/reflection-field.js](engine/src/render/reflection-field.js)

- Exports · probeState, reflectionField
- import · [L2](engine/src/render/reflection-field.js#L2) engine/src/render/history.js

## [engine/src/render/residency.js](engine/src/render/residency.js)

- Exports · bufferWriteBytes, residencyMeter, textureBytes

## [engine/src/render/screen-budget.js](engine/src/render/screen-budget.js)

- Exports · frameExtent, screenBudget, worldExtent
- Settings · [scale:21](engine/src/render/screen-budget.js#L21), [quality:23](engine/src/render/screen-budget.js#L23)

## [engine/src/render/shade-balance.js](engine/src/render/shade-balance.js)

- Exports · shadeBalance, shadeTransform

## [engine/src/render/shade-blocks.js](engine/src/render/shade-blocks.js)

- Exports · BLOCK_TRIANGLE, MOST_KINDS, blockFallback, planShader, shadeBlocks
- import · [L5](engine/src/render/shade-blocks.js#L5) engine/src/render/three-adapter.js, [L6](engine/src/render/shade-blocks.js#L6) engine/src/render/history.js, [L7](engine/src/render/shade-blocks.js#L7) engine/src/render/pipeline-ahead.js, [L8](engine/src/render/shade-blocks.js#L8) engine/src/render/pixel-ray.js

## [engine/src/render/shader-library.js](engine/src/render/shader-library.js)

- Exports · fetchShaders, lengthOf, packShaders, recordShaders, shaderLibrary
- import · [L23](engine/src/render/shader-library.js#L23) engine/src/text-sum.js

## [engine/src/render/shadow-cache.js](engine/src/render/shadow-cache.js)

- Exports · StaticShadowPage, shadowAdmission
- import · [L1](engine/src/render/shadow-cache.js#L1) engine/src/render/shadow-layer.js, [L2](engine/src/render/shadow-cache.js#L2) engine/src/scene/motion.js, [L3](engine/src/render/shadow-cache.js#L3) engine/src/render/shadow-regions.js, [L4](engine/src/render/shadow-cache.js#L4) engine/src/render/receiver-volume.js, [L5](engine/src/render/shadow-cache.js#L5) engine/src/render/shadow-scroll.js, [L6](engine/src/render/shadow-cache.js#L6) engine/src/render/shadow-casters.js, [L7](engine/src/render/shadow-cache.js#L7) engine/src/render/shadow-rest.js, [L8](engine/src/render/shadow-cache.js#L8) engine/src/render/sun-grid.js, [L9](engine/src/render/shadow-cache.js#L9) engine/src/render/three-adapter.js

## [engine/src/render/shadow-casters.js](engine/src/render/shadow-casters.js)

- Exports · shadowCasters, sortCasters
- import · [L14](engine/src/render/shadow-casters.js#L14) engine/src/scene/roll-call.js

## [engine/src/render/shadow-keys.js](engine/src/render/shadow-keys.js)

- Exports · steadyShadowKeys

## [engine/src/render/shadow-layer.js](engine/src/render/shadow-layer.js)

- Exports · registerShadowBlock, shadowLayer

## [engine/src/render/shadow-ledger.js](engine/src/render/shadow-ledger.js)

- Exports · RATES, ShadowLedger

## [engine/src/render/shadow-marks.js](engine/src/render/shadow-marks.js)

- Exports · MARKED_SIZE, MARKS, MARK_BYTES, TILES, clearMarks, markCode, marksAhead, shadowMarks
- import · [L1](engine/src/render/shadow-marks.js#L1) engine/src/render/pipeline-ahead.js

## [engine/src/render/shadow-materials.js](engine/src/render/shadow-materials.js)

- Exports · separateShadowMaterials

## [engine/src/render/shadow-readers.js](engine/src/render/shadow-readers.js)

- Exports · readersAhead, shadowReaders
- import · [L2](engine/src/render/shadow-readers.js#L2) engine/src/render/pipeline-ahead.js

## [engine/src/render/shadow-regions.js](engine/src/render/shadow-regions.js)

- Exports · checkShadowColour, checkShadowDepth, readShadowWindow, shadowRegions, shadowWindow

## [engine/src/render/shadow-rest.js](engine/src/render/shadow-rest.js)

- Exports · REST, ShadowRest, eyePace, moversOf
- import · [L2](engine/src/render/shadow-rest.js#L2) engine/src/render/shadow-casters.js, [L3](engine/src/render/shadow-rest.js#L3) engine/src/render/receiver-volume.js, [L4](engine/src/render/shadow-rest.js#L4) engine/src/render/shadow-scroll.js, [L5](engine/src/render/shadow-rest.js#L5) engine/src/render/three-adapter.js

## [engine/src/render/shadow-rolling.js](engine/src/render/shadow-rolling.js)

- Exports · RollingShadowPage, tileOrder
- import · [L2](engine/src/render/shadow-rolling.js#L2) engine/src/render/shadow-cache.js, [L3](engine/src/render/shadow-rolling.js#L3) engine/src/render/bare-shadows.js, [L4](engine/src/render/shadow-rolling.js#L4) engine/src/render/pipeline-ahead.js, [L5](engine/src/render/shadow-rolling.js#L5) engine/src/render/shadow-scroll.js, [L6](engine/src/render/shadow-rolling.js#L6) engine/src/render/sun-grid.js, [L7](engine/src/render/shadow-rolling.js#L7) engine/src/render/shadow-marks.js, [L8](engine/src/render/shadow-rolling.js#L8) engine/src/render/shadow-ledger.js, [L9](engine/src/render/shadow-rolling.js#L9) engine/src/render/shadow-rest.js, [L10](engine/src/render/shadow-rolling.js#L10) engine/src/render/shadow-readers.js

## [engine/src/render/shadow-scroll.js](engine/src/render/shadow-scroll.js)

- Exports · leadOf, refillShadow, retainedSphere, scrollerAhead, shadowAhead, shadowLead, shadowPass, shadowPieces, shadowRegion, shadowResting, shadowScroller, shadowShift, shadowStays, shadowTiles, shownCoarser
- import · [L1](engine/src/render/shadow-scroll.js#L1) engine/src/render/pipeline-ahead.js

## [engine/src/render/shadow-side.js](engine/src/render/shadow-side.js)

- Exports · castFrom

## [engine/src/render/shape-clusters.js](engine/src/render/shape-clusters.js)

- Exports · compactShapeWGSL, sectionIndices

## [engine/src/render/shape-draw.js](engine/src/render/shape-draw.js)

- Exports · shapeClusters, shapeSections
- import · [L2](engine/src/render/shape-draw.js#L2) engine/src/render/shape-clusters.js

## [engine/src/render/shared-wind.js](engine/src/render/shared-wind.js)

- Exports · bending, sharedWind, weatherIn

## [engine/src/render/sky-probe.js](engine/src/render/sky-probe.js)

- Exports · skyProbe
- import · [L2](engine/src/render/sky-probe.js#L2) engine/src/render/sky-transition.js

## [engine/src/render/sky-transition.js](engine/src/render/sky-transition.js)

- Exports · skyTransition, skyTransitionAhead
- import · [L1](engine/src/render/sky-transition.js#L1) engine/src/render/pipeline-ahead.js

## [engine/src/render/slope-map.js](engine/src/render/slope-map.js)

- Exports · bare, complete, slopeMap

## [engine/src/render/spatial-finish.js](engine/src/render/spatial-finish.js)

- Exports · pixelSamples, spatialFinish
- import · [L3](engine/src/render/spatial-finish.js#L3) engine/src/render/history.js, [L4](engine/src/render/spatial-finish.js#L4) engine/src/render/three-adapter.js

## [engine/src/render/static-occlusion.js](engine/src/render/static-occlusion.js)

- Exports · covered, fixedView, occlusionAdmission, staticOcclusion
- import · [L2](engine/src/render/static-occlusion.js#L2) engine/src/render/instances.js, [L3](engine/src/render/static-occlusion.js#L3) engine/src/render/shape-draw.js, [L4](engine/src/render/static-occlusion.js#L4) engine/src/render/occlusion-kernel.js

## [engine/src/render/static-placement.js](engine/src/render/static-placement.js)

- Exports · placementHistory, placementMatrix, placesItself, staticPlacement, usePlacementHistory

## [engine/src/render/steady-draws.js](engine/src/render/steady-draws.js)

- Exports · planOf, steady
- import · [L24](engine/src/render/steady-draws.js#L24) engine/src/render/three-adapter.js

## [engine/src/render/stipple.js](engine/src/render/stipple.js)

- Exports · stipple
- import · [L2](engine/src/render/stipple.js#L2) engine/src/render/per-render.js, [L3](engine/src/render/stipple.js#L3) engine/src/render/history.js

## [engine/src/render/submits.js](engine/src/render/submits.js)

- Exports · frameSubmits, gatherSubmits, submitsOf

## [engine/src/render/subsurface.js](engine/src/render/subsurface.js)

- Exports · subsurface
- import · [L6](engine/src/render/subsurface.js#L6) engine/src/render/dielectric.js, [L7](engine/src/render/subsurface.js#L7) engine/src/render/sun-coverage.js

## [engine/src/render/sun-coverage.js](engine/src/render/sun-coverage.js)

- Exports · fineSun, sunBias, sunCasters, sunCoverage, sunDepth, sunShadow
- import · [L3](engine/src/render/sun-coverage.js#L3) engine/src/render/shadow-cache.js, [L4](engine/src/render/sun-coverage.js#L4) engine/src/render/shadow-scroll.js, [L5](engine/src/render/sun-coverage.js#L5) engine/src/render/receiver-volume.js, [L6](engine/src/render/sun-coverage.js#L6) engine/src/render/receiver-plane.js, [L7](engine/src/render/sun-coverage.js#L7) engine/src/render/sun-grid.js, [L8](engine/src/render/sun-coverage.js#L8) engine/src/render/per-render.js
- Settings · [conditionalPCF:195](engine/src/render/sun-coverage.js#L195), [detail:197](engine/src/render/sun-coverage.js#L197), [movingReceiverRadius:200](engine/src/render/sun-coverage.js#L200)

## [engine/src/render/sun-direction.js](engine/src/render/sun-direction.js)

- Exports · SunDirectionNode, tellSunOnce
- import · [L7](engine/src/render/sun-direction.js#L7) engine/src/render/per-render.js

## [engine/src/render/sun-grid.js](engine/src/render/sun-grid.js)

- Exports · keptMaps, matricesAt, sunGrid, sunGridPitch, sunLag

## [engine/src/render/surface-gather.js](engine/src/render/surface-gather.js)

- Exports · surfaceGather

## [engine/src/render/surface-light.js](engine/src/render/surface-light.js)

- Exports · lightFallback, recordFallback, surfaceLight
- import · [L7](engine/src/render/surface-light.js#L7) engine/src/render/three-adapter.js, [L8](engine/src/render/surface-light.js#L8) engine/src/render/depth-ahead.js, [L9](engine/src/render/surface-light.js#L9) engine/src/render/history.js, [L10](engine/src/render/surface-light.js#L10) engine/src/render/pixel-ray.js, [L11](engine/src/render/surface-light.js#L11) engine/src/render/per-render.js, [L12](engine/src/render/surface-light.js#L12) engine/src/render/leaf.js, [L13](engine/src/render/surface-light.js#L13) engine/src/render/lit-blocks.js

## [engine/src/render/temporal-finish.js](engine/src/render/temporal-finish.js)

- Exports · temporalFinish
- import · [L3](engine/src/render/temporal-finish.js#L3) engine/src/render/history.js, [L4](engine/src/render/temporal-finish.js#L4) engine/src/render/three-adapter.js

## [engine/src/render/texture-uploads.js](engine/src/render/texture-uploads.js)

- Exports · textureUploads

## [engine/src/render/three-adapter.js](engine/src/render/three-adapter.js)

- Exports · animationContext, answerAs, answersOf, askedBy, atNextPause, batchState, beginNodeFrame, calmMirror, colourPass, combineUniformWrites, compileFor, compilePass, compiling, computeCapacity, computeCount, drawAnswers, drawMore, drawRecords, drawState, drawnAs, drawnInto, drawsAgain, expectDraw, fragmentLayout, frameId, freeVertices, guestsReady, inAnyPicture, inLine, inTurn, lineUp, movedBy, nodesBehind, onceListed, partsOf, pausePass, placeInOrder, previousNodeFrameId, recordPass, recordingPass, renderId, reserveTexture, separateAttachments, shareGroups, speakFor, takePart, thrownAway, visitOnly
- import · [L2](engine/src/render/three-adapter.js#L2) engine/src/scene/roll-call.js

## [engine/src/render/tree-cards.js](engine/src/render/tree-cards.js)

- Exports · crownLighting, crownSky, treeCardMaterial, treeShadowMaterial
- import · [L4](engine/src/render/tree-cards.js#L4) engine/src/render/per-render.js, [L5](engine/src/render/tree-cards.js#L5) engine/src/render/tree-transition.js, [L6](engine/src/render/tree-cards.js#L6) engine/src/render/stipple.js, [L7](engine/src/render/tree-cards.js#L7) engine/src/render/leaf.js, [L8](engine/src/render/tree-cards.js#L8) engine/src/render/surface-gather.js, [L9](engine/src/render/tree-cards.js#L9) engine/src/render/static-placement.js

## [engine/src/render/tree-transition.js](engine/src/render/tree-transition.js)

- Exports · treeMeshMask, treeTransition
- import · [L2](engine/src/render/tree-transition.js#L2) engine/src/render/plant-cutout.js, [L3](engine/src/render/tree-transition.js#L3) engine/src/render/per-render.js, [L4](engine/src/render/tree-transition.js#L4) engine/src/render/stipple.js, [L5](engine/src/render/tree-transition.js#L5) engine/src/render/history.js

## [engine/src/render/update-range.js](engine/src/render/update-range.js)

- Exports · markRange

## [engine/src/render/veil.js](engine/src/render/veil.js)

- Exports · setVeil, veiled, veiledSky

## [engine/src/render/view-lighting.js](engine/src/render/view-lighting.js)

- Exports · viewLighting
- import · [L3](engine/src/render/view-lighting.js#L3) engine/src/scene/three-light.js, [L4](engine/src/render/view-lighting.js#L4) engine/src/render/point-batch.js

## [engine/src/render/view-lists.js](engine/src/render/view-lists.js)

- Exports · createViewLists
- import · [L3](engine/src/render/view-lists.js#L3) engine/src/render/update-range.js, [L4](engine/src/render/view-lists.js#L4) engine/src/render/instances.js

## [engine/src/render/wgsl-tree.js](engine/src/render/wgsl-tree.js)

- Exports · eachValue, element, readShader, vector, width

## [engine/src/render/wind.js](engine/src/render/wind.js)

- Exports · FLUTTER, plantWind, stemCode, stemRule, windCode, windFlow, windNoise
- import · [L3](engine/src/render/wind.js#L3) engine/src/render/per-render.js, [L4](engine/src/render/wind.js#L4) engine/src/render/placement-motion.js, [L5](engine/src/render/wind.js#L5) engine/src/render/shadow-scroll.js, [L6](engine/src/render/wind.js#L6) engine/src/render/shared-wind.js

## [engine/src/render/world-loop.js](engine/src/render/world-loop.js)

- Exports · worldLoop
- import · [L1](engine/src/render/world-loop.js#L1) engine/src/render/three-adapter.js, [L2](engine/src/render/world-loop.js#L2) engine/src/pacing.js

## [engine/src/render/world-renderer.js](engine/src/render/world-renderer.js)

- Exports · worldLimits, worldRenderer
- import · [L2](engine/src/render/world-renderer.js#L2) engine/src/render/detail.js, [L3](engine/src/render/world-renderer.js#L3) engine/src/render/post.js, [L4](engine/src/render/world-renderer.js#L4) engine/src/render/three-adapter.js, [L5](engine/src/render/world-renderer.js#L5) engine/src/render/submits.js, [L6](engine/src/render/world-renderer.js#L6) engine/src/render/quick-draws.js, [L7](engine/src/render/world-renderer.js#L7) engine/src/render/bare-shadows.js, [L8](engine/src/render/world-renderer.js#L8) engine/src/render/blind-pixels.js, [L9](engine/src/render/world-renderer.js#L9) engine/src/render/card-features.js, [L10](engine/src/render/world-renderer.js#L10) engine/src/render/lean-shaders.js, [L11](engine/src/render/world-renderer.js#L11) engine/src/render/shader-library.js, [L12](engine/src/render/world-renderer.js#L12) engine/src/render/sun-direction.js, [L13](engine/src/render/world-renderer.js#L13) engine/src/scene/limbs.js, [L14](engine/src/render/world-renderer.js#L14) engine/src/scene/mixers.js
- Settings · [submitevery:52](engine/src/render/world-renderer.js#L52), [arithmetic:54](engine/src/render/world-renderer.js#L54), [quickdraws:55](engine/src/render/world-renderer.js#L55), [shadowcolour:56](engine/src/render/world-renderer.js#L56), [blindpixels:57](engine/src/render/world-renderer.js#L57), [bones:58](engine/src/render/world-renderer.js#L58), [power:62](engine/src/render/world-renderer.js#L62), [post:66](engine/src/render/world-renderer.js#L66), [detail:68](engine/src/render/world-renderer.js#L68), [shadows:97](engine/src/render/world-renderer.js#L97)

## [engine/src/render/world-settings.js](engine/src/render/world-settings.js)

- Exports · HIGH, WorldParams, cameraMeter, copySettings, lightSettings

## [engine/src/render/world-sources.js](engine/src/render/world-sources.js)

- Exports · worldFields, worldSources
- import · [L1](engine/src/render/world-sources.js#L1) engine/src/scene/source.js, [L2](engine/src/render/world-sources.js#L2) engine/src/scene/motion.js, [L3](engine/src/render/world-sources.js#L3) engine/src/render/world-settings.js
- lazy · [L12](engine/src/render/world-sources.js#L12) engine/src/scene/cook.js, [L16](engine/src/render/world-sources.js#L16) engine/src/scene/cook-cache.js, [L35](engine/src/render/world-sources.js#L35) engine/src/scene/lighting.js, [L52](engine/src/render/world-sources.js#L52) engine/src/scene/geometry.js, [L59](engine/src/render/world-sources.js#L59) engine/src/scene/hand-over.js, [L68](engine/src/render/world-sources.js#L68) engine/src/virtual/index.js, [L81](engine/src/render/world-sources.js#L81) engine/src/scene/lighting.js, [L89](engine/src/render/world-sources.js#L89) engine/src/render/merged-draw.js
- Settings · [cookthreads:10](engine/src/render/world-sources.js#L10), [cookcache:11](engine/src/render/world-sources.js#L11), [cookahead:11](engine/src/render/world-sources.js#L11), [geo:17](engine/src/render/world-sources.js#L17), [dagprogress:17](engine/src/render/world-sources.js#L17), [cookslice:21](engine/src/render/world-sources.js#L21), [fieldatlas:26](engine/src/render/world-sources.js#L26), [fieldmb:26](engine/src/render/world-sources.js#L26), [fieldform:26](engine/src/render/world-sources.js#L26), [gi:33](engine/src/render/world-sources.js#L33), [dagsmall:53](engine/src/render/world-sources.js#L53), [dagcore:54](engine/src/render/world-sources.js#L54), [prepass:54](engine/src/render/world-sources.js#L54), [dagshadow:55](engine/src/render/world-sources.js#L55), [dagsun:55](engine/src/render/world-sources.js#L55), [dagsink:55](engine/src/render/world-sources.js#L55), [dagshare:56](engine/src/render/world-sources.js#L56), [dagdraws:56](engine/src/render/world-sources.js#L56), [dagbins:57](engine/src/render/world-sources.js#L57), [dagslice:60](engine/src/render/world-sources.js#L60), [dagcompile:61](engine/src/render/world-sources.js#L61), [draw:88](engine/src/render/world-sources.js#L88), [drawskip:90](engine/src/render/world-sources.js#L90), [drawshadows:93](engine/src/render/world-sources.js#L93), [drawcull:94](engine/src/render/world-sources.js#L94), [drawcullorder:96](engine/src/render/world-sources.js#L96), [drawdepth:98](engine/src/render/world-sources.js#L98), [drawrest:102](engine/src/render/world-sources.js#L102)

## [engine/src/render/world.js](engine/src/render/world.js)

- Exports · createWorld, worldPost, worldQuality
- import · [L1](engine/src/render/world.js#L1) engine/src/scene/motion.js, [L2](engine/src/render/world.js#L2) engine/src/scene/roll-call.js, [L3](engine/src/render/world.js#L3) engine/src/render/world-settings.js, [L4](engine/src/render/world.js#L4) engine/src/render/device-profile.js, [L5](engine/src/render/world.js#L5) engine/src/scene/tiers.js, [L6](engine/src/render/world.js#L6) engine/src/render/world-sources.js, [L7](engine/src/render/world.js#L7) engine/src/render/world-loop.js, [L8](engine/src/render/world.js#L8) engine/src/render/three-adapter.js, [L9](engine/src/render/world.js#L9) engine/src/render/prepare.js, [L10](engine/src/render/world.js#L10) engine/src/render/compile-samples.js, [L11](engine/src/render/world.js#L11) engine/src/render/display.js, [L12](engine/src/render/world.js#L12) engine/src/render/finish.js, [L13](engine/src/render/world.js#L13) engine/src/render/post.js, [L14](engine/src/render/world.js#L14) engine/src/render/detail.js, [L15](engine/src/render/world.js#L15) engine/src/render/contact.js, [L16](engine/src/render/world.js#L16) engine/src/render/shared-wind.js
- lazy · [L110](engine/src/render/world.js#L110) engine/src/render/media-layer.js, [L123](engine/src/render/world.js#L123) engine/src/water/water.js, [L138](engine/src/render/world.js#L138) engine/src/lighting/daylight.js, [L143](engine/src/render/world.js#L143) engine/src/clouds/three-clouds.js, [L145](engine/src/render/world.js#L145) engine/src/clouds/sky-picture.js, [L157](engine/src/render/world.js#L157) engine/src/water/mirror-memory.js, [L169](engine/src/render/world.js#L169) engine/src/render/shadow-side.js, [L182](engine/src/render/world.js#L182) engine/src/render/sun-coverage.js, [L186](engine/src/render/world.js#L186) engine/src/render/shadow-cache.js, [L189](engine/src/render/world.js#L189) engine/src/render/shadow-rolling.js, [L195](engine/src/render/world.js#L195) engine/src/render/sun-coverage.js, [L249](engine/src/render/world.js#L249) engine/src/render/exposure.js, [L457](engine/src/render/world.js#L457) engine/src/clouds/sky-file.js
- Settings · [tier:19](engine/src/render/world.js#L19), [tau:21](engine/src/render/world.js#L21), [atmosphere:45](engine/src/render/world.js#L45), [sky:45](engine/src/render/world.js#L45), [geo:50](engine/src/render/world.js#L50), [gi:51](engine/src/render/world.js#L51), [gather:54](engine/src/render/world.js#L54), [reflect:55](engine/src/render/world.js#L55), [pace:62](engine/src/render/world.js#L62), [queuemode:63](engine/src/render/world.js#L63), [framequeue:65](engine/src/render/world.js#L65), [pacing:67](engine/src/render/world.js#L67), [skyblend:97](engine/src/render/world.js#L97), [brightness:103](engine/src/render/world.js#L103), [shadowsize:105](engine/src/render/world.js#L105), [media:109](engine/src/render/world.js#L109), [fieldsahead:114](engine/src/render/world.js#L114), [water:122](engine/src/render/world.js#L122), [expose:155](engine/src/render/world.js#L155), [shadowside:168](engine/src/render/world.js#L168), [sunscroll:171](engine/src/render/world.js#L171), [sunrefresh:173](engine/src/render/world.js#L173), [sunbias:175](engine/src/render/world.js#L175), [sunfar:177](engine/src/render/world.js#L177), [sun:185](engine/src/render/world.js#L185), [shadowretain:200](engine/src/render/world.js#L200), [sunrestore:201](engine/src/render/world.js#L201), [suntiles:204](engine/src/render/world.js#L204), [sunwalk:207](engine/src/render/world.js#L207), [sunmovers:210](engine/src/render/world.js#L210), [cloudlayer:214](engine/src/render/world.js#L214), [night:216](engine/src/render/world.js#L216), [haze:220](engine/src/render/world.js#L220), [fixedclock:232](engine/src/render/world.js#L232), [rollcall:241](engine/src/render/world.js#L241), [draw:356](engine/src/render/world.js#L356), [contact:365](engine/src/render/world.js#L365), [post:368](engine/src/render/world.js#L368), [grade:369](engine/src/render/world.js#L369), [aa:377](engine/src/render/world.js#L377), [prepass:393](engine/src/render/world.js#L393)

## [engine/src/replay.js](engine/src/replay.js)

- Exports · reservations, velocities

## [engine/src/ridges.js](engine/src/ridges.js)

- Exports · farHill, forestRings, nearHill, radiusAt, ridges

## [engine/src/river-field.js](engine/src/river-field.js)

- Exports · encodeField, fieldBox, pavingBox, reflectionSource, riverField, taxicab
- import · [L1](engine/src/river-field.js#L1) engine/src/scene/motion.js, [L4](engine/src/river-field.js#L4) engine/src/volume-grid.js, [L5](engine/src/river-field.js#L5) engine/src/indirect.js
- Settings · [preset:90](engine/src/river-field.js#L90), [sun:100](engine/src/river-field.js#L100), [twilight:100](engine/src/river-field.js#L100), [lanterns:101](engine/src/river-field.js#L101), [windowInteriors:102](engine/src/river-field.js#L102), [volumetrics:105](engine/src/river-field.js#L105), [froxelFog:105](engine/src/river-field.js#L105), [worldReflections:106](engine/src/river-field.js#L106), [puddleReflections:106](engine/src/river-field.js#L106), [wetOptics:106](engine/src/river-field.js#L106), [wetness:106](engine/src/river-field.js#L106), [snowfall:106](engine/src/river-field.js#L106)

## [engine/src/river-ribbon.js](engine/src/river-ribbon.js)

- Exports · outletOffsets, riverRibbon, slopingRiver, surveyBox
- import · [L4](engine/src/river-ribbon.js#L4) engine/src/breakers.js

## [engine/src/river.js](engine/src/river.js)

- Exports · current, riverBed, riverHeight, waterway
- import · [L1](engine/src/river.js#L1) engine/src/shallows.js, [L2](engine/src/river.js#L2) engine/src/deformation.js, [L3](engine/src/river.js#L3) engine/src/breakers.js

## [engine/src/road-rain.js](engine/src/road-rain.js)

- Exports · rainOnRoads, roadLayer
- import · [L4](engine/src/road-rain.js#L4) engine/src/weather.js, [L5](engine/src/road-rain.js#L5) engine/src/wet-film.js, [L6](engine/src/road-rain.js#L6) engine/src/silt.js

## [engine/src/roads.js](engine/src/roads.js)

- Exports · centreLine, levels, roadBed, roadField, roadFinish, roadSample

## [engine/src/runtime.js](engine/src/runtime.js)

- Exports · documentURL, loadRuntime, runtimeURL, runtimes
- import · [L1](engine/src/runtime.js#L1) engine/src/match.js
- Settings · [mapModules:125](engine/src/runtime.js#L125), [moduleBudgetMs:161](engine/src/runtime.js#L161), [preset:168](engine/src/runtime.js#L168), [weather:168](engine/src/runtime.js#L168)

## [engine/src/scene/cook-cache.js](engine/src/scene/cook-cache.js)

- Exports · COOK_VERSION, HASH_CHUNK, PACE_BYTES, PART_BYTES, browserStore, cachedCook, cookFingerprint, cookedParts, inFlight, memoryStore, meshKey, paced, pacer
- resource · [L9](engine/src/scene/cook-cache.js#L9) engine/src/scene/scene.wasm, [L9](engine/src/scene/cook-cache.js#L9) engine/src/scene/scene-simd.wasm, [L9](engine/src/scene/cook-cache.js#L9) engine/src/scene/meshopt.wasm

## [engine/src/scene/cook-worker-meshopt.js](engine/src/scene/cook-worker-meshopt.js)

- import · [L4](engine/src/scene/cook-worker-meshopt.js#L4) engine/src/scene/dag.js, [L5](engine/src/scene/cook-worker-meshopt.js#L5) engine/src/scene/dag-meshopt.js, [L6](engine/src/scene/cook-worker-meshopt.js#L6) engine/src/scene/meshopt-core.js

## [engine/src/scene/cook-worker.js](engine/src/scene/cook-worker.js)

- import · [L6](engine/src/scene/cook-worker.js#L6) engine/src/scene/dag.js

## [engine/src/scene/cook.js](engine/src/scene/cook.js)

- Exports · COOK_AHEAD, breather, cookMeshes, cookThreads, cookedCapacity, cookedFields, cookedScene, turn
- import · [L5](engine/src/scene/cook.js#L5) engine/src/scene/dag.js, [L6](engine/src/scene/cook.js#L6) engine/src/scene/gpu-scene.js, [L7](engine/src/scene/cook.js#L7) engine/src/scene/gpu-fields.js
- resource · [L9](engine/src/scene/cook.js#L9) engine/src/scene/cook-worker.js, [L10](engine/src/scene/cook.js#L10) engine/src/scene/cook-worker-meshopt.js

## [engine/src/scene/dag-meshopt.js](engine/src/scene/dag-meshopt.js)

- Exports · POSITION_CLAIM, buildDag, cookMeshopt, packExternal
- import · [L11](engine/src/scene/dag-meshopt.js#L11) engine/src/scene/dag.js, [L12](engine/src/scene/dag-meshopt.js#L12) engine/src/scene/meshopt-core.js

## [engine/src/scene/dag-wgsl.js](engine/src/scene/dag-wgsl.js)

- Exports · CASTER_VIEW, CHUNK_CLUSTERS, CLASSES, CLASS_MAP, CLASS_VERTICES, CLUSTER_VERTICES, FLAT_DETAIL, FRAME_WORDS, NO_SHADOW, SIZE_CLASSES, SMALL_TRIANGLES, SMALL_VERTICES, binShader, cullShader, drawShader, frameStruct, instanceShader, mergeShader, mipShader, pyramidShader, resolveShader, softShader

## [engine/src/scene/dag.js](engine/src/scene/dag.js)

- Exports · BLOCK_WORDS, CLUSTER_WORDS, JOINS, MAX_TRIS, PAGE_WORDS, WELDED, browserSceneCore, classMaps, clusterTriangles, cookOne, dagBuilder, dagClaim, dagJoin, dagLoose, decodePage, joinError, openEdges, packMesh, pageClosure, pageLayout, pageNeeds, projected, readDag, readField, residentErrors, sceneCore, sceneModule, selectCut, sizeClass, softCluster, softCover, splitDag, vertexSharing
- import · [L4](engine/src/scene/dag.js#L4) engine/src/scene/dag-wgsl.js
- resource · [L7](engine/src/scene/dag.js#L7) engine/src/scene/scene-simd.wasm, [L7](engine/src/scene/dag.js#L7) engine/src/scene/scene.wasm

## [engine/src/scene/environment-sky.js](engine/src/scene/environment-sky.js)

- Exports · environmentSky
- import · [L2](engine/src/scene/environment-sky.js#L2) engine/src/scene/sky-light.js

## [engine/src/scene/field-change.js](engine/src/scene/field-change.js)

- Exports · fieldRadius, leavesField
- import · [L1](engine/src/scene/field-change.js#L1) engine/src/scene/field-levels.js

## [engine/src/scene/field-input.js](engine/src/scene/field-input.js)

- Exports · fieldInput, fieldPalette, fixedFieldLimit
- import · [L1](engine/src/scene/field-input.js#L1) engine/src/scene/source.js

## [engine/src/scene/field-levels.js](engine/src/scene/field-levels.js)

- Exports · foresight, levelDue, levelOrigin, partOf

## [engine/src/scene/field-lighting.js](engine/src/scene/field-lighting.js)

- Exports · exposureGain, fieldLighting, nearestLights
- import · [L4](engine/src/scene/field-lighting.js#L4) engine/src/lighting/cloud-shadow.js, [L5](engine/src/scene/field-lighting.js#L5) engine/src/lighting/horizon.js, [L6](engine/src/scene/field-lighting.js#L6) engine/src/scene/field-change.js, [L7](engine/src/scene/field-lighting.js#L7) engine/src/scene/field-sky.js, [L8](engine/src/scene/field-lighting.js#L8) engine/src/scene/gpu-light.js, [L9](engine/src/scene/field-lighting.js#L9) engine/src/scene/gpu-gather.js, [L10](engine/src/scene/field-lighting.js#L10) engine/src/scene/three-light.js
- lazy · [L265](engine/src/scene/field-lighting.js#L265) engine/src/scene/gpu-fields.js

## [engine/src/scene/field-package.js](engine/src/scene/field-package.js)

- Exports · openFieldPackage, packFields, preparedFields
- import · [L4](engine/src/scene/field-package.js#L4) engine/src/chunk.js, [L5](engine/src/scene/field-package.js#L5) engine/src/scene/dag.js, [L6](engine/src/scene/field-package.js#L6) engine/src/scene/cook-cache.js

## [engine/src/scene/field-sky.js](engine/src/scene/field-sky.js)

- Exports · fieldSky
- import · [L2](engine/src/scene/field-sky.js#L2) engine/src/scene/three-light.js, [L3](engine/src/scene/field-sky.js#L3) engine/src/scene/sky-cube.js, [L4](engine/src/scene/field-sky.js#L4) engine/src/scene/environment-sky.js

## [engine/src/scene/field-splats.js](engine/src/scene/field-splats.js)

- Exports · SPLAT_WORDS, placedFields, splatBlock

## [engine/src/scene/field-tiles.js](engine/src/scene/field-tiles.js)

- Exports · tileLists, tiledShader, tiledSplats, wordList
- import · [L5](engine/src/scene/field-tiles.js#L5) engine/src/scene/field-wgsl.js

## [engine/src/scene/field-wgsl.js](engine/src/scene/field-wgsl.js)

- Exports · DIST_LO, DIST_SPAN, analyticShader, clipStruct, fieldText, fieldViewShader, regionStruct, relaxShader, searchingRays, splatShader, traceLib

## [engine/src/scene/fixtures.js](engine/src/scene/fixtures.js)

- Exports · fixtureGroups, fixtureLights, surfaceLights
- import · [L1](engine/src/scene/fixtures.js#L1) engine/src/scene/motion.js

## [engine/src/scene/gather-wgsl.js](engine/src/scene/gather-wgsl.js)

- Exports · GATHER_BYTES, gatherFetch, gatherFetchLinear, gatherFilterShader, gatherMirror, gatherMirrorLinear, gatherMirrorShader, gatherProbeShader, gatherReduceShader, gatherResolveShader, gatherStruct
- import · [L1](engine/src/scene/gather-wgsl.js#L1) engine/src/scene/light-wgsl.js, [L2](engine/src/scene/gather-wgsl.js#L2) engine/src/scene/sky-uniform.js

## [engine/src/scene/geometry.js](engine/src/scene/geometry.js)

- Exports · clusterDepth, dagShapes, geoDag
- import · [L3](engine/src/scene/geometry.js#L3) engine/src/render/static-placement.js, [L4](engine/src/scene/geometry.js#L4) engine/src/render/merged-draw.js, [L5](engine/src/scene/geometry.js#L5) engine/src/scene/seams.js, [L6](engine/src/scene/geometry.js#L6) engine/src/scene/cook.js, [L7](engine/src/scene/geometry.js#L7) engine/src/scene/source.js, [L8](engine/src/scene/geometry.js#L8) engine/src/scene/gpu-scene.js
- lazy · [L82](engine/src/scene/geometry.js#L82) engine/src/scene/three-dag.js

## [engine/src/scene/glb.js](engine/src/scene/glb.js)

- Exports · readGlb

## [engine/src/scene/gpu-fields.js](engine/src/scene/gpu-fields.js)

- Exports · FIELD_SIZES, ROW, analyticDistance, atlasFits, binBoxes, binGrid, blocksOf, boxMask, boxRecords, fieldBudget, fieldDims, fieldForm, gpuFields, gridBoxes, heightRanges, levelDue, levelOrigin, openRows, packAtlas, splatJobsEach
- import · [L5](engine/src/scene/gpu-fields.js#L5) engine/src/scene/field-tiles.js, [L6](engine/src/scene/gpu-fields.js#L6) engine/src/scene/field-splats.js, [L7](engine/src/scene/gpu-fields.js#L7) engine/src/scene/field-levels.js, [L8](engine/src/scene/gpu-fields.js#L8) engine/src/scene/dag.js, [L9](engine/src/scene/gpu-fields.js#L9) engine/src/scene/field-wgsl.js

## [engine/src/scene/gpu-gather.js](engine/src/scene/gpu-gather.js)

- Exports · LAYERS, depthTerms, fetchGather, gatherLens, gatherShape, gatherSpace, gpuGather, historyShare, marchDistance, probePixel, tapWeight, viewDepth
- import · [L1](engine/src/scene/gpu-gather.js#L1) engine/src/scene/gather-wgsl.js, [L2](engine/src/scene/gpu-gather.js#L2) engine/src/scene/field-wgsl.js, [L3](engine/src/scene/gpu-gather.js#L3) engine/src/scene/light-wgsl.js

## [engine/src/scene/gpu-light.js](engine/src/scene/gpu-light.js)

- Exports · burstFrames, fogSum, gpuLight, lightLayout, packFree, probeOpen, probeSeen, sliceDistance, sliceIndex, updateMask
- import · [L1](engine/src/scene/gpu-light.js#L1) engine/src/scene/sky-uniform.js, [L2](engine/src/scene/gpu-light.js#L2) engine/src/scene/dag-wgsl.js, [L3](engine/src/scene/gpu-light.js#L3) engine/src/scene/light-wgsl.js, [L4](engine/src/scene/gpu-light.js#L4) engine/src/scene/field-wgsl.js

## [engine/src/scene/gpu-media.js](engine/src/scene/gpu-media.js)

- Exports · gpuMedia, mediaCastEntry, mediaRecord, mediaSliceDistance, mediaSliceIndex, mediaSum
- import · [L1](engine/src/scene/gpu-media.js#L1) engine/src/cloud-field.js, [L2](engine/src/scene/gpu-media.js#L2) engine/src/media.js, [L3](engine/src/scene/gpu-media.js#L3) engine/src/scene/media-wgsl.js

## [engine/src/scene/gpu-particles.js](engine/src/scene/gpu-particles.js)

- Exports · gpuParticles, packRecords, particleLook
- import · [L1](engine/src/scene/gpu-particles.js#L1) engine/src/scene/particle-wgsl.js

## [engine/src/scene/gpu-scene.js](engine/src/scene/gpu-scene.js)

- Exports · MAX_BINS, MAX_MESHES, gpuScene, instanceBin, instanceWord
- import · [L1](engine/src/scene/gpu-scene.js#L1) engine/src/scene/stream.js, [L2](engine/src/scene/gpu-scene.js#L2) engine/src/mesh-numbers.js, [L3](engine/src/scene/gpu-scene.js#L3) engine/src/scene/dag.js, [L4](engine/src/scene/gpu-scene.js#L4) engine/src/scene/dag-wgsl.js

## [engine/src/scene/hand-over.js](engine/src/scene/hand-over.js)

- Exports · compileGroup, handOver
- import · [L1](engine/src/scene/hand-over.js#L1) engine/src/render/three-adapter.js

## [engine/src/scene/light-wgsl.js](engine/src/scene/light-wgsl.js)

- Exports · FOG_BYTES, FREE_REACH, PROBE_STEP, TILE, compositeShader, fogShader, fogSumShader, freeShader, lightStruct, probeShader, sunShader, volumeShader, world
- import · [L1](engine/src/scene/light-wgsl.js#L1) engine/src/scene/sky-uniform.js, [L2](engine/src/scene/light-wgsl.js#L2) engine/src/scene/field-wgsl.js

## [engine/src/scene/lighting.js](engine/src/scene/lighting.js)

- Exports · albedoTable, sceneFields, sceneLumen
- import · [L2](engine/src/scene/lighting.js#L2) engine/src/scene/field-input.js, [L3](engine/src/scene/lighting.js#L3) engine/src/scene/field-lighting.js, [L4](engine/src/scene/lighting.js#L4) engine/src/scene/cook.js, [L5](engine/src/scene/lighting.js#L5) engine/src/scene/gpu-fields.js
- lazy · [L53](engine/src/scene/lighting.js#L53) engine/src/scene/field-package.js

## [engine/src/scene/limbs.js](engine/src/scene/limbs.js)

- Exports · ASKED, CAME, FRESH, GIVEN, HELD, LIMB, NEEDS, OFF, OWN, STATE, TOGETHER, TOUCH, TURNED, WORLD, composed, keptOf, letGo, limbOf, limbs, rowNumber, rowOf, touches, worldOf

## [engine/src/scene/linear-image-worker.js](engine/src/scene/linear-image-worker.js)

- import · [L1](engine/src/scene/linear-image-worker.js#L1) engine/src/scene/linear-image.js

## [engine/src/scene/linear-image.js](engine/src/scene/linear-image.js)

- Exports · packRG, readImage

## [engine/src/scene/media-detail.js](engine/src/scene/media-detail.js)

- Exports · mediaDetail

## [engine/src/scene/media-wgsl.js](engine/src/scene/media-wgsl.js)

- Exports · MEDIA_BYTES, MEDIA_SLOTS, MEDIA_UPDATES, litWorld, mediaExtent, mediaLib, mediaScatterShader, mediaShadowShader, mediaSumShader
- import · [L1](engine/src/scene/media-wgsl.js#L1) engine/src/scene/media-detail.js, [L2](engine/src/scene/media-wgsl.js#L2) engine/src/scene/light-wgsl.js

## [engine/src/scene/meshopt-core.js](engine/src/scene/meshopt-core.js)

- Exports · SIMPLIFY, browserMeshoptCore, meshoptCore, meshoptModule
- resource · [L7](engine/src/scene/meshopt-core.js#L7) engine/src/scene/meshopt.wasm

## [engine/src/scene/mixers.js](engine/src/scene/mixers.js)

- Exports · mixedInRows, mixers
- import · [L25](engine/src/scene/mixers.js#L25) engine/src/scene/limbs.js

## [engine/src/scene/motion.js](engine/src/scene/motion.js)

- Exports · actorMesh, markedMoving, movingObject

## [engine/src/scene/obj-opacity.js](engine/src/scene/obj-opacity.js)

- Exports · objOpacity, opacityBindings, packAlpha
- import · [L1](engine/src/scene/obj-opacity.js#L1) engine/src/render/cutout.js
- export · [L2](engine/src/scene/obj-opacity.js#L2) engine/src/render/cutout.js

## [engine/src/scene/package.js](engine/src/scene/package.js)

- Exports · openScene, sceneLiquids
- import · [L4](engine/src/scene/package.js#L4) engine/src/chunk.js, [L5](engine/src/scene/package.js#L5) engine/src/scene/gpu-scene.js, [L6](engine/src/scene/package.js#L6) engine/src/scene/dag.js, [L7](engine/src/scene/package.js#L7) engine/src/scene/stream.js, [L8](engine/src/scene/package.js#L8) engine/src/page-queue.js, [L9](engine/src/scene/package.js#L9) engine/src/scene/gpu-fields.js, [L10](engine/src/scene/package.js#L10) engine/src/liquid-cook.js
- resource · [L33](engine/src/scene/package.js#L33) engine/src/scene/page-worker.js

## [engine/src/scene/page-worker.js](engine/src/scene/page-worker.js)

- import · [L4](engine/src/scene/page-worker.js#L4) engine/src/scene/dag.js, [L5](engine/src/scene/page-worker.js#L5) engine/src/chunk.js

## [engine/src/scene/particle-wgsl.js](engine/src/scene/particle-wgsl.js)

- Exports · FLYING_FLOATS, LOOK_FLOATS, MAX_LOOKS, MAX_RECORDS, ONCE, RECORD_BYTES, SHOWN_FLOATS, SIM_BYTES, particleShader
- import · [L1](engine/src/scene/particle-wgsl.js#L1) engine/src/scene/media-wgsl.js

## [engine/src/scene/roll-call.js](engine/src/scene/roll-call.js)

- Exports · attend, onKin, rollCall, rollOf
- import · [L63](engine/src/scene/roll-call.js#L63) engine/src/scene/limbs.js

## [engine/src/scene/seams.js](engine/src/scene/seams.js)

- Exports · alignSeams

## [engine/src/scene/sky-cube.js](engine/src/scene/sky-cube.js)

- Exports · cubeSkyReader
- import · [L1](engine/src/scene/sky-cube.js#L1) engine/src/scene/sky-light.js

## [engine/src/scene/sky-light.js](engine/src/scene/sky-light.js)

- Exports · SKY_COLUMNS, SKY_ROWS, skyMoments, skyTable

## [engine/src/scene/sky-uniform.js](engine/src/scene/sky-uniform.js)

- Exports · SKY_BYTES, mirrorSky, skyUniform, skyUpload
- import · [L1](engine/src/scene/sky-uniform.js#L1) engine/src/scene/sky-light.js, [L2](engine/src/scene/sky-uniform.js#L2) engine/src/clouds/shade-read.js

## [engine/src/scene/source.js](engine/src/scene/source.js)

- Exports · checksum, rangeIndices, sceneInput, unsupportedSource
- import · [L1](engine/src/scene/source.js#L1) engine/src/scene/motion.js, [L2](engine/src/scene/source.js#L2) engine/src/render/fabric.js, [L3](engine/src/scene/source.js#L3) engine/src/render/leaf.js, [L4](engine/src/scene/source.js#L4) engine/src/mesh-numbers.js

## [engine/src/scene/stream.js](engine/src/scene/stream.js)

- Exports · heldRequests, pageStreamer

## [engine/src/scene/surface-detail.js](engine/src/scene/surface-detail.js)

- Exports · surfaceDetail, surfacePair
- import · [L2](engine/src/scene/surface-detail.js#L2) engine/src/scene/linear-image.js, [L3](engine/src/scene/surface-detail.js#L3) engine/src/worker-task.js
- resource · [L79](engine/src/scene/surface-detail.js#L79) engine/src/scene/linear-image-worker.js

## [engine/src/scene/surface-heights.js](engine/src/scene/surface-heights.js)

- Exports · surfaceHeightAt, surfaceHeights

## [engine/src/scene/three-dag.js](engine/src/scene/three-dag.js)

- Exports · CLASS_WORTH, EYE_FLAGS, SMALL_FLAG, SUN_FLAGS, binClasses, collectMeshes, cookInputs, cutView, dagFromInstances, dagFromMesh, dagFromObject, dagFromScene, dagObjects, keepPage, materialTable, pagedSun, pulled, sceneSources, servePulled, servedAttributes, servedCells, sourceOf, sourceTable, sourceTables, sourceTablesPaced, sourceUvs
- import · [L16](engine/src/scene/three-dag.js#L16) engine/src/render/detail.js, [L17](engine/src/scene/three-dag.js#L17) engine/src/render/static-placement.js, [L18](engine/src/scene/three-dag.js#L18) engine/src/scene/source.js, [L19](engine/src/scene/three-dag.js#L19) engine/src/mesh-numbers.js, [L21](engine/src/scene/three-dag.js#L21) engine/src/scene/dag-wgsl.js, [L22](engine/src/scene/three-dag.js#L22) engine/src/scene/dag.js, [L23](engine/src/scene/three-dag.js#L23) engine/src/scene/cook.js, [L24](engine/src/scene/three-dag.js#L24) engine/src/scene/gpu-scene.js

## [engine/src/scene/three-light.js](engine/src/scene/three-light.js)

- Exports · VolumeLight, openIrradiance, screenIrradiance, skyFromHemisphere, skyIrradiance, volumeCoordinates, volumeIrradiance, volumeLight, volumePlaceCode
- import · [L8](engine/src/scene/three-light.js#L8) engine/src/scene/light-wgsl.js, [L9](engine/src/scene/three-light.js#L9) engine/src/scene/gather-wgsl.js, [L10](engine/src/scene/three-light.js#L10) engine/src/scene/gpu-gather.js, [L11](engine/src/scene/three-light.js#L11) engine/src/render/three-adapter.js

## [engine/src/scene/three-media.js](engine/src/scene/three-media.js)

- Exports · mediaHaze
- import · [L7](engine/src/scene/three-media.js#L7) engine/src/render/per-render.js, [L8](engine/src/scene/three-media.js#L8) engine/src/scene/media-wgsl.js

## [engine/src/scene/three-particles.js](engine/src/scene/three-particles.js)

- Exports · particleLayer, particleMesh
- import · [L8](engine/src/scene/three-particles.js#L8) engine/src/particles.js, [L9](engine/src/scene/three-particles.js#L9) engine/src/scene/gpu-particles.js, [L10](engine/src/scene/three-particles.js#L10) engine/src/scene/particle-wgsl.js

## [engine/src/scene/three-spray.js](engine/src/scene/three-spray.js)

- Exports · sprayLayer
- import · [L1](engine/src/scene/three-spray.js#L1) engine/src/liquid-spray.js, [L2](engine/src/scene/three-spray.js#L2) engine/src/scene/three-particles.js

## [engine/src/scene/tiers.js](engine/src/scene/tiers.js)

- Exports · geometryFor, landTier, landTiers, sceneTier, sceneTiers

## [engine/src/settings.js](engine/src/settings.js)

- Exports · presets, settingsFor, switches
- import · [L1](engine/src/settings.js#L1) engine/src/climate.js, [L2](engine/src/settings.js#L2) engine/src/streaming.js

## [engine/src/shallows.js](engine/src/shallows.js)

- Exports · rippleGrid, rippleRate, rippleSources, shallows, splashInput, waterline
- import · [L1](engine/src/shallows.js#L1) engine/src/scene/motion.js

## [engine/src/shrub.js](engine/src/shrub.js)

- Exports · shrubVariants
- import · [L3](engine/src/shrub.js#L3) engine/src/render/leaf.js

## [engine/src/signature.js](engine/src/signature.js)

- Exports · layoutKey, staticLayout

## [engine/src/silt.js](engine/src/silt.js)

- Exports · deposits, siltField, wetOverride
- import · [L3](engine/src/silt.js#L3) engine/src/roads.js

## [engine/src/sky.js](engine/src/sky.js)

- Exports · heavens
- import · [L4](engine/src/sky.js#L4) engine/src/cloud-field.js, [L5](engine/src/sky.js#L5) engine/src/cloud-texture.js, [L6](engine/src/sky.js#L6) engine/src/cloud-banks.js, [L7](engine/src/sky.js#L7) engine/src/indirect.js
- Settings · [preset:136](engine/src/sky.js#L136), [liveSky:137](engine/src/sky.js#L137), [staggerClouds:140](engine/src/sky.js#L140)

## [engine/src/smoke-detail.js](engine/src/smoke-detail.js)

- Exports · chimneyHull, planes, smokeDetail
- import · [L4](engine/src/smoke-detail.js#L4) engine/src/indirect.js

## [engine/src/spruce.js](engine/src/spruce.js)

- Exports · sprayTexture, spruce

## [engine/src/stem-knots.js](engine/src/stem-knots.js)

- Exports · stemKnots

## [engine/src/streaming.js](engine/src/streaming.js)

- Exports · chooseLOD, imageUploads, sharedImages, streamDefaults, streamer, streamingStats, texturePool, validateBudgets
- import · [L1](engine/src/streaming.js#L1) engine/src/scene/motion.js, [L2](engine/src/streaming.js#L2) engine/src/render/three-adapter.js, [L3](engine/src/streaming.js#L3) engine/src/tier-batches.js, [L5](engine/src/streaming.js#L5) engine/src/render/coverage-mask.js
- Settings · [tierInstances:153](engine/src/streaming.js#L153), [sharedTierLayout:157](engine/src/streaming.js#L157), [streaming:217](engine/src/streaming.js#L217), [lodDither:245](engine/src/streaming.js#L245)

## [engine/src/sunset.js](engine/src/sunset.js)

- Exports · lightFrame, sunset
- import · [L1](engine/src/sunset.js#L1) engine/src/scene/motion.js, [L4](engine/src/sunset.js#L4) engine/src/indirect.js
- Settings · [preset:27](engine/src/sunset.js#L27)

## [engine/src/surface-types.js](engine/src/surface-types.js)

- Exports · pair, rgba, scalar, triple

## [engine/src/surfaces.js](engine/src/surfaces.js)

- Exports · get, mapVolume, programs, surfaces
- import · [L1](engine/src/surfaces.js#L1) engine/src/climate.js, [L2](engine/src/surfaces.js#L2) engine/src/aerial.js, [L3](engine/src/surfaces.js#L3) engine/src/material-limits.js, [L4](engine/src/surfaces.js#L4) engine/src/river-ribbon.js, [L5](engine/src/surfaces.js#L5) engine/src/silt.js, [L6](engine/src/surfaces.js#L6) engine/src/fog-visibility.js, [L7](engine/src/surfaces.js#L7) engine/src/probe.js, [L15](engine/src/surfaces.js#L15) engine/src/signature.js, [L16](engine/src/surfaces.js#L16) engine/src/bake.js, [L17](engine/src/surfaces.js#L17) engine/src/weather.js, [L18](engine/src/surfaces.js#L18) engine/src/roads.js, [L19](engine/src/surfaces.js#L19) engine/src/wet-film.js, [L20](engine/src/surfaces.js#L20) engine/src/relief.js, [L21](engine/src/surfaces.js#L21) engine/src/rain.js, [L22](engine/src/surfaces.js#L22) engine/src/authoring.js, [L23](engine/src/surfaces.js#L23) engine/src/sunset.js, [L24](engine/src/surfaces.js#L24) engine/src/atmosphere.js, [L25](engine/src/surfaces.js#L25) engine/src/cloud-field.js, [L26](engine/src/surfaces.js#L26) engine/src/sky.js, [L27](engine/src/surfaces.js#L27) engine/src/highlands.js, [L28](engine/src/surfaces.js#L28) engine/src/interiors.js, [L29](engine/src/surfaces.js#L29) engine/src/arrays.js, [L30](engine/src/surfaces.js#L30) engine/src/indirect.js, [L31](engine/src/surfaces.js#L31) engine/src/river.js, [L32](engine/src/surfaces.js#L32) engine/src/caustics.js
- Settings · [preset:81](engine/src/surfaces.js#L81), [atlas:81](engine/src/surfaces.js#L81), [progressiveLOD:89](engine/src/surfaces.js#L89), [frost:133](engine/src/surfaces.js#L133), [materialLayers:138](engine/src/surfaces.js#L138), [rainRipples:142](engine/src/surfaces.js#L142)

## [engine/src/talus.js](engine/src/talus.js)

- Exports · terrainLayer, terrainMaterials
- import · [L1](engine/src/talus.js#L1) engine/src/alpine.js

## [engine/src/temporal.js](engine/src/temporal.js)

- Exports · contactLayer, createPipeline, jitter, lensCut, resolutionBudget, resolveNode, separateAttachments, spellLayer, velocityPass
- import · [L2](engine/src/temporal.js#L2) engine/src/reflections.js, [L3](engine/src/temporal.js#L3) engine/src/optics.js, [L4](engine/src/temporal.js#L4) engine/src/incantation.js, [L5](engine/src/temporal.js#L5) engine/src/game-fx.js, [L6](engine/src/temporal.js#L6) engine/src/contact.js, [L7](engine/src/temporal.js#L7) engine/src/transmission.js, [L9](engine/src/temporal.js#L9) engine/src/render/history.js, [L10](engine/src/temporal.js#L10) engine/src/render/three-adapter.js
- export · [L11](engine/src/temporal.js#L11) engine/src/render/history.js, [L13](engine/src/temporal.js#L13) engine/src/render/three-adapter.js
- Settings · [temporalAA:26](engine/src/temporal.js#L26), [temporalUpscale:26](engine/src/temporal.js#L26), [screenReflections:27](engine/src/temporal.js#L27), [reflectionProbes:27](engine/src/temporal.js#L27), [worldReflections:27](engine/src/temporal.js#L27), [preset:34](engine/src/temporal.js#L34), [reuseAttachments:35](engine/src/temporal.js#L35), [reserveHighLayout:35](engine/src/temporal.js#L35), [motionVectors:37](engine/src/temporal.js#L37), [depthOfField:39](engine/src/temporal.js#L39), [rain:39](engine/src/temporal.js#L39), [snowfall:39](engine/src/temporal.js#L39), [hdr:41](engine/src/temporal.js#L41), [indirectDraws:43](engine/src/temporal.js#L43), [volumeEffects:96](engine/src/temporal.js#L96), [effects:96](engine/src/temporal.js#L96)

## [engine/src/terrain/collision.js](engine/src/terrain/collision.js)

- Exports · collisionRing, heightField, surfaceAt, tileMesh
- import · [L7](engine/src/terrain/collision.js#L7) engine/src/terrain/tile.js

## [engine/src/terrain/fill.js](engine/src/terrain/fill.js)

- Exports · GRADIENT_RANGE, axis, classify, describe, fillTile, gradientTexels, hollowByte, ledges, resample, screeByte, sculptor, shadingTexels
- import · [L6](engine/src/terrain/fill.js#L6) engine/src/landform.js, [L7](engine/src/terrain/fill.js#L7) engine/src/terrain/noise.js

## [engine/src/terrain/load.js](engine/src/terrain/load.js)

- Exports · openTerrain
- import · [L4](engine/src/terrain/load.js#L4) engine/src/chunk.js, [L5](engine/src/terrain/load.js#L5) engine/src/terrain/tile.js

## [engine/src/terrain/mesh.js](engine/src/terrain/mesh.js)

- Exports · drawnSurface, gridCells, nodeTerrain, patches, terrainMesh
- import · [L9](engine/src/terrain/mesh.js#L9) engine/src/terrain/tile.js, [L10](engine/src/terrain/mesh.js#L10) engine/src/terrain/collision.js

## [engine/src/terrain/noise.js](engine/src/terrain/noise.js)

- Exports · lattice, ridged

## [engine/src/terrain/placement.js](engine/src/terrain/placement.js)

- Exports · placed, scatter
- import · [L14](engine/src/terrain/placement.js#L14) engine/src/terrain/collision.js

## [engine/src/terrain/quadtree.js](engine/src/terrain/quadtree.js)

- Exports · lodRanges, morphRange, selectTiles
- import · [L10](engine/src/terrain/quadtree.js#L10) engine/src/terrain/tile.js

## [engine/src/terrain/stream.js](engine/src/terrain/stream.js)

- Exports · terrainStream
- import · [L6](engine/src/terrain/stream.js#L6) engine/src/terrain/tile.js, [L7](engine/src/terrain/stream.js#L7) engine/src/terrain/quadtree.js, [L8](engine/src/terrain/stream.js#L8) engine/src/terrain/collision.js

## [engine/src/terrain/tile.js](engine/src/terrain/tile.js)

- Exports · decodeTile, encodeTile, parentTile, quantise, tileFrame, tileKey, tilesAt

## [engine/src/text-sum.js](engine/src/text-sum.js)

- Exports · arraySum, textSum

## [engine/src/texture-package.js](engine/src/texture-package.js)

- Exports · chooseTextureTarget, openTexturePackage, textureFromKTX
- import · [L1](engine/src/texture-package.js#L1) engine/src/mip-pages.js, [L2](engine/src/texture-package.js#L2) engine/src/page-queue.js, [L3](engine/src/texture-package.js#L3) engine/src/chunk.js

## [engine/src/tier-batches.js](engine/src/tier-batches.js)

- Exports · drawBatches, tierBatches
- import · [L1](engine/src/tier-batches.js#L1) engine/src/scene/motion.js

## [engine/src/transmission.js](engine/src/transmission.js)

- Exports · diffusionPass, materialLibrary, profiles

## [engine/src/type-cache.js](engine/src/type-cache.js)

- Exports · collectTypes, nameTierMatrices, typeCache
- Settings · [sharedTierLayout:61](engine/src/type-cache.js#L61), [typeCache:62](engine/src/type-cache.js#L62)

## [engine/src/uniform-pages.js](engine/src/uniform-pages.js)

- Exports · uniformPages
- Settings · [packedUniforms:24](engine/src/uniform-pages.js#L24)

## [engine/src/valley.js](engine/src/valley.js)

- Exports · heightAt, pathThrough, plant, terrainRing, trails
- import · [L2](engine/src/valley.js#L2) engine/src/roads.js

## [engine/src/view-pass.js](engine/src/view-pass.js)

- Exports · needsViewPass, viewLayer
- import · [L4](engine/src/view-pass.js#L4) engine/src/render/view-lighting.js

## [engine/src/virtual/adopt.js](engine/src/virtual/adopt.js)

- Exports · virtualSceneGeometry
- import · [L11](engine/src/virtual/adopt.js#L11) engine/src/render/three-adapter.js, [L12](engine/src/virtual/adopt.js#L12) engine/src/mesh-numbers.js, [L13](engine/src/virtual/adopt.js#L13) engine/src/virtual/asks.js, [L14](engine/src/virtual/adopt.js#L14) engine/src/virtual/nodes.js, [L15](engine/src/virtual/adopt.js#L15) engine/src/virtual/shaders.js, [L16](engine/src/virtual/adopt.js#L16) engine/src/virtual/hooks.js, [L17](engine/src/virtual/adopt.js#L17) engine/src/scene/limbs.js, [L18](engine/src/virtual/adopt.js#L18) engine/src/virtual/due.js, [L19](engine/src/virtual/adopt.js#L19) engine/src/virtual/skins.js, [L20](engine/src/virtual/adopt.js#L20) engine/src/virtual/units.js, [L21](engine/src/virtual/adopt.js#L21) engine/src/virtual/changes.js, [L22](engine/src/virtual/adopt.js#L22) engine/src/virtual/exchange.js, [L23](engine/src/virtual/adopt.js#L23) engine/src/virtual/objects.js

## [engine/src/virtual/arrivals.js](engine/src/virtual/arrivals.js)

- Exports · createArrivals, none, union
- import · [L7](engine/src/virtual/arrivals.js#L7) engine/src/virtual/shaders.js

## [engine/src/virtual/asks.js](engine/src/virtual/asks.js)

- Exports · CARD, EACH, HOLES, ITSELF, LOCAL, MIRROR, NUMBERS, SAID, SHUT, SO_FAR, WHERE, WHICH, askersOf, asksOf, casts, listOf, listsIn, markOf, nameOf, numberOf, ofEach, onCard, told
- import · [L8](engine/src/virtual/asks.js#L8) engine/src/render/three-adapter.js, [L9](engine/src/virtual/asks.js#L9) engine/src/render/static-placement.js

## [engine/src/virtual/changes.js](engine/src/virtual/changes.js)

- Exports · changed, cutOf, inherit, restless
- import · [L3](engine/src/virtual/changes.js#L3) engine/src/virtual/asks.js

## [engine/src/virtual/cook-worker.js](engine/src/virtual/cook-worker.js)

- import · [L3](engine/src/virtual/cook-worker.js#L3) engine/src/virtual/mesh.js, [L4](engine/src/virtual/cook-worker.js#L4) engine/src/virtual/make.js, [L5](engine/src/virtual/cook-worker.js#L5) engine/src/virtual/store.js, [L6](engine/src/virtual/cook-worker.js#L6) engine/src/virtual/table.js

## [engine/src/virtual/cook.js](engine/src/virtual/cook.js)

- Exports · cookThreads, cookVirtual, cooked, cooking, drawing, wake
- import · [L2](engine/src/virtual/cook.js#L2) engine/src/virtual/table.js
- resource · [L25](engine/src/virtual/cook.js#L25) engine/src/virtual/cook-worker.js

## [engine/src/virtual/due.js](engine/src/virtual/due.js)

- Exports · dueEntries
- import · [L25](engine/src/virtual/due.js#L25) engine/src/scene/roll-call.js, [L26](engine/src/virtual/due.js#L26) engine/src/virtual/hooks.js, [L27](engine/src/virtual/due.js#L27) engine/src/virtual/asks.js

## [engine/src/virtual/exchange.js](engine/src/virtual/exchange.js)

- Exports · MANY, common, exchanges, inPlaceOf, sameThing, takenAway

## [engine/src/virtual/foresee.js](engine/src/virtual/foresee.js)

- Exports · LOOKS, foresee, tally
- import · [L12](engine/src/virtual/foresee.js#L12) engine/src/virtual/mesh.js, [L13](engine/src/virtual/foresee.js#L13) engine/src/virtual/shaders.js, [L14](engine/src/virtual/foresee.js#L14) engine/src/virtual/table.js

## [engine/src/virtual/hidden-parts.js](engine/src/virtual/hidden-parts.js)

- Exports · MOST_BINS, MOST_MOTIONS, PART, PARTS, answerShader, canBeSieved, canPay, glanceShader, hiddenFallback, hiddenParts, hiddenPipelines, measureShader, partBoxes, pays, sieveShader
- import · [L25](engine/src/virtual/hidden-parts.js#L25) engine/src/virtual/mesh.js, [L26](engine/src/virtual/hidden-parts.js#L26) engine/src/virtual/shaders.js, [L27](engine/src/virtual/hidden-parts.js#L27) engine/src/virtual/layers.js, [L28](engine/src/virtual/hidden-parts.js#L28) engine/src/render/depth-pyramid.js, [L29](engine/src/virtual/hidden-parts.js#L29) engine/src/render/placement-motion.js, [L30](engine/src/virtual/hidden-parts.js#L30) engine/src/render/wind.js
- Settings · [size:611](engine/src/virtual/hidden-parts.js#L611)

## [engine/src/virtual/hooks.js](engine/src/virtual/hooks.js)

- Exports · onAdded, onEdited, serveVirtual, wasAt
- import · [L39](engine/src/virtual/hooks.js#L39) engine/src/virtual/asks.js, [L40](engine/src/virtual/hooks.js#L40) engine/src/virtual/nodes.js, [L41](engine/src/virtual/hooks.js#L41) engine/src/render/history.js, [L42](engine/src/virtual/hooks.js#L42) engine/src/render/steady-draws.js, [L43](engine/src/virtual/hooks.js#L43) engine/src/scene/roll-call.js

## [engine/src/virtual/index.js](engine/src/virtual/index.js)

- Exports · cooked, openVirtual, virtualGeometry, virtualLacks, virtualOf, virtualSceneGeometry
- import · [L16](engine/src/virtual/index.js#L16) engine/src/virtual/objects.js, [L17](engine/src/virtual/index.js#L17) engine/src/virtual/adopt.js
- export · [L19](engine/src/virtual/index.js#L19) engine/src/virtual/cook.js

## [engine/src/virtual/layers.js](engine/src/virtual/layers.js)

- Exports · FINEST_GAP, LAID, LAID_AT, POINTS, STEPS, TOGETHER, WILD, layerShader, layersOf, liesOn, packLayer, pileOf, unpackLayer
- import · [L20](engine/src/virtual/layers.js#L20) engine/src/virtual/mesh.js, [L21](engine/src/virtual/layers.js#L21) engine/src/virtual/shaders.js

## [engine/src/virtual/looks.js](engine/src/virtual/looks.js)

- Exports · looksOf

## [engine/src/virtual/make.js](engine/src/virtual/make.js)

- Exports · MADE, PIECE, WHOLE, divideVirtual, isLarge, joinVirtual, makeVirtual
- import · [L3](engine/src/virtual/make.js#L3) engine/src/virtual/mesh.js, [L4](engine/src/virtual/make.js#L4) engine/src/virtual/table.js

## [engine/src/virtual/mesh.js](engine/src/virtual/mesh.js)

- Exports · CLUSTER_WORDS, GROUP_WORDS, HEADER, LAMP_LEAST, LAMP_SHARE, LEVEL_WORDS, MAX_TRIANGLES, MAX_VERTICES, MORPH_ROOM, NONE, ROW_WORDS, browserVirtualCore, byLamp, chooseClusters, packSource, readVirtual, rowPlace, seen, shownTriangles, slide, virtualCore, virtualModule
- resource · [L10](engine/src/virtual/mesh.js#L10) engine/src/virtual/virtual.wasm

## [engine/src/virtual/nodes.js](engine/src/virtual/nodes.js)

- Exports · adopt, afterDepth, boundTo, depthFirst, depthOnly, follow, mirrors, originalOf, recordFallback, recordOnly, shapeOnly, showsPicture, stands, texturesOf, vertexNodes, viewValues
- import · [L8](engine/src/virtual/nodes.js#L8) engine/src/virtual/mesh.js, [L9](engine/src/virtual/nodes.js#L9) engine/src/virtual/shaders.js, [L10](engine/src/virtual/nodes.js#L10) engine/src/virtual/layers.js, [L11](engine/src/virtual/nodes.js#L11) engine/src/render/plant-cutout.js, [L12](engine/src/virtual/nodes.js#L12) engine/src/render/per-render.js, [L13](engine/src/virtual/nodes.js#L13) engine/src/render/quick-draws.js, [L14](engine/src/virtual/nodes.js#L14) engine/src/virtual/table.js

## [engine/src/virtual/objects.js](engine/src/virtual/objects.js)

- Exports · drawOrder, onlyHere, rangeOf, virtualObjects
- import · [L15](engine/src/virtual/objects.js#L15) engine/src/render/three-adapter.js, [L16](engine/src/virtual/objects.js#L16) engine/src/render/history.js, [L17](engine/src/virtual/objects.js#L17) engine/src/render/per-render.js, [L18](engine/src/virtual/objects.js#L18) engine/src/render/placement-motion.js, [L19](engine/src/virtual/objects.js#L19) engine/src/render/receiver-volume.js, [L20](engine/src/virtual/objects.js#L20) engine/src/render/shadow-scroll.js, [L21](engine/src/virtual/objects.js#L21) engine/src/scene/motion.js, [L22](engine/src/virtual/objects.js#L22) engine/src/render/plant-cutout.js, [L23](engine/src/virtual/objects.js#L23) engine/src/render/detail.js, [L24](engine/src/virtual/objects.js#L24) engine/src/virtual/shaders.js, [L25](engine/src/virtual/objects.js#L25) engine/src/virtual/hooks.js, [L26](engine/src/virtual/objects.js#L26) engine/src/virtual/asks.js, [L27](engine/src/virtual/objects.js#L27) engine/src/virtual/changes.js, [L28](engine/src/virtual/objects.js#L28) engine/src/virtual/nodes.js, [L29](engine/src/virtual/objects.js#L29) engine/src/virtual/hidden-parts.js, [L30](engine/src/virtual/objects.js#L30) engine/src/render/surface-light.js, [L31](engine/src/virtual/objects.js#L31) engine/src/render/depth-pyramid.js, [L32](engine/src/virtual/objects.js#L32) engine/src/render/leaf.js, [L33](engine/src/virtual/objects.js#L33) engine/src/virtual/table.js, [L34](engine/src/virtual/objects.js#L34) engine/src/mesh-numbers.js, [L35](engine/src/virtual/objects.js#L35) engine/src/virtual/scene.js, [L36](engine/src/virtual/objects.js#L36) engine/src/virtual/layers.js, [L37](engine/src/virtual/objects.js#L37) engine/src/virtual/cook.js, [L38](engine/src/virtual/objects.js#L38) engine/src/virtual/turns.js, [L39](engine/src/virtual/objects.js#L39) engine/src/virtual/looks.js

## [engine/src/virtual/plants.js](engine/src/virtual/plants.js)

- Exports · virtualViews
- import · [L16](engine/src/virtual/plants.js#L16) engine/src/plant-views.js
- Settings · [motion:130](engine/src/virtual/plants.js#L130)

## [engine/src/virtual/scene.js](engine/src/virtual/scene.js)

- Exports · firstIndirect, toHalf, virtualScene
- import · [L6](engine/src/virtual/scene.js#L6) engine/src/virtual/table.js, [L7](engine/src/virtual/scene.js#L7) engine/src/mesh-numbers.js, [L8](engine/src/virtual/scene.js#L8) engine/src/virtual/arrivals.js, [L9](engine/src/virtual/scene.js#L9) engine/src/virtual/foresee.js, [L10](engine/src/virtual/scene.js#L10) engine/src/virtual/exchange.js, [L11](engine/src/virtual/scene.js#L11) engine/src/virtual/mesh.js, [L12](engine/src/virtual/scene.js#L12) engine/src/virtual/layers.js, [L13](engine/src/virtual/scene.js#L13) engine/src/virtual/shaders.js, [L14](engine/src/virtual/scene.js#L14) engine/src/render/shadow-marks.js

## [engine/src/virtual/shaders.js](engine/src/virtual/shaders.js)

- Exports · ALL_WORDS, AT_ONCE, BLOCKS, BONE_WORDS, BOTH, BOTH_CAST, BOTH_CAST_RECORDED, BOTH_RECORDED, CASTERS, COUNTS, DEEP, DRAW_BESIDE, DRAW_EYE, DRAW_FACES, DRAW_SUN, EXPANDS, FACES_CAST, FACES_CAST_RECORDED, FRONT, FRONT_CASTS, FRONT_CASTS_RECORDED, FRONT_RECORDED, HEAD, INSTANCE_WORDS, ITEM_GROUPS, KINDS, LAMPS, LAMPS_AT, LIVE, MESH_WORDS, MOST, MOVING, NO_SHADOW, ONLY_MOVING, ONLY_STILL, OTHER, OWN_WORDS, PAIRED, PARTED, PLANES, POSED, RESULTS, RETAINED, ROW, SETS, SHELVES, SHORT, STILL, TOTALS, TOUCHES, TURNED, VIEWS_AT, VIEW_WORDS, arrangeShader, cutShader, expandShader, spreadShader
- import · [L1](engine/src/virtual/shaders.js#L1) engine/src/virtual/mesh.js, [L2](engine/src/virtual/shaders.js#L2) engine/src/render/shadow-marks.js

## [engine/src/virtual/skins.js](engine/src/virtual/skins.js)

- Exports · skins
- import · [L26](engine/src/virtual/skins.js#L26) engine/src/scene/roll-call.js, [L27](engine/src/virtual/skins.js#L27) engine/src/scene/limbs.js

## [engine/src/virtual/store.js](engine/src/virtual/store.js)

- Exports · indexOf, packReader, packStore

## [engine/src/virtual/table.js](engine/src/virtual/table.js)

- Exports · LINE, MORPH, buffersOf, codec, foldDirection, fromHalf, packColour, packRows, placeOf, plainAttribute, reader, tableLayout, withPlace
- import · [L11](engine/src/virtual/table.js#L11) engine/src/virtual/mesh.js, [L12](engine/src/virtual/table.js#L12) engine/src/mesh-numbers.js

## [engine/src/virtual/turns.js](engine/src/virtual/turns.js)

- Exports · inTurns

## [engine/src/virtual/units.js](engine/src/virtual/units.js)

- Exports · handMade, levelsKey, lodOf, picksLevels, thingsIn, unseen
- import · [L13](engine/src/virtual/units.js#L13) engine/src/render/three-adapter.js

## [engine/src/visibility.js](engine/src/visibility.js)

- Exports · candidates, cullShader, levels, reductionShader, visibility
- import · [L1](engine/src/visibility.js#L1) engine/src/scene/motion.js

## [engine/src/volume-grid.js](engine/src/volume-grid.js)

- Exports · volumeGrid

## [engine/src/volumes.js](engine/src/volumes.js)

- Exports · createVolumes

## [engine/src/water/barrel-after.js](engine/src/water/barrel-after.js)

- Exports · behind, column, whiteBack, whiteFront, whiteSkin, whiteToe, whiteTop

## [engine/src/water/barrel-beside.js](engine/src/water/barrel-beside.js)

- Exports · crestsBeside, serveCrests
- import · [L22](engine/src/water/barrel-beside.js#L22) engine/src/water/barrel-crests.js, [L23](engine/src/water/barrel-beside.js#L23) engine/src/water/sea-winds.js, [L24](engine/src/water/barrel-beside.js#L24) engine/src/water/changes.js

## [engine/src/water/barrel-book.js](engine/src/water/barrel-book.js)

- Exports · CELL, COLUMNS, LEAST, MOST_AROUND, OLDEST, PEEL, ROWS, STEP, YOUNGEST, breakerBook, ragged, seaBreakers, sinks, sized
- import · [L36](engine/src/water/barrel-book.js#L36) engine/src/water/sea.js, [L37](engine/src/water/barrel-book.js#L37) engine/src/water/barrel-crests.js, [L38](engine/src/water/barrel-book.js#L38) engine/src/water/barrel-beside.js, [L39](engine/src/water/barrel-book.js#L39) engine/src/water/noise.js, [L40](engine/src/water/barrel-book.js#L40) engine/src/water/barrel-shape.js, [L41](engine/src/water/barrel-book.js#L41) engine/src/water/barrel-after.js, [L42](engine/src/water/barrel-book.js#L42) engine/src/water/barrel-lines.js

## [engine/src/water/barrel-crests.js](engine/src/water/barrel-crests.js)

- Exports · CLOCK, COS, DEPTH, FINE, HEIGHT, NEED, NUMBER, OLDEST, RAISED, SIN, SITE, SUM, YOUNGEST, bookRules, crestsOf
- import · [L17](engine/src/water/barrel-crests.js#L17) engine/src/water/sea.js, [L18](engine/src/water/barrel-crests.js#L18) engine/src/water/sea-winds.js, [L19](engine/src/water/barrel-crests.js#L19) engine/src/water/noise.js

## [engine/src/water/barrel-lines.js](engine/src/water/barrel-lines.js)

- Exports · barrelLines, barrelTable, ledBack, liesBy, liesLow, ribbonBack, rollsTo, rollsWhen, rollsWhere, shapeStage, standsOut
- import · [L6](engine/src/water/barrel-lines.js#L6) engine/src/water/barrel-shape.js, [L7](engine/src/water/barrel-lines.js#L7) engine/src/water/barrel-after.js

## [engine/src/water/barrel-shape.js](engine/src/water/barrel-shape.js)

- Exports · BARREL

## [engine/src/water/barrel-worker.js](engine/src/water/barrel-worker.js)

- import · [L2](engine/src/water/barrel-worker.js#L2) engine/src/water/barrel-beside.js

## [engine/src/water/barrels-wgsl.js](engine/src/water/barrels-wgsl.js)

- Exports · BARREL_FAR, BARREL_MIDDLE, BARREL_NEAR, BARREL_POINTS, FIRST_PIECES, FOURS, MOST_PIECES, PAGE_FIELDS, PIECES, PIECE_STRIDE, ROLL_ROWS, barrelWordsWgsl, barrelsWgsl, crestLinesWgsl, crestWgsl, num, rollWgsl
- import · [L35](engine/src/water/barrels-wgsl.js#L35) engine/src/water/flow-wgsl.js, [L36](engine/src/water/barrels-wgsl.js#L36) engine/src/water/barrel-shape.js, [L37](engine/src/water/barrels-wgsl.js#L37) engine/src/water/barrel-book.js

## [engine/src/water/barrels.js](engine/src/water/barrels.js)

- Exports · barrelKernels, barrelShape, seaBarrels
- import · [L14](engine/src/water/barrels.js#L14) engine/src/water/flow-wgsl.js, [L15](engine/src/water/barrels.js#L15) engine/src/water/barrels-wgsl.js, [L16](engine/src/water/barrels.js#L16) engine/src/water/barrel-book.js, [L17](engine/src/water/barrels.js#L17) engine/src/water/barrel-lines.js, [L18](engine/src/water/barrels.js#L18) engine/src/water/gpu-kit.js

## [engine/src/water/below-wgsl.js](engine/src/water/below-wgsl.js)

- Exports · LIGHT_FIELDS, LINE, MURK, SWEEP, lightWgsl, mediumWgsl, opticsWgsl, undersideWgsl, volumeWgsl, waterlineWgsl
- import · [L10](engine/src/water/below-wgsl.js#L10) engine/src/water/sun-map.js, [L11](engine/src/water/below-wgsl.js#L11) engine/src/water/fields.js, [L12](engine/src/water/below-wgsl.js#L12) engine/src/water/flow-wgsl.js

## [engine/src/water/below.js](engine/src/water/below.js)

- Exports · belowKernels, heaps, waterBelow
- import · [L12](engine/src/water/below.js#L12) engine/src/water/pick-wgsl.js, [L15](engine/src/water/below.js#L15) engine/src/water/gpu-kit.js, [L16](engine/src/water/below.js#L16) engine/src/water/foam-look.js, [L17](engine/src/water/below.js#L17) engine/src/water/caller.js, [L18](engine/src/water/below.js#L18) engine/src/water/below-wgsl.js, [L19](engine/src/water/below.js#L19) engine/src/water/sun-map.js, [L20](engine/src/water/below.js#L20) engine/src/render/prepare.js, [L21](engine/src/water/below.js#L21) engine/src/water/underside.js, [L22](engine/src/water/below.js#L22) engine/src/water/specks.js

## [engine/src/water/caller.js](engine/src/water/caller.js)

- Exports · caller

## [engine/src/water/caustics.js](engine/src/water/caustics.js)

- Exports · causticKernels, causticNet, readCausticWgsl
- import · [L10](engine/src/water/caustics.js#L10) engine/src/water/gpu-kit.js

## [engine/src/water/changes.js](engine/src/water/changes.js)

- Exports · valueAt, waterChanges

## [engine/src/water/churn-wgsl.js](engine/src/water/churn-wgsl.js)

- Exports · CHURN_TILE, churnBakeWgsl, churnWgsl
- import · [L10](engine/src/water/churn-wgsl.js#L10) engine/src/water/fields.js

## [engine/src/water/clump-bake.js](engine/src/water/clump-bake.js)

- Exports · CLUMP, CLUMPS, bakeClumps, clumpBakeWgsl, clumpPictures
- import · [L17](engine/src/water/clump-bake.js#L17) engine/src/water/gpu-kit.js

## [engine/src/water/clumps-crest-wgsl.js](engine/src/water/clumps-crest-wgsl.js)

- Exports · MOST_CELLS, crestClumpsWgsl
- import · [L10](engine/src/water/clumps-crest-wgsl.js#L10) engine/src/water/barrels-wgsl.js

## [engine/src/water/clumps-live-wgsl.js](engine/src/water/clumps-live-wgsl.js)

- Exports · LIVE_FIELD, LIVE_SIZES, liveClumpsWgsl

## [engine/src/water/clumps-sea-wgsl.js](engine/src/water/clumps-sea-wgsl.js)

- Exports · FIELD, FIELD_SIZES, FIELD_VEILS, seaClumpsWgsl

## [engine/src/water/clumps-wgsl.js](engine/src/water/clumps-wgsl.js)

- Exports · CLUMP_ARGS, CLUMP_BUDGET, CLUMP_FILM, CLUMP_GROUPS, CLUMP_OVER, CLUMP_SKY, CLUMP_THIN, CLUMP_WORDS, MOST_CLUMPS, clumpsWgsl
- import · [L29](engine/src/water/clumps-wgsl.js#L29) engine/src/water/clump-bake.js

## [engine/src/water/clumps.js](engine/src/water/clumps.js)

- Exports · clumpLists, waterClumps
- import · [L11](engine/src/water/clumps.js#L11) engine/src/water/clumps-wgsl.js, [L12](engine/src/water/clumps.js#L12) engine/src/water/clumps-crest-wgsl.js, [L13](engine/src/water/clumps.js#L13) engine/src/water/material.js

## [engine/src/water/course.js](engine/src/water/course.js)

- Exports · ROUGHEST, SIDE, SMOOTHEST, alongCourse, courseAt, courseLevel, cubeRoot, drawnCourse, evenly, fifthRoot, groundCells, heap, isDrawn, partOf, riverCourse, through, underBank, usualWidth
- import · [L20](engine/src/water/course.js#L20) engine/src/water/ground.js

## [engine/src/water/crowns.js](engine/src/water/crowns.js)

- Exports · MAX_CROWNS, waterCrowns
- import · [L13](engine/src/water/crowns.js#L13) engine/src/water/caller.js, [L14](engine/src/water/crowns.js#L14) engine/src/water/material.js

## [engine/src/water/drops.js](engine/src/water/drops.js)

- Exports · DROPS_SIZE, DROPS_TILE, dropsTexture, dropsWgsl, strewnPicture
- import · [L14](engine/src/water/drops.js#L14) engine/src/water/flow-wgsl.js, [L15](engine/src/water/drops.js#L15) engine/src/water/falls-wgsl.js, [L16](engine/src/water/drops.js#L16) engine/src/water/strewn-wgsl.js, [L17](engine/src/water/drops.js#L17) engine/src/water/gpu-kit.js

## [engine/src/water/exclusion.js](engine/src/water/exclusion.js)

- Exports · waterExclusions

## [engine/src/water/falls-wgsl.js](engine/src/water/falls-wgsl.js)

- Exports · FALLS_FIELDS, FALLS_KNOWN, FALL_FAR, FALL_LATE, FALL_LEAD, FALL_MOST, FALL_REST, FALL_ROWS, FALL_SHELLS, FALL_STEP, FALL_STRIDE, FALL_WIDER, STRANDS, fallLookWgsl, fallsWgsl, joinWgsl, strandsWgsl, tiledWgsl
- import · [L32](engine/src/water/falls-wgsl.js#L32) engine/src/water/flow-wgsl.js, [L33](engine/src/water/falls-wgsl.js#L33) engine/src/water/waterfalls.js

## [engine/src/water/falls.js](engine/src/water/falls.js)

- Exports · fallKernels, strandTexture, waterFalls
- import · [L9](engine/src/water/falls.js#L9) engine/src/water/caller.js, [L10](engine/src/water/falls.js#L10) engine/src/water/flow-wgsl.js, [L11](engine/src/water/falls.js#L11) engine/src/water/falls-wgsl.js, [L12](engine/src/water/falls.js#L12) engine/src/water/gpu-kit.js, [L13](engine/src/water/falls.js#L13) engine/src/water/material.js, [L14](engine/src/water/falls.js#L14) engine/src/water/scene-copy.js, [L15](engine/src/water/falls.js#L15) engine/src/water/waterfalls.js, [L16](engine/src/water/falls.js#L16) engine/src/render/three-adapter.js

## [engine/src/water/far-sea-wgsl.js](engine/src/water/far-sea-wgsl.js)

- Exports · farSeaWgsl
- import · [L21](engine/src/water/far-sea-wgsl.js#L21) engine/src/water/sea-wgsl.js, [L22](engine/src/water/far-sea-wgsl.js#L22) engine/src/water/sea.js, [L23](engine/src/water/far-sea-wgsl.js#L23) engine/src/water/sea-tile.js, [L24](engine/src/water/far-sea-wgsl.js#L24) engine/src/water/barrels-wgsl.js

## [engine/src/water/fields.js](engine/src/water/fields.js)

- Exports · CARRIED, DRIFT_PERIOD, carriedClock, driftClock, readWgsl, waterFields
- import · [L24](engine/src/water/fields.js#L24) engine/src/water/gpu-kit.js

## [engine/src/water/floating.js](engine/src/water/floating.js)

- Exports · TICK, ballsOf, floatStep, waterFloats, waterForces

## [engine/src/water/flood-beside.js](engine/src/water/flood-beside.js)

- Exports · floodBeside, serveFlood
- import · [L17](engine/src/water/flood-beside.js#L17) engine/src/water/flood-sim.js, [L18](engine/src/water/flood-beside.js#L18) engine/src/water/flood-pictures.js

## [engine/src/water/flood-pictures.js](engine/src/water/flood-pictures.js)

- Exports · AS_EVER, SHUT_X, SHUT_Z, TOUCHED, coarse, floodPictures
- import · [L5](engine/src/water/flood-pictures.js#L5) engine/src/water/flood-sim.js, [L6](engine/src/water/flood-pictures.js#L6) engine/src/water/flow-wgsl.js

## [engine/src/water/flood-sim.js](engine/src/water/flood-sim.js)

- Exports · LANES, RIM, TILE, UNIT, WIDE, arrange, at, boxOf, checkEvent, doneOf, endOf, floodRate, floodSim, keyOf, reachOf, shaped, tidy
- import · [L37](engine/src/water/flood-sim.js#L37) engine/src/water/course.js

## [engine/src/water/flood-view.js](engine/src/water/flood-view.js)

- Exports · MAX_POURS, MAX_SHAPES, floodKernel, floodView, pourWords
- import · [L10](engine/src/water/flood-view.js#L10) engine/src/water/flow-wgsl.js, [L11](engine/src/water/flood-view.js#L11) engine/src/water/flood-sim.js, [L12](engine/src/water/flood-view.js#L12) engine/src/water/flood-wgsl.js, [L13](engine/src/water/flood-view.js#L13) engine/src/water/gpu-kit.js

## [engine/src/water/flood-wgsl.js](engine/src/water/flood-wgsl.js)

- Exports · floodWgsl
- import · [L5](engine/src/water/flood-wgsl.js#L5) engine/src/water/flow-wgsl.js

## [engine/src/water/flood-worker.js](engine/src/water/flood-worker.js)

- import · [L2](engine/src/water/flood-worker.js#L2) engine/src/water/flood-beside.js

## [engine/src/water/flood.js](engine/src/water/flood.js)

- Exports · SIDE, floodMap
- import · [L18](engine/src/water/flood.js#L18) engine/src/water/course.js

## [engine/src/water/floods.js](engine/src/water/floods.js)

- Exports · AS_EVER, SHUT_X, SHUT_Z, TOUCHED, waterFloods
- import · [L24](engine/src/water/floods.js#L24) engine/src/water/flood-sim.js, [L25](engine/src/water/floods.js#L25) engine/src/water/flood-pictures.js, [L26](engine/src/water/floods.js#L26) engine/src/water/flood-beside.js, [L27](engine/src/water/floods.js#L27) engine/src/water/flow-wgsl.js, [L28](engine/src/water/floods.js#L28) engine/src/water/ground.js
- export · [L30](engine/src/water/floods.js#L30) engine/src/water/flood-pictures.js

## [engine/src/water/flow-wgsl.js](engine/src/water/flow-wgsl.js)

- Exports · DUE_FIELDS, EVENT_FIELDS, FLOW_FIELDS, MAX_BODIES, MAX_IMPULSES, MAX_TURNS, REGION_FIELDS, RUN_DRY, SPOT_FIELDS, TURN_FIELDS, commonWgsl, dueHere, dueWgsl, keptWgsl, mudWgsl, noSwell, noiseWgsl, outerRest, packFlow, solverWgsl, tornWgsl, turnOf, unpackX, unpackZ

## [engine/src/water/flow-window.js](engine/src/water/flow-window.js)

- Exports · FLOW_DEFAULTS, flowSteps, flowWindow, lipWindow, stillWindow, windowKernels
- import · [L13](engine/src/water/flow-window.js#L13) engine/src/water/flow-wgsl.js, [L14](engine/src/water/flow-window.js#L14) engine/src/water/turns.js, [L15](engine/src/water/flow-window.js#L15) engine/src/water/sea-wgsl.js, [L16](engine/src/water/flow-window.js#L16) engine/src/water/surf-wgsl.js, [L17](engine/src/water/flow-window.js#L17) engine/src/water/still-wgsl.js, [L18](engine/src/water/flow-window.js#L18) engine/src/water/fields.js, [L19](engine/src/water/flow-window.js#L19) engine/src/water/trains.js, [L20](engine/src/water/flow-window.js#L20) engine/src/water/gpu-kit.js

## [engine/src/water/foam-bake-wgsl.js](engine/src/water/foam-bake-wgsl.js)

- Exports · foamBakeWgsl

## [engine/src/water/foam-bake.js](engine/src/water/foam-bake.js)

- Exports · foamTextures
- import · [L7](engine/src/water/foam-bake.js#L7) engine/src/water/foam-wgsl.js, [L8](engine/src/water/foam-bake.js#L8) engine/src/water/foam-bake-wgsl.js, [L9](engine/src/water/foam-bake.js#L9) engine/src/water/churn-wgsl.js, [L10](engine/src/water/foam-bake.js#L10) engine/src/water/gpu-kit.js

## [engine/src/water/foam-look.js](engine/src/water/foam-look.js)

- Exports · belongs, foamLeft, foamLook, lookWgsl, rainRings, readCaps, readCaustic, readCode, readCurrent, readDrift, readFlow, readRipple, readState, readWater, readWaves, rippleHeight, rippleShare, waterCode, waveGain, waveLift, windBlown, windRuns, windShare
- import · [L9](engine/src/water/foam-look.js#L9) engine/src/water/caller.js, [L10](engine/src/water/foam-look.js#L10) engine/src/water/foam-wgsl.js, [L11](engine/src/water/foam-look.js#L11) engine/src/water/churn-wgsl.js, [L12](engine/src/water/foam-look.js#L12) engine/src/water/pick-wgsl.js, [L13](engine/src/water/foam-look.js#L13) engine/src/water/fields.js, [L14](engine/src/water/foam-look.js#L14) engine/src/water/ripple-wgsl.js, [L15](engine/src/water/foam-look.js#L15) engine/src/water/wind-waves-wgsl.js, [L16](engine/src/water/foam-look.js#L16) engine/src/water/caustics.js

## [engine/src/water/foam-web-wgsl.js](engine/src/water/foam-web-wgsl.js)

- Exports · LACE, STREAKS, WEB, WEB_COUNTS, WEB_GRAINS, WEB_LEVELS, webBakeWgsl, webWgsl
- import · [L22](engine/src/water/foam-web-wgsl.js#L22) engine/src/water/flow-wgsl.js, [L23](engine/src/water/foam-web-wgsl.js#L23) engine/src/water/falls-wgsl.js

## [engine/src/water/foam-wgsl.js](engine/src/water/foam-wgsl.js)

- Exports · foamWgsl
- import · [L7](engine/src/water/foam-wgsl.js#L7) engine/src/water/fields.js

## [engine/src/water/glitter.js](engine/src/water/glitter.js)

- Exports · SPARKS, glitter

## [engine/src/water/gpu-kit.js](engine/src/water/gpu-kit.js)

- Exports · bindings, blockLayout, blockText, gpuTexture, kernel, once, pingPong, readsOf, shaderModule, sharedTexture, slotsOf, uniformBlock

## [engine/src/water/ground.js](engine/src/water/ground.js)

- Exports · UNKNOWN, columns, pieces, waterGround

## [engine/src/water/land-meshes.js](engine/src/water/land-meshes.js)

- Exports · landMeshes
- import · [L15](engine/src/water/land-meshes.js#L15) engine/src/water/flood-sim.js

## [engine/src/water/light-map.js](engine/src/water/light-map.js)

- Exports · inward, lightMap, outward
- import · [L18](engine/src/water/light-map.js#L18) engine/src/water/gpu-kit.js, [L19](engine/src/water/light-map.js#L19) engine/src/water/foam-look.js

## [engine/src/water/look-maps.js](engine/src/water/look-maps.js)

- Exports · LOOK_FIELDS, lookKernel, lookMaps, lookPartWgsl, lookWgsl
- import · [L17](engine/src/water/look-maps.js#L17) engine/src/water/flow-wgsl.js, [L18](engine/src/water/look-maps.js#L18) engine/src/water/foam-look.js, [L19](engine/src/water/look-maps.js#L19) engine/src/water/gpu-kit.js

## [engine/src/water/looks.js](engine/src/water/looks.js)

- Exports · WATER_LOOKS, bodyLooks, lookOf, muddyBy, waterLook

## [engine/src/water/material.js](engine/src/water/material.js)

- Exports · FULL, LONG, WaterMaterial, dazzling, mirroredSky, muddied, muddySheet
- import · [L11](engine/src/water/material.js#L11) engine/src/liquid-glint.js, [L12](engine/src/water/material.js#L12) engine/src/water/mirror.js

## [engine/src/water/mirror-memory.js](engine/src/water/mirror-memory.js)

- Exports · dullAir, memoryKernel, mirrorMemory
- import · [L11](engine/src/water/mirror-memory.js#L11) engine/src/water/gpu-kit.js

## [engine/src/water/mirror.js](engine/src/water/mirror.js)

- Exports · LAND_AWAY, SKY_AWAY, mirrorGrain, mirrorPhase, mirrorRay, mirrorWgsl, sceneMirror, skyward, sunless, waveAhead
- import · [L12](engine/src/water/mirror.js#L12) engine/src/water/pick-wgsl.js, [L13](engine/src/water/mirror.js#L13) engine/src/water/caller.js

## [engine/src/water/mist-wgsl.js](engine/src/water/mist-wgsl.js)

- Exports · MIST_FIELDS, PUFFS, PUFF_FIELDS, bowWgsl, mistFarWgsl, mistMarchWgsl, mistOwnWgsl, mistTall, mistWgsl, puffWgsl
- import · [L13](engine/src/water/mist-wgsl.js#L13) engine/src/water/flow-wgsl.js, [L14](engine/src/water/mist-wgsl.js#L14) engine/src/water/sun-map.js

## [engine/src/water/mist.js](engine/src/water/mist.js)

- Exports · billows, mistKernels, waterMist
- import · [L11](engine/src/water/mist.js#L11) engine/src/water/flow-wgsl.js, [L12](engine/src/water/mist.js#L12) engine/src/water/mist-wgsl.js, [L13](engine/src/water/mist.js#L13) engine/src/water/gpu-kit.js, [L14](engine/src/water/mist.js#L14) engine/src/water/mirror.js, [L15](engine/src/water/mist.js#L15) engine/src/water/sun-map.js, [L16](engine/src/water/mist.js#L16) engine/src/lighting/cloud-shadow.js, [L17](engine/src/water/mist.js#L17) engine/src/lighting/horizon.js, [L18](engine/src/water/mist.js#L18) engine/src/water/sea-air.js

## [engine/src/water/movers.js](engine/src/water/movers.js)

- Exports · boxOf, placeOf, splashOf, waterMovers
- import · [L19](engine/src/water/movers.js#L19) engine/src/water/flow-wgsl.js

## [engine/src/water/noise.js](engine/src/water/noise.js)

- Exports · EARLY, NUMBERS, gnoise, lap

## [engine/src/water/open-water.js](engine/src/water/open-water.js)

- Exports · SHORT, openWater

## [engine/src/water/pager.js](engine/src/water/pager.js)

- Exports · TILES, pacer, tilesTo, waterPager
- import · [L12](engine/src/water/pager.js#L12) engine/src/water/resting-water.js, [L13](engine/src/water/pager.js#L13) engine/src/water/settle.js, [L14](engine/src/water/pager.js#L14) engine/src/liquid-stack.js, [L15](engine/src/water/pager.js#L15) engine/src/water/ground.js, [L16](engine/src/water/pager.js#L16) engine/src/water/plan.js

## [engine/src/water/pick-wgsl.js](engine/src/water/pick-wgsl.js)

- Exports · pickCode, pickWgsl

## [engine/src/water/picture-wgsl.js](engine/src/water/picture-wgsl.js)

- Exports · COLUMNS, PICTURE_FIELDS, WHITE_FAR, leftWgsl, openWgsl, overWgsl, packWgsl, pictureText, pictureWgsl
- import · [L12](engine/src/water/picture-wgsl.js#L12) engine/src/water/pick-wgsl.js, [L13](engine/src/water/picture-wgsl.js#L13) engine/src/water/fields.js, [L14](engine/src/water/picture-wgsl.js#L14) engine/src/water/wind-waves-wgsl.js, [L15](engine/src/water/picture-wgsl.js#L15) engine/src/water/ripple-wgsl.js, [L16](engine/src/water/picture-wgsl.js#L16) engine/src/water/foam-wgsl.js, [L17](engine/src/water/picture-wgsl.js#L17) engine/src/water/churn-wgsl.js, [L18](engine/src/water/picture-wgsl.js#L18) engine/src/water/foam-look.js, [L19](engine/src/water/picture-wgsl.js#L19) engine/src/water/look-maps.js, [L20](engine/src/water/picture-wgsl.js#L20) engine/src/water/tiles.js, [L21](engine/src/water/picture-wgsl.js#L21) engine/src/water/mirror.js, [L22](engine/src/water/picture-wgsl.js#L22) engine/src/water/skyline.js, [L23](engine/src/water/picture-wgsl.js#L23) engine/src/water/scene-copy.js, [L24](engine/src/water/picture-wgsl.js#L24) engine/src/water/flow-wgsl.js, [L25](engine/src/water/picture-wgsl.js#L25) engine/src/water/far-sea-wgsl.js, [L26](engine/src/water/picture-wgsl.js#L26) engine/src/water/barrels-wgsl.js, [L27](engine/src/water/picture-wgsl.js#L27) engine/src/water/clumps-wgsl.js, [L28](engine/src/water/picture-wgsl.js#L28) engine/src/water/clumps-crest-wgsl.js, [L29](engine/src/water/picture-wgsl.js#L29) engine/src/water/clumps-live-wgsl.js, [L30](engine/src/water/picture-wgsl.js#L30) engine/src/water/clumps-sea-wgsl.js, [L31](engine/src/water/picture-wgsl.js#L31) engine/src/water/strewn-wgsl.js, [L32](engine/src/water/picture-wgsl.js#L32) engine/src/water/foam-web-wgsl.js, [L33](engine/src/water/picture-wgsl.js#L33) engine/src/water/whitecaps-wgsl.js, [L34](engine/src/water/picture-wgsl.js#L34) engine/src/water/waterfalls.js

## [engine/src/water/picture.js](engine/src/water/picture.js)

- Exports · lookKernel, pictureKernels, waterPicture
- import · [L29](engine/src/water/picture.js#L29) engine/src/water/gpu-kit.js, [L30](engine/src/water/picture.js#L30) engine/src/water/picture-wgsl.js, [L31](engine/src/water/picture.js#L31) engine/src/water/sea-wgsl.js, [L32](engine/src/water/picture.js#L32) engine/src/water/barrels-wgsl.js, [L33](engine/src/water/picture.js#L33) engine/src/water/mirror.js, [L34](engine/src/water/picture.js#L34) engine/src/water/skyline.js, [L35](engine/src/water/picture.js#L35) engine/src/water/clump-bake.js, [L36](engine/src/water/picture.js#L36) engine/src/water/drops.js, [L37](engine/src/water/picture.js#L37) engine/src/water/whitecaps.js, [L38](engine/src/water/picture.js#L38) engine/src/water/clumps.js, [L39](engine/src/water/picture.js#L39) engine/src/water/clumps-wgsl.js, [L40](engine/src/water/picture.js#L40) engine/src/water/clumps-live-wgsl.js, [L41](engine/src/water/picture.js#L41) engine/src/water/clumps-sea-wgsl.js, [L42](engine/src/water/picture.js#L42) engine/src/water/tiles.js

## [engine/src/water/plan.js](engine/src/water/plan.js)

- Exports · UNKNOWN, filled, waterPlan
- import · [L25](engine/src/water/plan.js#L25) engine/src/liquid-stack.js, [L26](engine/src/water/plan.js#L26) engine/src/water/ground.js, [L27](engine/src/water/plan.js#L27) engine/src/water/steps.js, [L28](engine/src/water/plan.js#L28) engine/src/water/waterfalls.js, [L29](engine/src/water/plan.js#L29) engine/src/water/course.js, [L30](engine/src/water/plan.js#L30) engine/src/water/flood.js, [L31](engine/src/water/plan.js#L31) engine/src/water/looks.js

## [engine/src/water/resting-water.js](engine/src/water/resting-water.js)

- Exports · average, levelSheet, restingWater
- import · [L25](engine/src/water/resting-water.js#L25) engine/src/water/gpu-kit.js, [L26](engine/src/water/resting-water.js#L26) engine/src/water/flow-wgsl.js

## [engine/src/water/ripple-wgsl.js](engine/src/water/ripple-wgsl.js)

- Exports · RIPPLE_BANDS, RIPPLE_FIELDS, bandWgsl, readRippleWgsl, rippleWgsl
- import · [L20](engine/src/water/ripple-wgsl.js#L20) engine/src/water/wind-waves-wgsl.js, [L21](engine/src/water/ripple-wgsl.js#L21) engine/src/water/pick-wgsl.js, [L22](engine/src/water/ripple-wgsl.js#L22) engine/src/water/flow-wgsl.js

## [engine/src/water/ripples.js](engine/src/water/ripples.js)

- Exports · RIPPLE_DEFAULTS, bandNumbers, crestSpeed, rippleBand, rippleKernels, rippleWindow
- import · [L7](engine/src/water/ripples.js#L7) engine/src/water/flow-wgsl.js, [L8](engine/src/water/ripples.js#L8) engine/src/water/ripple-wgsl.js, [L9](engine/src/water/ripples.js#L9) engine/src/water/gpu-kit.js

## [engine/src/water/scene-copy.js](engine/src/water/scene-copy.js)

- Exports · TOPS, between, colourCopy, depthCopy, sceneSoFar, seenThrough
- import · [L9](engine/src/water/scene-copy.js#L9) engine/src/render/veil.js

## [engine/src/water/sea-air.js](engine/src/water/sea-air.js)

- Exports · BANKS, seaAirWgsl, sprayInAir

## [engine/src/water/sea-ground.js](engine/src/water/sea-ground.js)

- Exports · CHARTS, MORE_LAYERS, TIDE_STEP, chartGround, half, longFirst, matters, packMap, seaCharts
- import · [L20](engine/src/water/sea-ground.js#L20) engine/src/water/sea.js
- resource · [L85](engine/src/water/sea-ground.js#L85) engine/src/water/sea-worker.js

## [engine/src/water/sea-pack-wgsl.js](engine/src/water/sea-pack-wgsl.js)

- Exports · PACK_FIELDS, packWgsl

## [engine/src/water/sea-tile.js](engine/src/water/sea-tile.js)

- Exports · BANDS, DEEP, TILE, bandOf, deepPart, deepShare, raisesTile, seaTile, windSpectrum
- import · [L23](engine/src/water/sea-tile.js#L23) engine/src/water/sea-winds.js

## [engine/src/water/sea-wgsl.js](engine/src/water/sea-wgsl.js)

- Exports · MAX_WAVES, NEST_FIELDS, PILE_BLOCK, RIDES, WAVES_FIELDS, breakLawWgsl, capsHere, curlHere, foamAround, leadHere, noCaps, noCurls, noPiles, outerSea, pileHere, ridgeWgsl, seaMapsWgsl, seaReadsWgsl, swellHere, wavesWgsl
- import · [L44](engine/src/water/sea-wgsl.js#L44) engine/src/water/flow-wgsl.js, [L45](engine/src/water/sea-wgsl.js#L45) engine/src/water/pick-wgsl.js, [L46](engine/src/water/sea-wgsl.js#L46) engine/src/water/wind-waves-wgsl.js, [L47](engine/src/water/sea-wgsl.js#L47) engine/src/water/sea.js, [L48](engine/src/water/sea-wgsl.js#L48) engine/src/water/sea-winds.js, [L49](engine/src/water/sea-wgsl.js#L49) engine/src/water/sea-tile.js

## [engine/src/water/sea-winds.js](engine/src/water/sea-winds.js)

- Exports · BLOWS, MOST_STORMS, mapAt, seaStorms, seaWinds, stormOf, windOver, windsOf

## [engine/src/water/sea-worker.js](engine/src/water/sea-worker.js)

- import · [L2](engine/src/water/sea-worker.js#L2) engine/src/water/sea.js, [L3](engine/src/water/sea-worker.js#L3) engine/src/water/sea-ground.js

## [engine/src/water/sea.js](engine/src/water/sea.js)

- Exports · BREAKS_AT, DRIFTS, PILES, SHALLOWEST, SHALLOWS, SINKS, SWELLS, WANDER, WEARS, WORN, asDeep, crest, crestBreaks, freeHeight, groupSpeed, headOf, leftOf, loosens, packs, pushes, raisedBy, ridge, ridgeOf, runUp, seaAt, seaMap, seaMapping, seaState, stands, steeper, steepness, surfFoam, underWinds, wander, waveNumber, wear, windSpectrum
- import · [L32](engine/src/water/sea.js#L32) engine/src/water/noise.js, [L33](engine/src/water/sea.js#L33) engine/src/water/sea-winds.js, [L34](engine/src/water/sea.js#L34) engine/src/water/sea-tile.js
- export · [L35](engine/src/water/sea.js#L35) engine/src/water/sea-tile.js

## [engine/src/water/settle.js](engine/src/water/settle.js)

- Exports · gather, halfRegion, refineFrom, settleWater, springLift
- import · [L21](engine/src/water/settle.js#L21) engine/src/water/flow-window.js, [L22](engine/src/water/settle.js#L22) engine/src/water/flow-wgsl.js, [L23](engine/src/water/settle.js#L23) engine/src/water/resting-water.js, [L24](engine/src/water/settle.js#L24) engine/src/liquid-stack.js, [L25](engine/src/water/settle.js#L25) engine/src/water/ground.js, [L26](engine/src/water/settle.js#L26) engine/src/water/gpu-kit.js

## [engine/src/water/shared.js](engine/src/water/shared.js)

- Exports · BREEZE, STRONGEST, sharedWater
- import · [L42](engine/src/water/shared.js#L42) engine/src/water/plan.js, [L43](engine/src/water/shared.js#L43) engine/src/water/changes.js, [L44](engine/src/water/shared.js#L44) engine/src/water/sea.js, [L45](engine/src/water/shared.js#L45) engine/src/water/sea-ground.js, [L46](engine/src/water/shared.js#L46) engine/src/water/sea-winds.js, [L47](engine/src/water/shared.js#L47) engine/src/water/barrel-book.js, [L48](engine/src/water/shared.js#L48) engine/src/water/ground.js, [L49](engine/src/water/shared.js#L49) engine/src/water/floods.js

## [engine/src/water/sight.js](engine/src/water/sight.js)

- Exports · BANDS, COUNTS, HOLD, STEP, sightKernel, sightRules, waterSight
- import · [L15](engine/src/water/sight.js#L15) engine/src/water/gpu-kit.js

## [engine/src/water/skyline.js](engine/src/water/skyline.js)

- Exports · CUTS, NO_SKYLINE, besideWgsl, skylineAround, skylineCeiling, skylineLevels, skylineTexture, skylineWgsl
- import · [L18](engine/src/water/skyline.js#L18) engine/src/water/mirror.js

## [engine/src/water/specks.js](engine/src/water/specks.js)

- Exports · BUBBLES, SPECKS, waterSpecks
- import · [L16](engine/src/water/specks.js#L16) engine/src/water/pick-wgsl.js, [L19](engine/src/water/specks.js#L19) engine/src/water/caller.js, [L20](engine/src/water/specks.js#L20) engine/src/water/below-wgsl.js

## [engine/src/water/spray-wgsl.js](engine/src/water/spray-wgsl.js)

- Exports · MAX_THROWS, SPRAY_FIELDS, THROW_FLOATS, sprayLookWgsl, sprayWgsl
- import · [L20](engine/src/water/spray-wgsl.js#L20) engine/src/water/flow-wgsl.js, [L21](engine/src/water/spray-wgsl.js#L21) engine/src/water/surf-wgsl.js, [L22](engine/src/water/spray-wgsl.js#L22) engine/src/water/falls-wgsl.js, [L23](engine/src/water/spray-wgsl.js#L23) engine/src/water/barrels-wgsl.js, [L24](engine/src/water/spray-wgsl.js#L24) engine/src/water/drops.js

## [engine/src/water/spray.js](engine/src/water/spray.js)

- Exports · sprayKernels, waterSpray
- import · [L9](engine/src/water/spray.js#L9) engine/src/water/flow-wgsl.js, [L10](engine/src/water/spray.js#L10) engine/src/water/spray-wgsl.js, [L11](engine/src/water/spray.js#L11) engine/src/water/falls-wgsl.js, [L12](engine/src/water/spray.js#L12) engine/src/water/barrels-wgsl.js, [L13](engine/src/water/spray.js#L13) engine/src/water/gpu-kit.js, [L14](engine/src/water/spray.js#L14) engine/src/water/scene-copy.js, [L15](engine/src/water/spray.js#L15) engine/src/water/material.js, [L16](engine/src/water/spray.js#L16) engine/src/water/drops.js, [L17](engine/src/water/spray.js#L17) engine/src/water/caller.js

## [engine/src/water/steps.js](engine/src/water/steps.js)

- Exports · riverSteps
- import · [L13](engine/src/water/steps.js#L13) engine/src/water/course.js

## [engine/src/water/still-wgsl.js](engine/src/water/still-wgsl.js)

- Exports · stillWgsl
- import · [L3](engine/src/water/still-wgsl.js#L3) engine/src/water/flow-wgsl.js

## [engine/src/water/strewn-wgsl.js](engine/src/water/strewn-wgsl.js)

- Exports · STREWN, STREWN_COUNTS, STREWN_PARTS, STREWN_THROWS, strewnBakeWgsl, strewnWgsl
- import · [L16](engine/src/water/strewn-wgsl.js#L16) engine/src/water/flow-wgsl.js, [L17](engine/src/water/strewn-wgsl.js#L17) engine/src/water/falls-wgsl.js

## [engine/src/water/sun-map.js](engine/src/water/sun-map.js)

- Exports · sunMap, sunMapWgsl
- import · [L11](engine/src/water/sun-map.js#L11) engine/src/water/gpu-kit.js

## [engine/src/water/surf-wgsl.js](engine/src/water/surf-wgsl.js)

- Exports · FRONT_BLOCK, surfWgsl
- import · [L24](engine/src/water/surf-wgsl.js#L24) engine/src/water/foam-wgsl.js, [L25](engine/src/water/surf-wgsl.js#L25) engine/src/water/flow-wgsl.js

## [engine/src/water/surface.js](engine/src/water/surface.js)

- Exports · bentWgsl, waterSurface
- import · [L17](engine/src/water/surface.js#L17) engine/src/render/three-adapter.js, [L18](engine/src/water/surface.js#L18) engine/src/water/mirror.js, [L19](engine/src/water/surface.js#L19) engine/src/water/material.js, [L20](engine/src/water/surface.js#L20) engine/src/water/scene-copy.js, [L21](engine/src/water/surface.js#L21) engine/src/water/picture-wgsl.js, [L22](engine/src/water/surface.js#L22) engine/src/water/wet-ground.js, [L23](engine/src/water/surface.js#L23) engine/src/water/glitter.js, [L24](engine/src/water/surface.js#L24) engine/src/water/foam-look.js, [L25](engine/src/water/surface.js#L25) engine/src/water/caller.js

## [engine/src/water/swell.js](engine/src/water/swell.js)

- Exports · seaSwell, swellKernel, windTables, windsNow
- import · [L15](engine/src/water/swell.js#L15) engine/src/water/flow-wgsl.js, [L16](engine/src/water/swell.js#L16) engine/src/water/sea-wgsl.js, [L17](engine/src/water/swell.js#L17) engine/src/water/gpu-kit.js, [L18](engine/src/water/swell.js#L18) engine/src/water/sea-ground.js, [L19](engine/src/water/swell.js#L19) engine/src/water/sea-pack-wgsl.js, [L20](engine/src/water/swell.js#L20) engine/src/water/noise.js, [L21](engine/src/water/swell.js#L21) engine/src/water/sea.js, [L22](engine/src/water/swell.js#L22) engine/src/water/sea-winds.js, [L23](engine/src/water/swell.js#L23) engine/src/water/sea-tile.js, [L24](engine/src/water/swell.js#L24) engine/src/water/whitecaps.js

## [engine/src/water/tiles.js](engine/src/water/tiles.js)

- Exports · HEAPS_FAR, NEAR, placeWgsl, planesOf, readsWgsl, tileKernel, waterTiles
- import · [L9](engine/src/water/tiles.js#L9) engine/src/water/gpu-kit.js, [L10](engine/src/water/tiles.js#L10) engine/src/water/foam-look.js, [L11](engine/src/water/tiles.js#L11) engine/src/water/sight.js

## [engine/src/water/train-wgsl.js](engine/src/water/train-wgsl.js)

- Exports · TRAIN_FIELDS, trainWgsl
- import · [L22](engine/src/water/train-wgsl.js#L22) engine/src/water/flow-wgsl.js, [L23](engine/src/water/train-wgsl.js#L23) engine/src/water/pick-wgsl.js, [L24](engine/src/water/train-wgsl.js#L24) engine/src/water/ripple-wgsl.js

## [engine/src/water/trains.js](engine/src/water/trains.js)

- Exports · TRAIN_DEFAULTS, currentTrains, noTrains, trainKernel
- import · [L4](engine/src/water/trains.js#L4) engine/src/water/flow-wgsl.js, [L5](engine/src/water/trains.js#L5) engine/src/water/train-wgsl.js, [L6](engine/src/water/trains.js#L6) engine/src/water/ripples.js, [L7](engine/src/water/trains.js#L7) engine/src/water/gpu-kit.js

## [engine/src/water/turns.js](engine/src/water/turns.js)

- Exports · noTurns, waterTurns
- import · [L4](engine/src/water/turns.js#L4) engine/src/water/gpu-kit.js, [L5](engine/src/water/turns.js#L5) engine/src/water/flow-wgsl.js

## [engine/src/water/underside.js](engine/src/water/underside.js)

- Exports · waterUnderside
- import · [L8](engine/src/water/underside.js#L8) engine/src/water/foam-look.js, [L9](engine/src/water/underside.js#L9) engine/src/water/caller.js, [L10](engine/src/water/underside.js#L10) engine/src/water/below-wgsl.js, [L11](engine/src/water/underside.js#L11) engine/src/water/mirror.js, [L12](engine/src/water/underside.js#L12) engine/src/water/wet-ground.js, [L13](engine/src/water/underside.js#L13) engine/src/water/scene-copy.js, [L14](engine/src/water/underside.js#L14) engine/src/water/whitecaps-wgsl.js

## [engine/src/water/water.js](engine/src/water/water.js)

- Exports · FAR, WATER_QUALITY, createWater, farther, waterLevel
- import · [L2](engine/src/water/water.js#L2) engine/src/water/fields.js, [L3](engine/src/water/water.js#L3) engine/src/water/flow-window.js, [L4](engine/src/water/water.js#L4) engine/src/water/resting-water.js, [L5](engine/src/water/water.js#L5) engine/src/water/tiles.js, [L6](engine/src/water/water.js#L6) engine/src/water/foam-bake.js, [L7](engine/src/water/water.js#L7) engine/src/water/ripples.js, [L8](engine/src/water/water.js#L8) engine/src/water/caustics.js, [L9](engine/src/water/water.js#L9) engine/src/water/picture.js, [L10](engine/src/water/water.js#L10) engine/src/water/surface.js, [L11](engine/src/water/water.js#L11) engine/src/water/light-map.js, [L12](engine/src/water/water.js#L12) engine/src/water/wet-ground.js, [L13](engine/src/water/water.js#L13) engine/src/water/exclusion.js, [L14](engine/src/water/water.js#L14) engine/src/water/falls.js, [L15](engine/src/water/water.js#L15) engine/src/water/mist.js, [L16](engine/src/water/water.js#L16) engine/src/water/plan.js, [L17](engine/src/water/water.js#L17) engine/src/water/pager.js, [L18](engine/src/water/water.js#L18) engine/src/liquid-stack.js, [L19](engine/src/water/water.js#L19) engine/src/water/shared.js, [L20](engine/src/water/water.js#L20) engine/src/water/looks.js, [L21](engine/src/water/water.js#L21) engine/src/water/look-maps.js, [L22](engine/src/water/water.js#L22) engine/src/water/turns.js, [L23](engine/src/water/water.js#L23) engine/src/water/flood-view.js, [L24](engine/src/water/water.js#L24) engine/src/water/land-meshes.js, [L25](engine/src/water/water.js#L25) engine/src/water/trains.js, [L26](engine/src/water/water.js#L26) engine/src/water/sea.js, [L27](engine/src/water/water.js#L27) engine/src/water/sea-winds.js, [L28](engine/src/water/water.js#L28) engine/src/water/sea-tile.js, [L29](engine/src/water/water.js#L29) engine/src/water/swell.js, [L30](engine/src/water/water.js#L30) engine/src/water/whitecaps.js, [L31](engine/src/water/water.js#L31) engine/src/water/barrels.js, [L32](engine/src/water/water.js#L32) engine/src/water/barrel-book.js, [L33](engine/src/water/water.js#L33) engine/src/water/spray.js, [L34](engine/src/water/water.js#L34) engine/src/water/clumps.js, [L35](engine/src/water/water.js#L35) engine/src/water/clump-bake.js, [L36](engine/src/water/water.js#L36) engine/src/water/drops.js, [L37](engine/src/water/water.js#L37) engine/src/water/mirror-memory.js, [L38](engine/src/water/water.js#L38) engine/src/water/wind-waves.js, [L39](engine/src/water/water.js#L39) engine/src/water/open-water.js, [L40](engine/src/water/water.js#L40) engine/src/render/history.js, [L41](engine/src/water/water.js#L41) engine/src/water/mirror.js, [L42](engine/src/water/water.js#L42) engine/src/water/below.js, [L43](engine/src/water/water.js#L43) engine/src/water/sight.js, [L44](engine/src/water/water.js#L44) engine/src/water/movers.js, [L45](engine/src/water/water.js#L45) engine/src/water/crowns.js, [L46](engine/src/water/water.js#L46) engine/src/water/floating.js, [L47](engine/src/water/water.js#L47) engine/src/water/settle.js, [L48](engine/src/water/water.js#L48) engine/src/water/flow-wgsl.js
- resource · [L127](engine/src/water/water.js#L127) engine/src/water/flood-worker.js, [L129](engine/src/water/water.js#L129) engine/src/water/barrel-worker.js

## [engine/src/water/waterfalls.js](engine/src/water/waterfalls.js)

- Exports · FALL_LEAD, FALL_LIP, FALL_ROWS, FALL_STRIDE, LEAD_AT, halfway, leadIn, plunge, riverFalls
- import · [L20](engine/src/water/waterfalls.js#L20) engine/src/water/ground.js, [L21](engine/src/water/waterfalls.js#L21) engine/src/water/course.js

## [engine/src/water/wet-ground.js](engine/src/water/wet-ground.js)

- Exports · dampWgsl, wetGround, wetted
- import · [L11](engine/src/water/wet-ground.js#L11) engine/src/render/three-adapter.js, [L12](engine/src/water/wet-ground.js#L12) engine/src/water/scene-copy.js, [L13](engine/src/water/wet-ground.js#L13) engine/src/water/mirror.js, [L14](engine/src/water/wet-ground.js#L14) engine/src/water/foam-look.js, [L15](engine/src/water/wet-ground.js#L15) engine/src/water/mist-wgsl.js, [L16](engine/src/water/wet-ground.js#L16) engine/src/water/material.js, [L17](engine/src/water/wet-ground.js#L17) engine/src/water/flow-wgsl.js

## [engine/src/water/whitecaps-wgsl.js](engine/src/water/whitecaps-wgsl.js)

- Exports · BANDS, FROTH_FIELDS, FROTH_LEVELS, MOST_JOBS, SQUARES, floatsByHandWgsl, frothWgsl, readFrothWgsl
- import · [L26](engine/src/water/whitecaps-wgsl.js#L26) engine/src/water/wind-waves.js, [L27](engine/src/water/whitecaps-wgsl.js#L27) engine/src/water/sea-tile.js, [L28](engine/src/water/whitecaps-wgsl.js#L28) engine/src/water/flow-wgsl.js, [L29](engine/src/water/whitecaps-wgsl.js#L29) engine/src/water/foam-web-wgsl.js

## [engine/src/water/whitecaps.js](engine/src/water/whitecaps.js)

- Exports · foamWeb, frothKernels, seaWhitecaps
- import · [L10](engine/src/water/whitecaps.js#L10) engine/src/water/gpu-kit.js, [L11](engine/src/water/whitecaps.js#L11) engine/src/water/foam-web-wgsl.js, [L12](engine/src/water/whitecaps.js#L12) engine/src/water/whitecaps-wgsl.js, [L13](engine/src/water/whitecaps.js#L13) engine/src/water/sea-wgsl.js, [L14](engine/src/water/whitecaps.js#L14) engine/src/water/wind-waves-wgsl.js, [L15](engine/src/water/whitecaps.js#L15) engine/src/water/pick-wgsl.js, [L16](engine/src/water/whitecaps.js#L16) engine/src/water/flow-wgsl.js, [L17](engine/src/water/whitecaps.js#L17) engine/src/water/wind-waves.js, [L18](engine/src/water/whitecaps.js#L18) engine/src/water/sea.js

## [engine/src/water/wind-waves-wgsl.js](engine/src/water/wind-waves-wgsl.js)

- Exports · AROUND, FADES, GUSTS, KEPT, ROWS, WAYS, WIND_FIELDS, readWindWgsl, windShareWgsl, windWgsl
- import · [L12](engine/src/water/wind-waves-wgsl.js#L12) engine/src/water/sea-tile.js

## [engine/src/water/wind-waves.js](engine/src/water/wind-waves.js)

- Exports · WAVE_TILES, breaksAt, gustWay, handIn, inlandBreaks, lapping, leaning, packed, packing, rarity, rougher, roundness, significantHeight, slopes, whiteShare, windKernels, windSea, windWaves
- import · [L17](engine/src/water/wind-waves.js#L17) engine/src/water/wind-waves-wgsl.js, [L18](engine/src/water/wind-waves.js#L18) engine/src/water/sea-wgsl.js, [L19](engine/src/water/wind-waves.js#L19) engine/src/water/gpu-kit.js

## [engine/src/weather.js](engine/src/weather.js)

- Exports · weather, weatherNoise
- import · [L1](engine/src/weather.js#L1) engine/src/breakers.js, [L2](engine/src/weather.js#L2) engine/src/roads.js

## [engine/src/wet-film.js](engine/src/wet-film.js)

- Exports · shoreFilm, wetFilm

## [engine/src/wheel-spray.js](engine/src/wheel-spray.js)

- Exports · spray

## [engine/src/woodland.js](engine/src/woodland.js)

- Exports · canopyShadow, capacities, lodLimits, treeMaterial, woodland
- import · [L1](engine/src/woodland.js#L1) engine/src/bracken.js, [L4](engine/src/woodland.js#L4) engine/src/spruce.js, [L5](engine/src/woodland.js#L5) engine/src/valley.js, [L6](engine/src/woodland.js#L6) engine/src/roads.js, [L7](engine/src/woodland.js#L7) engine/src/cascades.js

## [engine/src/worker-task.js](engine/src/worker-task.js)

- Exports · workerTask

## [engine/tools.js](engine/tools.js)

- Exports · buildGame, chainBytes, channel, cookColour, cookControl, cookGround, cookLandscape, cookLiquid, cookLiquids, cookMap, cookMaterials, cookScene, cookSkins, cookTerrain, cookTextures, cookedGLB, decodeBC7, decodeTile, encodeBC7, encodeTile, exportMips, floatRaster, imageSize, importMaterials, importScan, inspectMips, jpegTiles, layBed, levelSizes, liquidRegion, liquidTable, materialExtent, materialMips, materialRoles, materialTextures, mipBytes, openChrome, packChunk, packLiquid, parentTile, quantise, readGLB, rgbaKTX, riverStretches, scanMips, skinInputs, stageTerrain, tiffDirectories, tileFrame, tileKey, tilesAt, trimStretch, unpackLiquid, writeGLB
- export · [L4](engine/tools.js#L4) engine/build-game.js, [L11](engine/tools.js#L11) engine/tools/engine/gltf-textures.js, [L12](engine/tools.js#L12) engine/tools/engine/import-browser.js, [L16](engine/tools.js#L16) engine/tools/engine/cook-textures.js, [L17](engine/tools.js#L17) engine/tools/engine/material-import.js, [L18](engine/tools.js#L18) engine/tools/engine/material-mips.js, [L19](engine/tools.js#L19) engine/tools/engine/mip-export.js, [L20](engine/tools.js#L20) engine/tools/engine/scan-import.js, [L21](engine/tools.js#L21) engine/tools/engine/scan-mips.js, [L22](engine/tools.js#L22) engine/tools/engine/bc7.js, [L23](engine/tools.js#L23) engine/tools/engine/decode-bc7.js, [L24](engine/tools.js#L24) engine/tools/engine/pack-chunk.js, [L28](engine/tools.js#L28) engine/tools/dag-cook.js, [L29](engine/tools.js#L29) engine/src/liquid-stack.js, [L30](engine/tools.js#L30) engine/src/liquids.js, [L31](engine/tools.js#L31) engine/src/liquid-cook.js, [L32](engine/tools.js#L32) engine/features/river.js, [L36](engine/tools.js#L36) engine/tools/engine/cook-land.js, [L37](engine/tools.js#L37) engine/tools/engine/cook-ground.js, [L38](engine/tools.js#L38) engine/tools/engine/cook-colour.js, [L39](engine/tools.js#L39) engine/tools/engine/cook-control.js, [L40](engine/tools.js#L40) engine/tools/engine/geotiff.js, [L43](engine/tools.js#L43) engine/tools/engine/cook-terrain.js, [L44](engine/tools.js#L44) engine/src/terrain/tile.js

## [engine/tools/dag-cook.js](engine/tools/dag-cook.js)

- Exports · cookScene
- import · [L6](engine/tools/dag-cook.js#L6) engine/src/scene/glb.js, [L7](engine/tools/dag-cook.js#L7) engine/src/scene/dag.js, [L8](engine/tools/dag-cook.js#L8) engine/tools/engine/scene-host.js, [L9](engine/tools/dag-cook.js#L9) engine/src/liquid-cook.js, [L10](engine/tools/dag-cook.js#L10) engine/src/liquid-sim.js

## [engine/tools/engine/bc7-host.js](engine/tools/engine/bc7-host.js)

- Exports · coreDir, coreHash, hostEncoder, nativeFile
- import · [L6](engine/tools/engine/bc7-host.js#L6) engine/tools/engine/bc7-wasm.js
- resource · [L8](engine/tools/engine/bc7-host.js#L8) engine/tools/engine/bc7-core/

## [engine/tools/engine/bc7-wasm.js](engine/tools/engine/bc7-wasm.js)

- Exports · bc7Module, browserEncoder, wasmEncoder
- resource · [L4](engine/tools/engine/bc7-wasm.js#L4) engine/tools/engine/bc7-core/encoder.wasm

## [engine/tools/engine/bc7.js](engine/tools/engine/bc7.js)

- Exports · encodeBC7

## [engine/tools/engine/cook-colour.js](engine/tools/engine/cook-colour.js)

- Exports · GUTTER, cookColour
- import · [L18](engine/tools/engine/cook-colour.js#L18) engine/tools/engine/bc7-host.js, [L19](engine/tools/engine/cook-colour.js#L19) engine/tools/engine/bc7.js

## [engine/tools/engine/cook-control.js](engine/tools/engine/cook-control.js)

- Exports · cookControl, topTwo
- import · [L29](engine/tools/engine/cook-control.js#L29) engine/src/landscape/codec.js, [L30](engine/tools/engine/cook-control.js#L30) engine/tools/engine/decode-bc7.js

## [engine/tools/engine/cook-ground.js](engine/tools/engine/cook-ground.js)

- Exports · cookGround
- import · [L18](engine/tools/engine/cook-ground.js#L18) engine/tools/engine/bc7-host.js, [L19](engine/tools/engine/cook-ground.js#L19) engine/tools/engine/bc7.js

## [engine/tools/engine/cook-land.js](engine/tools/engine/cook-land.js)

- Exports · cookLandscape
- import · [L17](engine/tools/engine/cook-land.js#L17) engine/src/landscape/codec.js

## [engine/tools/engine/cook-terrain.js](engine/tools/engine/cook-terrain.js)

- Exports · cookTerrain, stageTerrain
- import · [L11](engine/tools/engine/cook-terrain.js#L11) engine/tools/engine/pack-chunk.js, [L12](engine/tools/engine/cook-terrain.js#L12) engine/src/chunk.js, [L13](engine/tools/engine/cook-terrain.js#L13) engine/src/terrain/tile.js

## [engine/tools/engine/cook-textures.js](engine/tools/engine/cook-textures.js)

- Exports · cookMap, cookTextures, textureRecipe, textureWorker
- import · [L5](engine/tools/engine/cook-textures.js#L5) engine/tools/engine/texture-artifact.js, [L7](engine/tools/engine/cook-textures.js#L7) engine/src/mip-pages.js, [L8](engine/tools/engine/cook-textures.js#L8) engine/src/render/device-profile.js, [L9](engine/tools/engine/cook-textures.js#L9) engine/tools/engine/pack-chunk.js, [L10](engine/tools/engine/cook-textures.js#L10) engine/tools/engine/bc7-host.js, [L11](engine/tools/engine/cook-textures.js#L11) engine/tools/engine/bc7-wasm.js
- export · [L6](engine/tools/engine/cook-textures.js#L6) engine/tools/engine/texture-artifact.js
- resource · [L16](engine/tools/engine/cook-textures.js#L16) engine/tools/engine/bc7-host.js, [L17](engine/tools/engine/cook-textures.js#L17) engine/tools/engine/bc7-wasm.js, [L18](engine/tools/engine/cook-textures.js#L18) engine/tools/engine/bc7-core/wasm.rs, [L20](engine/tools/engine/cook-textures.js#L20) engine/tools/engine/bc7.js, [L21](engine/tools/engine/cook-textures.js#L21) engine/tools/engine/texture-artifact.js

## [engine/tools/engine/decode-bc7.js](engine/tools/engine/decode-bc7.js)

- Exports · decodeBC7

## [engine/tools/engine/geotiff.js](engine/tools/engine/geotiff.js)

- Exports · floatRaster, jpegTiles, tiffDirectories

## [engine/tools/engine/gltf-textures.js](engine/tools/engine/gltf-textures.js)

- Exports · cookMaterials, cookSkins, cookedGLB, imageBytes, materialTextures, readGLB, skinInputs, textureSlots, writeGLB
- import · [L7](engine/tools/engine/gltf-textures.js#L7) engine/tools/engine/material-import.js, [L8](engine/tools/engine/gltf-textures.js#L8) engine/tools/engine/material-mips.js, [L9](engine/tools/engine/gltf-textures.js#L9) engine/tools/engine/import-browser.js
- lazy · [L263](engine/tools/engine/gltf-textures.js#L263) engine/tools/engine/cook-textures.js
- resource · [L184](engine/tools/engine/gltf-textures.js#L184) engine/tools/engine/material-mips.js, [L185](engine/tools/engine/gltf-textures.js#L185) engine/tools/engine/material-worker.js, [L186](engine/tools/engine/gltf-textures.js#L186) engine/tools/engine/material-import.js

## [engine/tools/engine/import-browser.js](engine/tools/engine/import-browser.js)

- Exports · openChrome

## [engine/tools/engine/material-import.js](engine/tools/engine/material-import.js)

- Exports · imageSize, importMaterials, materialExtent, rgbaKTX
- import · [L5](engine/tools/engine/material-import.js#L5) engine/tools/engine/material-mips.js
- resource · [L75](engine/tools/engine/material-import.js#L75) engine/tools/engine/material-worker.js, [L76](engine/tools/engine/material-import.js#L76) engine/tools/engine/material-mips.js

## [engine/tools/engine/material-mips.js](engine/tools/engine/material-mips.js)

- Exports · chainBytes, levelSizes, materialMips, materialRoles

## [engine/tools/engine/material-worker.js](engine/tools/engine/material-worker.js)

- import · [L1](engine/tools/engine/material-worker.js#L1) engine/tools/engine/material-mips.js

## [engine/tools/engine/mip-export.js](engine/tools/engine/mip-export.js)

- Exports · edgeOptions, exportMips, inspectMips
- import · [L2](engine/tools/engine/mip-export.js#L2) engine/src/chunk.js

## [engine/tools/engine/pack-chunk.js](engine/tools/engine/pack-chunk.js)

- Exports · compressedPage, packChunk
- resource · [L18](engine/tools/engine/pack-chunk.js#L18) engine/tools/engine/pack-chunk.js

## [engine/tools/engine/scan-import.js](engine/tools/engine/scan-import.js)

- Exports · importScan
- import · [L4](engine/tools/engine/scan-import.js#L4) engine/tools/engine/scan-mips.js
- resource · [L13](engine/tools/engine/scan-import.js#L13) engine/tools/engine/scan-worker.js, [L14](engine/tools/engine/scan-import.js#L14) engine/tools/engine/scan-mips.js

## [engine/tools/engine/scan-mips.js](engine/tools/engine/scan-mips.js)

- Exports · mipBytes, scanMips

## [engine/tools/engine/scan-worker.js](engine/tools/engine/scan-worker.js)

- import · [L1](engine/tools/engine/scan-worker.js#L1) engine/tools/engine/scan-mips.js

## [engine/tools/engine/scene-host.js](engine/tools/engine/scene-host.js)

- Exports · cookDag, cookMesh, sceneDir, sceneHash, sceneNative
- import · [L7](engine/tools/engine/scene-host.js#L7) engine/src/scene/dag.js, [L8](engine/tools/engine/scene-host.js#L8) engine/src/scene/dag-meshopt.js, [L9](engine/tools/engine/scene-host.js#L9) engine/src/scene/meshopt-core.js
- resource · [L11](engine/tools/engine/scene-host.js#L11) engine/tools/engine/scene-core/

## [engine/tools/engine/texture-artifact.js](engine/tools/engine/texture-artifact.js)

- Exports · cookMap, textureArtifact, textureKey
- import · [L2](engine/tools/engine/texture-artifact.js#L2) engine/tools/engine/bc7.js, [L3](engine/tools/engine/texture-artifact.js#L3) engine/src/chunk.js

## [engine/tools/engine/web-package.js](engine/tools/engine/web-package.js)

- Exports · sealWebPackage

## [game/main.js](game/main.js)

- import · [L1](game/main.js#L1) engine/browser.js

## [start.js](start.js)

- Exports · gamePage
- import · [L6](start.js#L6) engine/build-game.js
