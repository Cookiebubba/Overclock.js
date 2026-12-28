// Node entry. The loopback server only serves files supplied by the game.
import { readFile } from 'node:fs/promises'
import { weatherHost as openWeather, weatherModule } from './src/clouds/host.js'

export { startWorldServer, memoryPage } from './server/http.js'
export { createRooms } from './server/rooms.js'
export { hostWorld } from './src/multiplayer/host.js'
export { checkpointQueue, snapshot } from './src/multiplayer/checkpoints.js'
export * from './src/multiplayer/index.js'
export { createSim } from './src/physics/sim.js'
export { createShare } from './src/physics/share.js'
export { createFollow } from './src/physics/follow.js'
export { sharedWater } from './src/water/shared.js'
export { waterForces, waterFloats, floatStep } from './src/water/floating.js'
export { createStructure } from './src/destruction/structure.js'
export { createLooseGround } from './src/ground/simulation.js'
export { createGroundWorld } from './src/ground/world.js'
export { groundChanges } from './src/ground/changes.js'
export { groundWeather } from './src/ground/climate.js'
export { landscapeSquares } from './src/physics/landscape.js'
export { dryWorld } from './src/biomes/dry/world.js'
export { greenCountry } from './src/biomes/green/country.js'
export { weatherModule }
export { weatherState, cloudRequest } from './src/clouds/weather-state.js'

// Node cannot fetch file URLs. Load the colocated Wasm on the first request.
export async function weatherHost(input='fair', { clock, bytes, ...options } = {}) {
  return openWeather(input, { ...options, clock, bytes:bytes ?? await readFile(weatherModule) })
}

// Loading navigation initializes Recast. Use createNav(world) with the
// movement world or bakeNav(world) and saveNav(mesh) for offline builds.
export function loadNavigation() {
  return import('./server/nav/index.js')
}
