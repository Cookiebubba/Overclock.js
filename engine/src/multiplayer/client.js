import { createClient } from './net/client.js'
import { createMovementWorld } from './net/world.js'
import { networkRules } from './net/config.js'
import { createWebSocketTransport } from './net/transport.js'
import { dayCycle } from '../lighting/day-cycle.js'
import { roomClock } from './clock.js'
import { checkpointReader } from './checkpoints.js'

// Pass this clock to createWorld and water. Bind to the finished world
// before the first step. The clock stays fixed throughout a rendered frame.
export function worldClock(day = {}, apply = () => {}) {
  const cycle = dayCycle(apply, { hour:12, ...day })
  let time = 0
  return {
    clock: () => ({ time, hour:cycle.state.hour }),
    seconds: () => time,
    set(state) { cycle.setState(state) },
    at(t) { time = t; cycle.at(t) }
  }
}

function decode(text) {
  const data = atob(text)
  const bytes = new Uint8Array(data.length)
  for (let i=0;i<data.length;i++) bytes[i] = data.charCodeAt(i)
  return bytes
}

// Input and rendering may run at different rates. Call frame(input) once
// before drawing, including frames with no movement. No private game loop.
export function joinWorld({
  world = {}, clock = worldClock(), physics, follow = {}, states = {}, map, manifest, rules:settings,
  room, connect = createClient, url, onBytes, predict,
  transport = () => createWebSocketTransport(url ?? (location.protocol === 'https:' ? 'wss://' : 'ws://')+location.host+'/play',{ onBytes }),
  now = () => performance.now(), interpolationMs = 100
}) {
  const rules = networkRules(settings)
  const { tickRate:rate } = rules
  const time = roomClock(rate, now)
  const saved = checkpointReader(states, decode)
  const net = physics?.follow({ now, ...follow })
  let sky = 0, nextAck = 0, lastFrame = now(), steps = 0, retry = null, shared
  const scene = {
    receive(tick, data) {
      if (tick > time.tick) shared = data.shared
      time.receive(tick, data.echo, data.end)
      if (data.sky && data.sky[0] > sky) {
        const [revision, day, weather] = data.sky
        clock.set(day)
        if (weather) world.weather.setState(weather)
        sky = revision
      }
      if (data.water) world.water.receive(data.water)
      if (data.body) net.receive(decode(data.body))
      if (data.saved) saved.receive(data.saved)
      if (data.edits) saved.changes(data.edits)
    },
    have() {
      if (now() < nextAck) return
      nextAck = now() + 1000 / rules.snapshotRate - 1
      const ack = [sky, world.water?.have, net?.have, Math.round(now())]
      if (saved.ack) ack.push(saved.ack)
      return ack
    }
  }
  const client = connect({ world:createMovementWorld(map, manifest), rules, room,
    transport:transport(), compact:true, resumable:true, scene, interpolationMs })
  let stopped = false, predictedTick = -1
  function frame(input) {
    const at = now(), dt = Math.max(0, (at-lastFrame)/1000)
    lastFrame = at
    steps = Math.min(steps + dt * rate, 6)
    while (steps >= 1 - 1e-8) { client.step(input); steps-- }
    const state = client.state({ smooth:true, authority:!!predict })
    if (!stopped && state.phase === 'closed') {
      retry ??= at + 750
      if (at >= retry) client.reconnect(transport())
    } else retry = null
    clock.at(time.time)
    saved.advance(clock.seconds())
    // Local interactions can enqueue body commands before the next physics
    // step. The follower records and replays those commands on correction.
    // Multiple renders can target the same tick, especially with a worker.
    if (predict && net?.here && follow.ahead !== false && (state.phase === 'playing' || state.phase === 'waiting') &&
        net.next > predictedTick) {
      predictedTick = net.next
      const player = state.players.find(p => p.id === state.id)
      if (player && !player.offline) predict({ player, input, tick:predictedTick, physics, shared,
        authority:state.authority, sceneTick:time.tick })
    }
    if (state.phase !== 'finished') physics?.update(dt)
    return state
  }
  return {
    frame, net, time, clock,
    get shared() { return shared },
    state:client.state,
    close() {
      stopped = true
      client.close()
      net?.stop()
    }
  }
}
