// Offline tools for Node 22. Use paths relative to your working directory.
// Put source assets and caches outside game/. Give each cook its own
// generated directory under game/. Use an empty one before publishing.
export {buildGame} from './build-game.js'

// cookSkins([{name:'actor',file:'source/actor.glb'}], {out:'game/actors'})
// cookMaterials([{name:'stone',file:'source/stone.jpg',role:'color'}], {out:'game/maps'})
// Await either cook. They launch Chrome on a cache miss and write a
// textures.json catalog with BC7 and RGBA8. Optional settings include
// cache, max (2048), targets, chrome (openChrome options) and port (HTTP).
export {cookSkins,cookMaterials,readGLB,writeGLB,materialTextures,cookedGLB,skinInputs} from './tools/engine/gltf-textures.js'
export {openChrome} from './tools/engine/import-browser.js'

// Lower-level image processing. cookTextures takes complete, uncompressed
// RGBA8 KTX2 mip chains and writes a single family, not a multi-target catalog.
export {cookTextures,cookMap} from './tools/engine/cook-textures.js'
export {importMaterials,materialExtent,rgbaKTX,imageSize} from './tools/engine/material-import.js'
export {materialMips,levelSizes,chainBytes,materialRoles} from './tools/engine/material-mips.js'
export {inspectMips,exportMips} from './tools/engine/mip-export.js'
export {importScan} from './tools/engine/scan-import.js'
export {scanMips,mipBytes} from './tools/engine/scan-mips.js'
export {encodeBC7} from './tools/engine/bc7.js'
export {decodeBC7} from './tools/engine/decode-bc7.js'
export {packChunk} from './tools/engine/pack-chunk.js'

// cookScene(file, directory, 'simd', {liquids}) writes a static scene
// hierarchy, mesh pages, distance fields and optional settled liquid regions.
export {cookScene} from './tools/dag-cook.js'
export {liquidRegion,channel} from './src/liquid-stack.js'
export {liquidTable} from './src/liquids.js'
export {cookLiquid,cookLiquids,packLiquid,unpackLiquid} from './src/liquid-cook.js'
export {riverStretches,layBed,trimStretch} from './features/river.js'

// Cook streamed landscape heights first, then optional colour and control
// pages. cookGround prepares the corresponding array of detail materials.
export {cookLandscape} from './tools/engine/cook-land.js'
export {cookGround} from './tools/engine/cook-ground.js'
export {cookColour} from './tools/engine/cook-colour.js'
export {cookControl} from './tools/engine/cook-control.js'
export {tiffDirectories,floatRaster,jpegTiles} from './tools/engine/geotiff.js'

// Separate tile format for height, splat and placement data.
export {cookTerrain,stageTerrain} from './tools/engine/cook-terrain.js'
export {tileFrame,quantise,encodeTile,decodeTile,tilesAt,tileKey,parentTile} from './src/terrain/tile.js'
