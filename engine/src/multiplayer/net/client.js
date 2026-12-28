import { networkRules, protocolVersion } from './config.js'
import { predict as move, sanitizeInput } from './simulation.js'
import * as movementCodec from './codec.js'
import { createMovementWorld } from './world.js'

function interpolate(previous, current, alpha, continuous) {
  return current.map(item => {
    const prior = previous.find(p => p.id === item.id)
    if (!prior || !continuous(prior,item)) return { ...item }
    const result = { ...item }
    for (const axis of ['x', 'y', 'z']) result[axis] = prior[axis] + (item[axis] - prior[axis]) * alpha
    return result
  })
}

export function createClient({
  world = createMovementWorld(), rules:settings, transport, room = 'default', interpolationMs = 100, resumable = false, compact = false, scene,
  join, predict = move, continuous = () => true, present, format = movementCodec
}) {
  const rules = networkRules(settings)
  const { codec, decodeDelta, encodeInput } = format
  const hello = { ...join, type: 'join', version: protocolVersion, room }
  if (resumable) hello.resumable = true
  if (compact) hello.codec = codec
  if (scene) hello.scene = 1
  const references = new Map()
  let base = -1
  let ended = false
  let id = null, self = null, error = null, closed = false
  const empty = () => ({ tick: -1, phase: 'connecting', players: [] })
  let latest = empty()
  // Reconciliation always replaces the predicted simulation immediately.
  // A short, decaying offset is available only to presentation consumers.
  let offsetX = 0, offsetZ = 0
  const decay = Math.exp(-1000 / (rules.tickRate * 60))
  let seq = 0, joinTicks = 0, displayTick = -Infinity
  let pending = []
  const history = []
  const delay = interpolationMs * rules.tickRate / 1000
  const eventDelay = Math.max(0,Math.min(delay,rules.tickRate/rules.snapshotRate))
  let eventTick = -Infinity

  function receive(packet) {
    if (closed) return
    if (packet.type === 'error' || packet.version !== protocolVersion) {
      error = packet.reason ?? 'protocol'
      close()
      return
    }
    if (packet.type === 'scene') {
      scene?.receive(packet.tick, packet.data)
      return
    }
    if (packet.type === codec && compact) {
      if (packet.tick <= latest.tick) return
      const state = decodeDelta(packet, references.get(packet.base), rules)
      if (!state) { base = -1; return }
      packet = { ...packet, type:'state', state }
    }
    if (packet.type !== 'state') return
    if (packet.state.phase === 'finished' && !transport.reliable) {
      transport.send({ type: 'finished', tick: packet.state.tick })
    }
    if (packet.state.tick <= latest.tick) return
    const authority = packet.state.players.find(p => p.id === packet.id)
    if (!authority) return
    if (resumable && packet.ticket) hello.ticket = packet.ticket
    seq = Math.max(seq, authority.ack)
    id = packet.id
    latest = packet.state
    if (compact) {
      base = latest.tick
      references.set(base,latest)
      while (references.size > 64) references.delete(references.keys().next().value)
    }
    history.push(latest)
    displayTick = Math.max(displayTick, latest.tick - delay)
    eventTick = Math.max(eventTick, latest.tick - eventDelay)
    while (history.length > 2 && history[1].tick <= displayTick) history.shift()
    const prior = self
    self = { ...authority }
    pending = latest.phase === 'finished' ? [] : pending.filter(i => i.seq > self.ack)
    if (latest.phase !== 'finished') {
      let tick = latest.tick
      for (const input of pending) predict(world, rules, self, input, ++tick, latest.players)
    }
    if (prior && continuous(prior,self) && latest.phase === 'playing') {
      offsetX += prior.x - self.x
      offsetZ += prior.z - self.z
      if (offsetX*offsetX + offsetZ*offsetZ <= .55**2) return
    }
    offsetX = offsetZ = 0
  }
  function step(raw = {}) {
    if (closed || latest.phase === 'finished') return
    if (id == null) {
      if (++joinTicks % Math.ceil(rules.tickRate / 2) === 0) transport.send(hello)
      return
    }
    const view = Math.max(history[0].tick, Math.round(displayTick))
    displayTick = Math.min(displayTick + 1, latest.tick)
    eventTick = Math.min(eventTick + 1, latest.tick)
    const input = sanitizeInput({ ...raw, seq: ++seq })
    if (!input) return
    pending.push(input)
    if (pending.length > rules.tickRate * 2) pending.shift()
    predict(world, rules, self, input, latest.tick + pending.length, latest.players)
    offsetX *= decay
    offsetZ *= decay
    const packet = { type: 'input', input }
    if (scene) packet.scene = scene.have()
    if (compact) packet.base = base
    if ((input.fire || input.special) && rules.maxRewindMs) {
      packet.seen = latest.tick
      packet.view = view
    }
    transport.send(scene && compact ? encodeInput(packet) : packet)
  }
  function state(options) {
    const smooth = options?.smooth === true
    const phase = error ? 'error' : closed ? 'closed' : latest.phase
    const current = { ...latest, id, phase, error, pending: pending.length }
    let a = latest, b = latest
    if (phase === 'playing' && delay > 0) {
      const end = history.findIndex(entry => entry.tick >= displayTick)
      if (end >= 0) {
        b = history[end]
        a = history[Math.max(0, end - 1)]
      }
    }
    const alpha = a.tick === b.tick ? 1 : (displayTick - a.tick) / (b.tick - a.tick)
    const remotes = interpolate(a.players, b.players, alpha, continuous)
    // Keep the roster and status on the same tick.
    // Only borrow a delayed pose if it belongs to the same uninterrupted life.
    current.players = latest.players.map(p => {
      if (p.id === id) {
        // Acknowledgements refer to this server pose, before prediction
        // and presentation smoothing. The pending count can be truncated
        // or skip input numbers, so keep the actual sequence for pairing.
        if (options?.authority) current.authority = {
          tick:latest.tick, player:{ ...p }, inputSeq:pending.at(-1)?.seq ?? p.ack
        }
        const copy = { ...self }
        if (smooth && phase === 'playing' && Math.abs(offsetX) + Math.abs(offsetZ) > .001) {
          const x = self.x + offsetX, z = self.z + offsetZ
          if (world.canStand(x, z, self.y)) Object.assign(copy, { x, y:world.floor(x,z), z })
        }
        return copy
      }
      const pose = remotes.find(q => q.id === p.id)
      if (!pose || !continuous(pose,p)) return { ...p }
      return { ...p, x: pose.x, y: pose.y, z: pose.z }
    })
    present?.(current, latest, eventTick, rules)
    return current
  }
  function close() {
    ended = true
    if (closed) return
    if (resumable && id !== null) transport.send({ type: 'leave' })
    closed = true
    transport.close()
  }
  function attach(channel) {
    transport = channel
    channel.onMessage(packet => { if (transport === channel) receive(packet) })
    channel.onClose(() => { if (transport === channel) closed = true })
    channel.send({ ...hello })
  }
  function reconnect(channel) {
    if (!resumable || !closed || ended) throw Error('This client cannot resume')
    id = self = null
    offsetX = offsetZ = 0
    pending.length = history.length = 0
    references.clear()
    base = -1
    displayTick = -Infinity
    eventTick = -Infinity
    latest = empty()
    joinTicks = 0
    closed = false
    attach(channel)
  }
  attach(transport)
  return { step, state, close, reconnect }
}
