import { networkRules } from './config.js'
import { createMovementWorld } from './world.js'

// Only input intent crosses the trust boundary. Motion is governed by the authority.
export function sanitizeInput(input) {
  if (!Number.isSafeInteger(input?.seq) || input.seq < 1) return null
  const { seq, x = 0, z = 0, aimX = 0, aimZ = 0, fire = false, special = false } = input
  if (![x, z, aimX, aimZ].every(Number.isFinite) || typeof fire !== 'boolean' || typeof special !== 'boolean') return null
  const mag = Math.max(1, Math.hypot(x, z))
  const aim = Math.hypot(aimX, aimZ) || 1
  const command = { seq, x: x / mag, z: z / mag, aimX: aimX / aim, aimZ: aimZ / aim, fire }
  if (special) command.special = true
  return command
}

export function predict(world, rules, player, input, tick=0, roster=[], speed=rules.speed, active=()=>true) {
  const distance = speed / rules.tickRate
  const next = world.move(player, input, distance)
  // Optional avatar clearance for walking. Allow already overlapping
  // spawns to separate, and slide along a bystander on diagonal input.
  if (rules.playerSpacing && (input.x || input.z)) {
    const others = Array.from(roster).filter(p => p.id !== player.id && active(p))
    const clear = target => others.every(p => {
      const limit = Math.min(rules.playerSpacing, Math.hypot(player.x-p.x,player.z-p.z))
      return Math.hypot(target.x-p.x,target.z-p.z) >= limit
    })
    if (clear(next)) Object.assign(player, next)
    else if (input.x && input.z) {
      const x = world.move(player,{ x:input.x,z:0 },distance)
      const z = world.move(player,{ x:0,z:input.z },distance)
      if (clear(x)) Object.assign(player,x)
      else if (clear(z)) Object.assign(player,z)
    }
  } else Object.assign(player, next)
  if (input.aimX || input.aimZ) {
    player.aimX = input.aimX
    player.aimZ = input.aimZ
  }
  return player
}

// Only the newest valid intent for each player can influence a tick.
export function inputQueue(players, rules, clock) {
  const intents = new Map()
  const windowTicks = Math.floor((rules.maxRewindMs ?? 0) * rules.tickRate / 1000)
  function suspend(id, value = true) {
    const p = players.get(id)
    if (!p) return false
    intents.delete(id)
    if (value) p.offline = true
    else delete p.offline
    return true
  }
  function input(id, raw, rewindTicks = 0) {
    const p = players.get(id)
    const { tick, phase } = clock()
    if (!p || p.offline || phase === 'finished') return false
    const intent = sanitizeInput(raw)
    if (!intent || intent.seq <= (intents.get(id)?.seq ?? p.ack)) return false
    const age = Number.isSafeInteger(rewindTicks) ? Math.min(tick, windowTicks, Math.max(0, rewindTicks)) : 0
    intents.set(id, { ...intent, expires: tick + Math.ceil(.25 * rules.tickRate), age })
    return true
  }
  return { intents, suspend, input, windowTicks }
}

// Use onInput to interpret the two action buttons (fire and special) in game
// code. The callback receives the validated intent once, on its simulation tick.
export function createSimulation({ world = createMovementWorld(), rules:options, onInput } = {}) {
  const rules = networkRules(options)
  const players = new Map()
  let tick = 0
  const phase = 'playing'
  const { intents, input, suspend } = inputQueue(players, rules, () => ({ tick, phase }))
  function add(id) {
    if (players.has(id) || players.size >= rules.maxPlayers) return null
    const occupied = new Set(Array.from(players.values(), p => p.slot))
    let slot = 0
    while (occupied.has(slot)) slot++
    const [x,,z] = world.spawns[slot % world.spawns.length]
    const player = { id, slot, x, y:world.floor(x,z), z, aimX:0, aimZ:1, ack:0 }
    players.set(id,player)
    return { ...player }
  }
  function remove(id) {
    intents.delete(id)
    return players.delete(id)
  }
  function step() {
    tick++
    for (const p of players.values()) {
      const intent = intents.get(p.id)
      if (!intent || intent.expires < tick) continue
      const fresh = p.ack !== intent.seq
      p.ack = intent.seq
      predict(world,rules,p,intent,tick,players.values())
      if (fresh && onInput) onInput({ tick, player:{ ...p }, input:{ ...intent } })
    }
  }
  function snapshot() {
    return { tick, phase, players:Array.from(players.values(), p => ({ ...p })) }
  }
  return { add, remove, suspend, input, step, snapshot, get tick() { return tick }, phase }
}
