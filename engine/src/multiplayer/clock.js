// Estimate the room's simulation time from a round trip. Subtract time
// spent waiting for the next snapshot. The server reads input between
// ticks and stamps it with the preceding tick, hence the half-tick centre.
export function roomClock(rate, now) {
  let latest = -1, offset = 0, last = 0, ended = false
  const samples = []
  const ms = 1000 / rate
  return {
    receive(tick, echo, end) {
      if (tick <= latest || ended) return
      const local = now()
      if (latest < 0) offset = tick * ms - local
      latest = tick
      ended = !!end
      if (!echo) return
      const [sent, received] = echo
      const rtt = local - sent - (tick - received - .5) * ms
      const estimate = tick * ms - local + Math.max(0, rtt) / 2
      samples.push({ rtt, estimate })
      if (samples.length > 24) samples.shift()
      const best = samples.reduce((a,b) => a.rtt < b.rtt ? a : b)
      const error = best.estimate - offset
      offset += Math.abs(error) > 100 || samples.length === 1 ? error : .12 * error
    },
    get tick() { return latest },
    get time() {
      if (latest < 0) return 0
      if (ended) return latest / rate
      // Brief packet gaps keep moving. Bound speculation on disconnect.
      last = Math.max(last, Math.min(now() + offset, latest * ms + 250))
      return last / 1000
    }
  }
}
