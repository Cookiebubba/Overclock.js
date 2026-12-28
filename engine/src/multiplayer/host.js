// Server entry point. A game supplies the same water description and level
// builder to every machine. Live changes are made here, never by a peer.
import { dayCycle } from '../lighting/day-cycle.js'
import { cloudRequest } from '../clouds/weather-state.js'
import { sharedWater } from '../water/shared.js'
import { createSim } from '../physics/sim.js'
import { createShare } from '../physics/share.js'
import { checkpointQueue, snapshot } from './checkpoints.js'

export function hostWorld({ day = {}, cloudlayer, water, physics, setup, update, dispose } = {}) {
  return async ({ name, rules, sim, world }) => {
    const rate = rules.tickRate
    const cycle = dayCycle(() => {}, { hour:12, playing:true, rate:1/120, ...day })
    cycle.at(0)
    let anchor = cycle.getState(), revision = 1, urgent = false
    const weather = cloudlayer && cloudRequest(cloudlayer)?.weather
    let changes = weather?.changes
    const sea = water && await sharedWater(water)
    const bodies = physics && await createSim({ ...physics.settings, rate })
    let level
    try { level = await physics?.build(bodies) }
    catch (error) { bodies.dispose(); throw error }
    const share = bodies && createShare(bodies, { known:physics.known,
      repeatUntilAck:physics.repeatUntilAck && (ref => physics.repeatUntilAck(ref,level))
    })
    const seats = new Map()
    const effects = new Map()
    const room = {
      name, sim, world, rate, weather, water:sea, physics:bodies, level,
      get time() { return sim.tick / rate },
      get hour() { return cycle.state.hour },
      // Report abrupt motion after this physics step without waiting for
      // the next roster snapshot. Multiple requests in one tick coalesce.
      flushPhysics() { urgent = true },
      share(key, target) {
        if (typeof key !== 'string' || !key.length || key.length > 48 || effects.has(key))
          throw RangeError('Use a unique shared state name up to 48 characters')
        effects.set(key, target)
        room.publish(key)
        return target
      },
      publish(key) {
        if (!effects.has(key)) throw RangeError('Unknown shared state '+key)
        if (!seats.size) return
        const data = snapshot(effects.get(key))
        for (const seat of seats.values()) seat.states.queue(key,data)
      },
      // Games decide edits here. Both machines apply the same plain data,
      // even if the caller reuses a position array on the next tick.
      edit(key, event) {
        const target = effects.get(key)
        if (!target?.apply) throw RangeError('Expected a shared state with apply: '+key)
        if (!Number.isSafeInteger(event?.id)) throw TypeError('A timed edit needs an integer id')
        const text = JSON.stringify({ time:room.time, ...event })
        const change = JSON.parse(text)
        if (!Number.isSafeInteger(change.tick) && !Number.isFinite(change.time))
          throw TypeError('A timed edit needs a tick or time')
        if (target.apply(change) === false) return room.publish(key)
        const bytes = Buffer.byteLength(text)+1
        let full
        for (const { states } of seats.values()) {
          if (!states.edit(key,change,bytes)) states.queue(key,full ??= snapshot(target))
        }
      },
      setDay(values) {
        cycle.set(values)
        anchor = cycle.getState()
        revision++
      }
    }
    function close() {
      try { dispose?.(room) }
      finally {
        share?.dispose()
        bodies?.dispose()
        seats.clear()
      }
    }
    try { await setup?.(room) }
    catch (error) { close(); throw error }
    return Object.assign(room, {
      add(id) {
        const states = checkpointQueue()
        for (const [key,target] of effects) states.queue(key,snapshot(target))
        seats.set(id, { revision:0, states })
        share?.add(id)
      },
      remove(id) {
        seats.delete(id)
        share?.remove(id)
      },
      step() {
        cycle.at(room.time)
        update?.(room)
        for (const target of effects.values()) target.step?.(room.time)
        if (bodies) {
          bodies.step()
          share.note()
        }
        const flush = urgent
        urgent = false
        return flush
      },
      have(id, ack) {
        if (!Array.isArray(ack)) return
        const [version, waterAt, seen, sent, saved] = ack
        const seat = seats.get(id)
        const repair = seat.states.have(saved)
        if (repair) seat.states.queue(repair,snapshot(effects.get(repair)))
        if (version === revision) seat.revision = version
        if (Number.isSafeInteger(waterAt) && waterAt >= 0 && waterAt <= sea?.have) seat.water = waterAt
        else if (waterAt === null) seat.water = undefined
        // A recovering physics worker adds its generation to the receipt.
        if (Array.isArray(seen) && (seen.length === 3 || seen.length === 4)) share?.have(id, seen)
        if (Number.isSafeInteger(sent)) seat.echo = [sent, sim.tick]
      },
      news(id, state, early = false) {
        const seat = seats.get(id)
        const packet = { shared:room.shared }
        if (share) {
          const { x, y, z } = state.players.find(p => p.id === id)
          const bytes = share.news(id, { near:[x,y,z], most:seat.started ? physics.budget ?? 600 : 4096 })
          packet.body = Buffer.from(bytes).toString('base64')
          seat.started = true
        }
        if (early) return packet
        packet.saved = seat.states.next()
        packet.edits = seat.states.changes()
        if (changes !== weather?.changes) {
          changes = weather.changes
          revision++
        }
        if (seat.revision !== revision) packet.sky = [revision, anchor, weather?.getState()]
        const waterNews = sea?.news(seat.water)
        if (waterNews) packet.water = waterNews
        if (seat.echo) {
          packet.echo = seat.echo
          seat.echo = null
        }
        if (state.phase === 'finished') packet.end = true
        return packet
      },
      dispose:close
    })
  }
}
