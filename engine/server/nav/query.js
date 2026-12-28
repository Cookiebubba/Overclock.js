// Shared Recast query and agent helpers.
import { NavMeshQuery, setRandomSeed } from 'recast-navigation'
import { createAgents } from './agents.js'
// For browser hosts that load a baked mesh (resolved beside this file).
export { init, importNavMesh, getNavMeshPositionsAndIndices } from 'recast-navigation'

// Deterministic 32-bit generator for callers that do not bring their own.
export function seeded(seed = 1) {
  let s = seed >>> 0 || 1
  return () => ((s = Math.imul(s ^ s >>> 15, 0x2c1b3c6d) + 0x6d2b79f5 >>> 0) >>> 0) / 4294967296
}

export function navFromMesh(world, navMesh, meta = {}, input = null, onDestroy = null) {
  const query = new NavMeshQuery(navMesh, { maxNodes: 16384 })
  const near = { x: 1.5, y: 2.5, z: 1.5 }
  const v = p => ({ x: p.x, y: p.y ?? world.floor(p.x, p.z), z: p.z })

  function locate(p, halfExtents = near) {
    const r = query.findNearestPoly(v(p), { halfExtents })
    return r.success && r.nearestRef ? { ref: r.nearestRef, point: r.nearestPoint, over: r.isOverPoly } : null
  }
  // Nearest point on the mesh within `radius` metres horizontally, or null.
  function nearest(p, radius = 1.5) {
    const hit = locate(p, { x: radius, y: Math.max(2.5, radius), z: radius })
    return hit ? { ...hit.point, ref: hit.ref } : null
  }
  // Corner points from `from` to `to`. `complete` is false when `to` is not
  // reachable, in which case the path ends at the closest reachable point.
  function findPath(from, to, { maxPolys = 2048, maxPoints = 512, search = 3 } = {}) {
    const a = locate(from, { x: search, y: 3, z: search }), b = locate(to, { x: search, y: 3, z: search })
    if (!a || !b) return { ok: false, complete: false, points: [], length: 0 }
    const polys = query.findPath(a.ref, b.ref, a.point, b.point, { maxPathPolys: maxPolys }).polys
    try {
      const count = polys.size
      if (!count) return { ok: false, complete: false, points: [], length: 0 }
      const last = polys.get(count - 1)
      let end = b.point
      if (last !== b.ref) end = query.closestPointOnPoly(last, b.point).closestPoint ?? b.point
      const s = query.findStraightPath(a.point, end, polys, { maxStraightPathPoints: maxPoints })
      const points = []
      for (let i = 0; i < s.straightPathCount; i++) {
        points.push({ x: s.straightPath.get(i * 3), y: s.straightPath.get(i * 3 + 1), z: s.straightPath.get(i * 3 + 2),
          link: (s.straightPathFlags.get(i) & 4) !== 0 })
      }
      s.straightPath.destroy(); s.straightPathFlags.destroy(); s.straightPathRefs.destroy()
      let length = 0
      for (let i = 1; i < points.length; i++) length += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z)
      return { ok: points.length > 0, complete: last === b.ref, points, length }
    } finally { polys.destroy() }
  }
  // Fraction [0, 1] of the straight segment that stays on the mesh.
  function raycast(from, to) {
    const a = locate(from)
    if (!a) return 0
    const r = query.raycast(a.ref, a.point, v(to))
    return r.success ? Math.min(1, r.t) : 0
  }
  const seedFrom = rng => Math.floor((rng ?? seeded())() * 2147483646) + 1
  // Random point anywhere on the mesh (area weighted). Pass rng for determinism.
  function randomPoint(rng) {
    setRandomSeed(seedFrom(rng))
    const r = query.findRandomPoint()
    return r.success ? { ...r.randomPoint, ref: r.randomPolyRef } : null
  }
  // Random point reachable from `from`, roughly within `radius` metres.
  function randomReachable(from, radius = 20, rng) {
    const a = locate(from)
    if (!a) return null
    setRandomSeed(seedFrom(rng))
    const r = query.findRandomPointAroundCircle(a.point, radius, { startRef: a.ref })
    return r.success ? { ...r.randomPoint, ref: r.randomPolyRef } : null
  }
  const nav = {
    world, navMesh, query, meta, input,
    nearest, findPath, raycast, randomPoint, randomReachable,
    onMesh: (p, tolerance = 0.3) => !!locate(p, { x: tolerance, y: 1, z: tolerance })?.over,
    agents: agentOptions => createAgents(nav, agentOptions),
    destroy() { query.destroy(); navMesh.destroy(); onDestroy?.() }
  }
  return nav
}
