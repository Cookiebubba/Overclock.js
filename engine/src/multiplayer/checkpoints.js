// Infrequent authoritative states. Snapshot once per edit (and on late
// join), then let each machine advance the simulation on its shared clock.
// Keep a single partial transfer and at most one later state per name.
// Small timed edits run alongside that transfer. Each batch names the
// checkpoint it builds on, so a stale retry cannot undo a newer restore.
// Control and pose traffic never waits for a whole volume to be sent.
const PART = 2048
const WINDOW = 16
const RETRY = 5 // snapshots, normally 250 ms
const EDIT_BYTES = 2048
const MAX = 8 * 1024 * 1024

export function checkpointQueue() {
  let serial = 0, current = null
  let sequence = 0, batch = null
  const pending = new Map(), bases = new Map(), edits = new Map()
  return {
    queue(name, data) {
      pending.set(name, data)
      edits.delete(name)
      if (batch?.name === name) batch = null
    },
    // A false result asks the host to replace the backlog by one snapshot.
    edit(name, event, bytes) {
      const list = edits.get(name) ?? { bytes:0, events:[] }
      if (list.bytes+bytes > EDIT_BYTES) return false
      edits.set(name,list)
      list.bytes += bytes
      list.events.push(event)
      return true
    },
    changes() {
      if (!batch) for (const [name,list] of edits) {
        if (!bases.has(name) || pending.has(name) || current?.name === name) continue
        edits.delete(name)
        batch = { name, packet:[++sequence,bases.get(name),name,list.events] }
        break
      }
      return batch?.packet
    },
    next() {
      if (!current && pending.size) {
        const [name, data] = pending.entries().next().value
        pending.delete(name)
        current = { name, data, count:Math.max(1,Math.ceil(data.length/PART)),
          first:0, next:0, round:0, sent:new Map() }
        serial++
      }
      if (!current) return
      // One part per snapshot. The sender can fill a window before any
      // receipt returns. Only missing parts are eligible for retransmission.
      const { name, data, count, sent } = current
      current.round++
      let part
      for (const [n,when] of sent) {
        if (current.round-when >= RETRY) { part = n; break }
      }
      if (part === undefined) {
        if (current.next >= count || current.next >= current.first+WINDOW) return
        part = current.next++
      }
      sent.set(part,current.round)
      return [serial, part, name, (part+1)*PART >= data.length, data.slice(part*PART,(part+1)*PART)]
    },
    have(ack) {
      if (!Array.isArray(ack)) return
      const through = ack[1]
      if (current && ack[0] === serial && Number.isInteger(through) &&
          through >= current.first-1 && through < current.next) {
        const mask = Number.isInteger(ack[4]) ? ack[4] & ~1 : 0
        for (const part of current.sent.keys()) {
          if (part <= through || (mask >>> (part-through-1) & 1)) current.sent.delete(part)
        }
        current.first = through+1
        if (current.first === current.count) {
          bases.set(current.name,serial)
          current = null
        }
      }
      if (batch && ack[2] === batch.packet[0]) {
        const { name } = batch
        batch = null
        if (ack[3] === 1) return name
      }
    }
  }
}

export function snapshot(target) {
  const data = target.getState()
  if (!(data instanceof ArrayBuffer) || data.byteLength > MAX) throw RangeError('Expected up to 8 MiB of state')
  return Buffer.from(data).toString('base64')
}

export function checkpointReader(targets, decode) {
  let ack, parts = [], end = -1, mask = 0, last = 0, repair = false
  const ready = new Map()
  return {
    get ack() {
      if (mask) return [...ack,last,repair ? 1 : 0,mask]
      if (!last) return ack
      return repair ? [...ack,last,1] : [...ack,last]
    },
    changes([sequence, base, name, events]) {
      if (sequence <= last || ready.get(name) !== base) return
      last = sequence
      repair = false
      for (const event of events) {
        if (targets[name].apply(event) === false) {
          // This effect no longer holds history back to the event.
          // Ask for a fresh state and stop advancing it in the meantime.
          ready.delete(name)
          repair = true
          break
        }
      }
    },
    receive([serial, part, name, final, text]) {
      if (ack && (serial < ack[0] || (serial === ack[0] && part <= ack[1]))) return
      if (!Object.hasOwn(targets,name)) throw Error('Missing shared state '+name)
      if (!ack || serial > ack[0]) {
        ack = [serial,-1]
        parts = []
        end = -1
        mask = 0
      }
      if (part > ack[1]+WINDOW || parts[part] !== undefined) return
      parts[part] = text
      if (final) end = part
      // Low bit is the next missing part. Above it are parts received
      // out of order. A final part alone never makes a transfer complete.
      mask |= 1 << (part-ack[1]-1)
      let through = ack[1]
      while (mask & 1) { through++; mask >>>= 1 }
      ack = [serial,through]
      if (end >= 0 && through === end) {
        targets[name].setState(decode(parts.join('')).buffer)
        ready.set(name,serial)
        parts = []
      }
    },
    advance(time) {
      for (const name of ready.keys()) targets[name].step?.(time)
    }
  }
}

// Character crowds advance from a timestamped set of authoritative members.
// Pass the local camera for culling and near rigs. The room advances this
// target on its clock, so do not call crowd.update a second time each frame.
export function crowdState(crowd, { camera, view } = {}) {
  if (!crowd.time) {
    let at = 0
    const encoder = new TextEncoder(), decoder = new TextDecoder()
    return {
      getState() {
        return encoder.encode(JSON.stringify({ at, members:crowd.state() })).buffer
      },
      setState(data) {
        const saved = JSON.parse(decoder.decode(data))
        if (!Number.isFinite(saved.at) || saved.at < 0 || !Array.isArray(saved.members))
          throw Error('Invalid character crowd state')
        crowd.apply(saved.members)
        at = saved.at
      },
      step(time) {
        if (time < at) return
        crowd.update(time-at, camera, view)
        at = time
      }
    }
  }
  // A baked batch has a shared shader clock and typed placement arrays.
  let origin = crowd.time.value
  return {
    getState() {
      const { count, matrices, anims } = crowd.state()
      const out = new ArrayBuffer(8+count*80)
      new Float64Array(out,0,1)[0] = origin
      const values = new Float32Array(out,8)
      values.set(matrices)
      values.set(anims,count*16)
      return out
    },
    setState(data) {
      const count = (data.byteLength-8)/80
      const time = new Float64Array(data,0,1)[0]
      const values = new Float32Array(data,8)
      crowd.apply({ time, count, matrices:values.subarray(0,count*16), anims:values.subarray(count*16) })
      origin = time
    },
    step(time) { crowd.time.value = origin + time }
  }
}
