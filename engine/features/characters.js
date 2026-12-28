// Update actors and crowds in the world update callback, then tick shared
// character textures once per frame. Dispose the catalog after its actors.
export * from '../src/characters/index.js'
export {createCharacterCrowd} from '../src/characters/crowd.js'
export {characterMaps,characterTextures} from '../src/character-textures.js'
export {characterMaterial} from '../src/characters/materials.js'
export {footPlacement} from '../src/characters/feet.js'
export {movementAt,inPlaceCycle} from '../src/characters/stride.js'
export {secondaryPose} from '../src/characters/secondary.js'
export {bakeCrowd,crowd,crowdLevels} from '../src/crowd.js'
export {actorMesh} from '../src/scene/motion.js'
