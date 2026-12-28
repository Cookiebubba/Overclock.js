// Pass worldClock().clock to createWorld, then call game.frame(input)
// once before each draw. A joined game advances its own physics follower.
export { joinWorld, worldClock } from './client.js'
export { roomClock } from './clock.js'
export { contactView } from './contact.js'
export { crowdState, checkpointReader } from './checkpoints.js'
export { createLink, createWebSocketTransport } from './net/transport.js'
export { createMovementWorld, playerRadius, eyeHeight } from './net/world.js'
export { createSimulation, sanitizeInput, predict } from './net/simulation.js'
export { createClient } from './net/client.js'
export { defaultNetworkRules, networkRules, protocolVersion } from './net/config.js'
