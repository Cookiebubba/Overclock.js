// Path-following agents: corridor following on the nav mesh, sampled local
// avoidance (time to collision plus personal space), stuck detection with
// re-path. Output is only a movement intent {x, z}; the caller sends it
// through the normal input path, so the simulation still applies speed caps,
// walls and movement restrictions. Deterministic: no clocks, no Math.random.
const DEG = Math.PI / 180
const ANGLES = [0, -25, 25, -50, 50, -80, 80, -115, 115, 180].map(a => a * DEG)

export function createAgents(nav, options = {}) {
  const {
    tickRate = 60, speed = 5.6, radius = 0.32, arrive = 0.6,
    active = p => p.hp !== 0 && !p.offline, paused = () => false,
    corner = 0.45, offCorridor = 2.2, stuckTicks = 90, stuckMove = 0.75,
    hardStuckTicks = 600, replanTicks = 90, probe = 0.7
  } = options
  const { query, world } = nav
  const agents = new Map(), seen = new Map()
  const stats = { plans: 0, repaths: 0, reasons: {}, stuckEvents: 0, hardStuck: 0, unreachable: 0, stuckAt: [] }
  const half = { x: 1.5, y: 2.5, z: 1.5 }

  function state(id) {
    if (!agents.has(id)) agents.set(id, { id, goal: null, path: [], i: 0, planned: null, planTick: -1e9,
      trail: [], best: Infinity, bestTick: 0, wiggle: 0, wiggleDir: 1, events: 0, hard: 0, complete: true })
    return agents.get(id)
  }
  function plan(a, self, tick, reason) {
    const r = nav.findPath(self, a.goal)
    stats.plans++
    if (reason !== 'new') stats.repaths++
    stats.reasons[reason] = (stats.reasons[reason] ?? 0) + 1
    a.path = r.points; a.i = Math.min(1, r.points.length - 1); a.complete = r.complete
    a.anchor = { x: self.x, y: self.y, z: self.z }
    a.planned = { x: a.goal.x, z: a.goal.z }; a.planTick = tick
    if (!r.ok || !r.complete) stats.unreachable++
  }
  // Set a goal ({x, z}) or null. `moving` goals (a chased player) re-plan
  // when they drift; static goals keep their corridor.
  function setGoal(id, goal, { moving = false } = {}) {
    const a = state(id)
    if (!goal) { a.goal = null; a.path = []; return }
    if (a.goal && Math.hypot(a.goal.x - goal.x, a.goal.z - goal.z) < 1e-6) return
    const fresh = !a.goal || !a.moving
    a.goal = { x: goal.x, z: goal.z }; a.moving = moving
    if (fresh && !moving) { a.path = []; a.best = Infinity; a.trail.length = 0 }
  }
  // Server-truth check of a straight walk (floor steps, water, colliders with
  // a margin over the body radius) before skipping a corner. Nav raycasts
  // alone can slip past a post between two polygons.
  const hit = nav.input?.hit
  function walkable(from, to, limit = 8) {
    const d = Math.hypot(to.x - from.x, to.z - from.z)
    if (d > limit) return false
    const n = Math.ceil(d / 0.3)
    let py = world.floor(from.x, from.z)
    for (let k = 1; k <= n; k++) {
      const x = from.x + (to.x - from.x) * k / n, z = from.z + (to.z - from.z) * k / n
      const y = world.floor(x, z)
      if (!Number.isFinite(y) || Math.abs(y - py) > 0.36 || world.water?.(x, z, y)) return false
      if (hit && hit(x, z, y, radius + 0.1) >= 0) return false
      py = y
    }
    return true
  }
  // Height the corridor expects at p, between the anchor and the next corner.
  function levelAt(p, a, b) {
    const ux = b.x - a.x, uz = b.z - a.z, l2 = ux * ux + uz * uz
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * ux + (p.z - a.z) * uz) / l2)) : 0
    return a.y + ((b.y ?? a.y) - a.y) * t
  }
  function segmentDistance(p, a, b) {
    const ux = b.x - a.x, uz = b.z - a.z, l2 = ux * ux + uz * uz
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * ux + (p.z - a.z) * uz) / l2)) : 0
    return Math.hypot(p.x - a.x - ux * t, p.z - a.z - uz * t)
  }

  // One tick for one agent: returns {x, z} (unit or zero) and status.
  function steer(id, self, players, tick) {
    const a = state(id)
    const prev = seen.get(id)
    if (!a.goal || !self || !active(self)) return { x: 0, z: 0, status: 'idle' }
    const held = paused(self,tick) || (prev && !prev.active)
    const remaining = Math.hypot(a.goal.x - self.x, a.goal.z - self.z)
    // Arrived, or close and the goal is already taken by someone standing on it.
    const crowded = remaining < 2.5 && players.some(p => p.id !== id && active(p) &&
      Math.hypot(p.x - a.goal.x, p.z - a.goal.z) < Math.min(1, remaining - 0.3))
    if (remaining < arrive || crowded) { a.trail.length = 0; return { x: 0, z: 0, status: 'arrived' } }

    // Plan or re-plan.
    let reason = null
    if (!a.path.length) reason = 'new'
    else if (a.planned && Math.hypot(a.planned.x - a.goal.x, a.planned.z - a.goal.z) > Math.max(1, 0.2 * remaining)) reason = 'goal moved'
    else if (a.moving && tick - a.planTick > replanTicks) reason = 'refresh'
    else if (a.anchor && segmentDistance(self, a.anchor, a.path[a.i]) > offCorridor) reason = 'off corridor'
    // Off level: well above or below the corridor (slid down a bank, off a
    // deck) and the next corner is not a plain walk from here.
    else if (a.anchor && Math.abs(self.y - levelAt(self, a.anchor, a.path[a.i])) > 1.2 &&
      !walkable(self, a.path[a.i], 60)) reason = 'off level'
    if (reason) plan(a, self, tick, reason)
    if (!a.path.length) return { x: 0, z: 0, status: 'unreachable' }
    // The goal may lie off the mesh (beside a wall, inside a prop): reaching
    // the end of the planned path, where the mesh is closest, is arriving.
    const end = a.path[a.path.length - 1]
    if (a.i >= a.path.length - 1 && Math.hypot(end.x - self.x, end.z - self.z) < arrive) {
      a.trail.length = 0
      return { x: 0, z: 0, status: 'arrived', closest: true }
    }

    // Corridor following: advance past reached corners, and skip a corner
    // whenever the next one is in straight view on the mesh.
    const here = query.findNearestPoly({ x: self.x, y: self.y, z: self.z }, { halfExtents: half })
    const ref = here.success ? here.nearestRef : 0
    const clear = (to, dist = 1) => {
      if (!ref) return false
      const r = query.raycast(ref, here.nearestPoint, { x: to.x, y: to.y ?? self.y, z: to.z })
      return r.success && r.t >= dist
    }
    // Off the mesh (pushed into the erosion margin, or down a bank the server
    // allows): walk straight back to the nearest mesh point, then re-plan.
    const off = !ref || Math.hypot(here.nearestPoint.x - self.x, here.nearestPoint.z - self.z) > 0.2 ||
      Math.abs(here.nearestPoint.y - self.y) > 0.6
    if (off && ref) {
      a.rejoin = true
      let rx = here.nearestPoint.x - self.x, rz = here.nearestPoint.z - self.z
      const rl = Math.hypot(rx, rz)
      if (rl > 0.05) return { x: rx / rl, z: rz / rl, status: 'rejoining', corner: here.nearestPoint, index: a.i }
    } else if (a.rejoin) {
      a.rejoin = false
      plan(a, self, tick, 'rejoin')
      if (!a.path.length) return { x: 0, z: 0, status: 'unreachable' }
    }
    while (!off && a.i < a.path.length - 1) {
      const c = a.path[a.i]
      // A corner counts as reached when close and the next leg is walkable
      // from here (corners hug obstacles; advancing early cuts into them).
      const dc = Math.hypot(c.x - self.x, c.z - self.z)
      if (dc < 0.12 || (dc < corner && walkable(self, a.path[a.i + 1], 60))) { a.i++; a.anchor = { x: self.x, y: self.y, z: self.z }; continue }
      if (!c.link && !a.path[a.i - 1]?.link && clear(a.path[a.i + 1]) && walkable(self, a.path[a.i + 1])) { a.i++; a.anchor = { x: self.x, y: self.y, z: self.z }; continue }
      break
    }
    const target = a.path[a.i]
    let dx = target.x - self.x, dz = target.z - self.z
    let len = Math.hypot(dx, dz)
    if (len < 1e-6) { dx = a.goal.x - self.x; dz = a.goal.z - self.z; len = Math.hypot(dx, dz) || 1 }
    dx /= len; dz /= len

    // Stuck detection over a sliding window; progress toward the goal also
    // resets the hard-stuck clock.
    if (held) a.trail.length = 0
    else {
      a.trail.push({ x: self.x, z: self.z, tick })
      while (a.trail.length && a.trail[0].tick < tick - stuckTicks) a.trail.shift()
      if (remaining < a.best - 1) { a.best = remaining; a.bestTick = tick }
      const old = a.trail[0]
      // stuck = every position in the window lies within stuckMove of here
      if (old && tick - old.tick >= stuckTicks - 1 && a.trail.every(q => Math.hypot(self.x - q.x, self.z - q.z) < stuckMove)) {
        stats.stuckEvents++; a.events++
        if (stats.stuckAt.length < 200) stats.stuckAt.push({ id, tick, x: +self.x.toFixed(2), z: +self.z.toFixed(2) })
        a.wiggle = tick + 30; a.wiggleDir = -a.wiggleDir
        a.trail.length = 0
        plan(a, self, tick, 'stuck')
      }
      if (tick - a.bestTick > hardStuckTicks) {
        stats.hardStuck++; a.hard++
        a.bestTick = tick; a.best = remaining
        a.path = []
      }
    }

    // Sampled avoidance around the corridor direction.
    const rightX = -dz, rightZ = dx
    const others = []
    for (const p of players) {
      if (p.id === id || !active(p)) continue
      const ox = p.x - self.x, oz = p.z - self.z, d = Math.hypot(ox, oz)
      if (d > 3.5) continue
      const last = seen.get(p.id)
      const vx = last ? (p.x - last.x) * tickRate : 0, vz = last ? (p.z - last.z) * tickRate : 0
      // Lower bot slots have right of way among teammates (no mutual pushing).
      const weight = p.team === self.team && p.bot && self.bot ? (p.slot < self.slot ? 1 : 0.15) : 1
      let ux, uz
      if (d > 1e-4) { ux = ox / d; uz = oz / d } else {
        const side = (self.slot ?? 0) % 2 ? 1 : -1
        ux = -rightX * side; uz = -rightZ * side
      }
      others.push({ ox, oz, d, vx, vz, weight, ux, uz })
    }
    const R = 2 * radius + 0.15, space = R + 0.25
    let best = null, bestCost = Infinity
    const wiggling = tick < a.wiggle
    for (const angle of ANGLES) {
      const cos = Math.cos(angle), sin = Math.sin(angle)
      let cx = dx * cos + rightX * sin, cz = dz * cos + rightZ * sin
      if (wiggling) { // sidestep after getting stuck
        cx = 0.5 * cx + rightX * a.wiggleDir; cz = 0.5 * cz + rightZ * a.wiggleDir
        const l = Math.hypot(cx, cz); cx /= l; cz /= l
      }
      let cost = (1 - (cx * dx + cz * dz)) * 1.6 + (angle > 0 ? 0.02 : 0)
      for (const o of others) {
        // personal space: penalise moving into an overlapping neighbour
        if (o.d < space) {
          const k = o.weight * (space - o.d) / space, along = cx * o.ux + cz * o.uz
          cost += k * (along > 0 ? 5 * along : 1.2 * along)
        }
        // time to collision with constant velocities
        const wx = cx * speed - o.vx, wz = cz * speed - o.vz
        const A = wx * wx + wz * wz, B = o.ox * wx + o.oz * wz, C = o.ox * o.ox + o.oz * o.oz - R * R
        if (C > 0 && B > 0 && A > 1e-9) {
          const disc = B * B - A * C
          if (disc > 0) {
            const t = (B - Math.sqrt(disc)) / A
            if (t < 1.5) cost += o.weight * 1.4 * (1.5 - t) / 1.5
          }
        }
      }
      // Leaving the mesh is all but forbidden: the server may allow it (down a
      // bank, off a deck) but the corridor does not continue there.
      if (!clear({ x: self.x + cx * probe, z: self.z + cz * probe })) cost += 20
      if (cost < bestCost) { bestCost = cost; best = [cx, cz] }
    }
    return { x: best[0], z: best[1], status: wiggling ? 'unsticking' : 'moving', corner: target, index: a.i }
  }

  // Call once per tick after steering every agent, with the same players.
  function observe(players) {
    for (const p of players) seen.set(p.id, { x: p.x, z: p.z, active:active(p) })
  }
  return {
    setGoal, steer, observe, stats,
    get: id => agents.get(id),
    remove: id => { agents.delete(id); seen.delete(id) }
  }
}
