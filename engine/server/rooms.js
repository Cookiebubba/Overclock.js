import { networkRules, protocolVersion } from '../src/multiplayer/net/config.js'
import { createSimulation } from '../src/multiplayer/net/simulation.js'
import { createMovementWorld } from '../src/multiplayer/net/world.js'
import { randomBytes } from 'node:crypto'
import { snapshotStream } from './snapshots.js'
import { codec as movementCodec, decodeInput } from '../src/multiplayer/net/codec.js'

// One authority for both the real loopback socket and deterministic tests.
// Each connection owns one player. Room names are local and case sensitive.
// Supply worldForRoom(name) for independent collision and navigation state.
// A supplied world object is deliberately shared across all rooms.
export function createRooms({
  world, worldForRoom = () => world ?? createMovementWorld(), rules:options, createScene, onInput,
  simulation = createSimulation, codec = movementCodec, stream = snapshotStream,
  seats, admit = (room,id) => room.sim.add(id), denied = 'room full'
} = {}) {
  const rules = networkRules(options)
  const rooms = new Map()
  const peers = new Set()
  let serial = 0, tick = 0
  const maxAge = Math.floor((rules.maxRewindMs ?? 0) * rules.tickRate / 1000)
  const grace = Math.ceil((rules.reconnectSeconds ?? 0) * rules.tickRate)
  const interpolationCap = Math.ceil(rules.tickRate * .1)
  const burst = Math.max(8, Math.ceil(rules.tickRate / 4))
  function release(room) {
    if (rooms.get(room.name) !== room) return
    rooms.delete(room.name)
    try { room.scene?.dispose() }
    catch (error) { console.error('Scene disposal failed', room.name, error) }
  }
  // Detach first so that a delayed socket close cannot reserve a seat in
  // a failed room or interfere with its replacement. Let the rejection
  // travel before the normal unjoined-socket timeout.
  function failed(room, error) {
    if (rooms.get(room.name) !== room) return
    console.error('Scene failed', room.name, error)
    for (const peer of room.clients) {
      peer.room = null
      peer.rejected = true
      peer.joined = tick
      peer.transport.send({ type:'error', version:protocolVersion, reason:'scene unavailable' })
    }
    release(room)
  }
  // One asynchronous level load per room. Hold tick zero until the level is
  // built. A load can finish after the last socket (or the host) went away.
  async function load(room) {
    try {
      const scene = await createScene({ name: room.name, sim: room.sim, rules, world:room.world })
      if (rooms.get(room.name) !== room) return scene.dispose()
      room.scene = scene
      room.loading = false
      const state = room.sim.snapshot()
      for (const peer of room.clients) enter(peer, state)
    } catch (error) {
      failed(room, error)
    }
  }
  function enter(peer, state) {
    if (peer.scene && !peer.resumed) peer.room.scene.add(peer.id)
    publish(peer, state)
  }
  function remove(room, seat) {
    if (seat.scene) {
      try { room.scene?.remove(seat.id) }
      catch (error) { failed(room,error); return false }
    }
    room.sim.remove(seat.id)
    return true
  }
  function publishScene(peer, state, early = false) {
    // Separate from player delta bases and their bandwidth allowance. A
    // deferred roster must never block a physics repair or a level change.
    if (peer.scene) {
      const data = peer.room.scene.news(peer.id, state, early)
      peer.transport.send({ type: 'scene', version: protocolVersion, tick: state.tick, data })
    }
  }
  function publish(peer, state) {
    publishScene(peer, state)
    const packet = { type: 'state', version: protocolVersion, id: peer.id, state }
    if (peer.ticket && !peer.confirmed) packet.ticket = peer.ticket
    if (peer.stream) {
      if (!peer.stream.send(packet, state)) return
    } else peer.transport.send(packet)
    if (maxAge) {
      peer.sent.push(state.tick)
      while (peer.sent[0] < state.tick - maxAge) peer.sent.shift()
    }
  }
  function broadcast(room, state, mode) {
    // Snapshot construction and serialization run game code too. A bad
    // scene must not take down the simulation timer for all other rooms.
    try {
      for (const peer of room.clients) {
        if (mode === 'retry' && (peer.transport.reliable || peer.acknowledged)) continue
        if (mode === 'early') publishScene(peer,state,true)
        else publish(peer,state)
      }
    } catch (error) { failed(room,error) }
  }
  function rewind(peer, packet) {
    const { view, seen } = packet
    const now = peer.room.sim.tick
    if (!maxAge || !(packet.input?.fire || packet.input?.special) || !Number.isSafeInteger(view) || view < 0 ||
        view > seen || seen < peer.lastSeen || !peer.sent.includes(seen)) return 0
    peer.lastSeen = seen
    // Only grant the elapsed time since an actual snapshot, plus a capped
    // interpolation allowance. Stale messages get the same hard age limit.
    return Math.min(maxAge, now - seen + interpolationCap, now - view)
  }
  function connect(transport) {
    const peer = { transport, joined: tick, messages: 0, sent: [], lastSeen: -1, credit: burst }
    peers.add(peer)
    function reject(reason) {
      peer.rejected = true
      transport.send({ type: 'error', version: protocolVersion, reason })
    }
    transport.onMessage(packet => {
      if (peer.rejected) return
      if (++peer.messages > 32) return transport.close()
      if (peer.scene && peer.stream && Array.isArray(packet)) packet = decodeInput(packet)
      if (!peer.room) {
        if (packet?.type !== 'join' || packet.version !== protocolVersion) return reject('protocol')
        if (typeof packet.room !== 'string' || !/^[a-zA-Z0-9_-]{1,32}$/.test(packet.room)) return reject('room')
        peer.scene = packet.scene === 1
        if (packet.scene !== undefined && (!peer.scene || !createScene)) return reject('scene protocol')
        let room = rooms.get(packet.room)
        const fresh = !room
        if (!room) {
          if (packet.ticket !== undefined) return reject('session expired')
          try {
            const movement = worldForRoom(packet.room)
            room = { name: packet.room, world:movement, clients:new Set(), reserved:new Map(), credit:0 }
            room.sim = simulation({ world:movement, rules, onInput:event => onInput?.(event,room.scene) })
            if (seats) room.bots = seats(room.sim)
          } catch (error) {
            console.error('Room setup failed',packet.room,error)
            return reject('scene unavailable')
          }
        }
        if (packet.ticket !== undefined) {
          const seat = room.reserved.get(packet.ticket)
          if (!seat || seat.until <= tick || seat.scene !== peer.scene) return reject('session expired')
          room.reserved.delete(packet.ticket)
          peer.resumed = true
          peer.id = seat.id
          room.sim.suspend(peer.id, false)
        } else {
          peer.id = 'w' + (++serial)
          if (room.sim.phase === 'finished') return reject('finished')
          if (!admit(room,peer.id,packet)) return reject(denied)
          room.bots?.fill()
        }
        if (packet.resumable === true && grace) peer.ticket = randomBytes(24).toString('base64url')
        if (packet.codec === codec) peer.stream = stream(peer,rules)
        rooms.set(room.name, room)
        peer.room = room
        room.clients.add(peer)
        if (fresh && createScene) {
          room.loading = true
          load(room)
        } else if (!room.loading) {
          try { enter(peer, room.final || room.sim.snapshot()) }
          catch (error) { failed(room, error) }
        }
      } else if (packet?.type === 'leave') {
        peer.ticket = null
        peer.transport.close()
      } else if (packet?.type === 'finished' && peer.room.sim.phase === 'finished' && packet.tick === peer.room.sim.tick) {
        peer.acknowledged = true
      } else if (packet?.type === 'input') {
        // Admit short bursts after timer jitter, then limit sustained floods.
        // Movement still advances at most once per authoritative tick.
        if (peer.credit < 1 || peer.room.loading) return
        peer.credit--
        peer.confirmed = true
        peer.stream?.acknowledge(packet.base)
        if (peer.scene && packet.scene) {
          // An acknowledgement can request a new game checkpoint.
          try { peer.room.scene.have(peer.id, packet.scene) }
          catch (error) { return failed(peer.room,error) }
        }
        peer.room.sim.input(peer.id, packet.input, rewind(peer, packet))
      }
    })
    transport.onClose(() => {
      peers.delete(peer)
      const room = peer.room
      if (!room) return
      if (peer.ticket && !room.loading) {
        room.sim.suspend(peer.id)
        room.reserved.set(peer.ticket, { id:peer.id, scene:peer.scene, until:tick + grace })
      } else {
        if (!remove(room,peer)) return
        if (room.clients.size > 1) room.bots?.fill()
      }
      room.clients.delete(peer)
      if (!room.clients.size && !room.reserved.size) release(room)
    })
  }
  function step() {
    tick++
    for (const peer of peers) {
      peer.messages = 0
      peer.credit = Math.min(burst, peer.credit + 1.25)
      if (!peer.room && tick - peer.joined > rules.tickRate * 5) peer.transport.close()
    }
    roomsLoop: for (const room of rooms.values()) {
      if (room.loading) continue
      for (const [ticket, seat] of room.reserved) {
        if (seat.until > tick) continue
        room.reserved.delete(ticket)
        if (!remove(room,seat)) continue roomsLoop
        if (room.clients.size) room.bots?.fill()
      }
      if (!room.clients.size && !room.reserved.size) {
        release(room)
        continue
      }
      if (room.final) {
        // Reliable sockets get exactly one final snapshot. For unreliable
        // transports retry at most eight times at 250ms intervals.
        if (!room.retries || tick < room.retryAt) continue
        room.retries--
        room.retryAt += Math.ceil(rules.tickRate / 4)
        broadcast(room,room.final,'retry')
        continue
      }
      let urgent
      try {
        room.bots?.step()
        room.sim.step()
        urgent = room.scene?.step()
      }
      catch (error) { failed(room, error); continue }
      // Accumulated credit handles non-divisor rates such as 64/20.
      room.credit += rules.snapshotRate
      if (room.credit < rules.tickRate && room.sim.phase !== 'finished') {
        if (urgent === true) broadcast(room,room.sim.snapshot(),'early')
        continue
      }
      room.credit %= rules.tickRate
      const state = room.sim.snapshot()
      if (state.phase === 'finished') {
        room.final = state
        room.retries = 8
        room.retryAt = tick + Math.ceil(rules.tickRate / 4)
      }
      broadcast(room,state)
    }
  }
  function close() {
    for (const peer of peers) peer.transport.close()
    for (const room of rooms.values()) release(room)
  }
  return { rooms, connect, step, close }
}
