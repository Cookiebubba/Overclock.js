// Both transports exchange JSON-compatible objects and close exactly once.
export function createWebSocketTransport(url, { onBytes } = {}) {
  const socket = new WebSocket(url)
  const encoder = onBytes && new TextEncoder()
  function write(data) {
    socket.send(data)
    onBytes?.(encoder.encode(data).length, 0)
  }
  let receive = () => {}, onEnd = () => {}
  const pending = []
  socket.onopen = () => {
    for (const data of pending) write(data)
    pending.length = 0
  }
  socket.onmessage = event => {
    onBytes?.(0, encoder.encode(event.data).length)
    let packet
    try { packet = JSON.parse(event.data) } catch { socket.close(); return }
    receive(packet)
  }
  socket.onclose = () => onEnd()
  return {
    reliable: true,
    send(packet) {
      const data = JSON.stringify(packet)
      if (socket.readyState === WebSocket.OPEN) write(data)
      else if (socket.readyState === WebSocket.CONNECTING && pending.length < 16) pending.push(data)
    },
    onMessage(fn) { receive = fn },
    onClose(fn) { onEnd = fn },
    close() { socket.close() }
  }
}

// Discrete-event, duplex link. Clock and PRNG are local to each pair. Even at
// zero delay, advance(0) is explicit so callbacks never re-enter the simulation.
export function createLink({ delayMs = 0, jitterMs = 0, loss = 0, seed = 1 } = {}) {
  let now = 0, closed = false
  const queue = [], receive = [], onEnd = []
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  const stats = { sent: 0, dropped: 0, upBytes: 0, downBytes: 0 }
  const encoder = new TextEncoder()
  function endpoint(side) {
    return {
      send(packet) {
        if (closed) return
        const data = JSON.stringify(packet)
        stats.sent++
        stats[side ? 'downBytes' : 'upBytes'] += encoder.encode(data).byteLength
        if (random() < loss) { stats.dropped++; return }
        const time = now + Math.max(0, delayMs + jitterMs * (2 * random() - 1))
        queue.push({ time, data, target: 1 - side })
        queue.sort((a, b) => a.time - b.time)
      },
      onMessage(fn) { receive[side] = fn },
      onClose(fn) { onEnd[side] = fn },
      close() {
        if (closed) return
        closed = true
        queue.length = 0
        for (const fn of onEnd) fn?.()
      }
    }
  }
  function advance(ms) {
    const until = now + ms
    while (queue.length && queue[0].time <= until) {
      const event = queue.shift()
      now = event.time
      receive[event.target]?.(JSON.parse(event.data))
    }
    now = until
  }
  return { client: endpoint(0), server: endpoint(1), advance, stats }
}
