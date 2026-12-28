// Offline (or on-demand) Recast bake of a world's walkable floor.
import { createHash } from 'node:crypto'
import { init, exportNavMesh, importNavMesh, NavMeshQuery } from 'recast-navigation'
import { generateTiledNavMesh } from 'recast-navigation/generators'
import { navInput, navDefaults } from './input.js'

await init()

export const navVersion = 1

// Agent: radius 0.4 m, height 1.8 m, climb 0.36 m (the server's step height).
export const agent = Object.freeze({ radius: 0.4, height: 1.8, climb: 0.36, slope: 65 })
const cs = 0.2, ch = 0.04

export function recastConfig(extra = {}) {
  return {
    cs, ch,
    tileSize: 128,
    walkableSlopeAngle: agent.slope,
    walkableHeight: Math.ceil(agent.height / ch),
    walkableClimb: Math.floor(agent.climb / ch + 1e-6),
    walkableRadius: Math.ceil(agent.radius / cs - 1e-6),
    maxEdgeLen: 40,
    maxSimplificationError: 1.1,
    minRegionArea: 16,
    mergeRegionArea: 40,
    maxVertsPerPoly: 6,
    detailSampleDist: 1.2,
    detailSampleMaxError: 0.08,
    ...extra
  }
}

export function inputHash(input, config, links = []) {
  const h = createHash('sha256')
  h.update(JSON.stringify({ navVersion, config, links, nx: input.nx, nz: input.nz, lattice: input.lattice }))
  h.update(Buffer.from(input.positions.buffer, input.positions.byteOffset, input.positions.byteLength))
  h.update(Buffer.from(input.indices.buffer, input.indices.byteOffset, input.indices.byteLength))
  return h.digest('hex')
}

function generate(input, config, links) {
  const [left, right, top, bottom] = [input.left, input.left + input.nx * input.lattice, input.top, input.top + input.nz * input.lattice]
  let ymin = Infinity, ymax = -Infinity
  for (let i = 1; i < input.positions.length; i += 3) {
    const y = input.positions[i]
    if (Number.isFinite(y)) { if (y < ymin) ymin = y; if (y > ymax) ymax = y }
  }
  const result = generateTiledNavMesh(input.positions, input.indices, {
    ...config,
    bounds: [[left, ymin - 1, top], [right, ymax + agent.height + 1, bottom]],
    offMeshConnections: links.map(l => ({
      startPosition: { x: l.from[0], y: l.from[1], z: l.from[2] },
      endPosition: { x: l.to[0], y: l.to[1], z: l.to[2] },
      radius: l.radius ?? agent.radius, bidirectional: l.bidirectional !== false, area: 0, flags: 1
    }))
  })
  if (!result.success) throw new Error('Nav bake failed: ' + result.error)
  return result.navMesh
}

// Count polys and tiles for reports.
export function meshStats(navMesh) {
  let tiles = 0, polys = 0, offMesh = 0
  for (let i = 0; i < navMesh.getMaxTiles(); i++) {
    const tile = navMesh.getTile(i)
    const header = tile.header()
    if (!header) continue
    tiles++
    polys += header.polyCount()
    offMesh += header.offMeshConCount()
  }
  return { tiles, polys, offMesh }
}

// Bake a world. Off-mesh links come from the caller (data) and from
// discoverLinks (server-walkable gaps the voxel mesh missed).
export function bakeNav(world, { links: given = [], discover = true, input: prepared, ...options } = {}) {
  const input = prepared ?? navInput(world, options)
  const config = recastConfig(options.recast)
  let navMesh = generate(input, config, given)
  let links = given
  if (discover) {
    const found = discoverLinks(world, navMesh, input)
    if (found.length) {
      navMesh.destroy()
      links = [...given, ...found]
      navMesh = generate(input, config, links)
    }
  }
  const meta = {
    navVersion, hash: inputHash(input, config, given), config, agent, lattice: input.lattice,
    clearance: options.clearance ?? navDefaults.clearance, links, stats: { freeCells: input.free, ...meshStats(navMesh) }
  }
  return { navMesh, meta, input }
}

export const saveNav = navMesh => exportNavMesh(navMesh)
export const loadNav = bytes => importNavMesh(bytes).navMesh

// Discover short connections the server allows but the mesh lacks: a step
// or ledge between two mesh regions, at most `reach` apart, that the
// server's own move() can walk in both directions (or one, for drops).
export function discoverLinks(world, navMesh, input, { spacing = 1, reach = 1.2, detour = 6, max = 400, maxRise = 2 * agent.climb } = {}) {
  const query = new NavMeshQuery(navMesh, { maxNodes: 4096 })
  const half = { x: 0.3, y: 0.6, z: 0.3 }
  const links = []
  const taken = []
  const near = (x, z) => taken.some(([a, b]) => (a - x) ** 2 + (b - z) ** 2 < 4)
  const [left, right, top, bottom] = world.bounds
  const dirs = [[1, 0], [0, 1], [0.7071, 0.7071], [0.7071, -0.7071]]
  for (let z = top + spacing / 2; z < bottom && links.length < max; z += spacing) {
    for (let x = left + spacing / 2; x < right && links.length < max; x += spacing) {
      const y = world.floor(x, z)
      const a = query.findNearestPoly({ x, y, z }, { halfExtents: half })
      if (!a.success || !a.nearestRef || !a.isOverPoly) continue
      for (const [dx, dz] of dirs) {
        const bx = x + dx * reach, bz = z + dz * reach, by = world.floor(bx, bz)
        if (Math.abs(by - y) > maxRise || !world.canStand(bx, bz) || !world.canStand(x, z)) continue
        const b = query.findNearestPoly({ x: bx, y: by, z: bz }, { halfExtents: half })
        if (!b.success || !b.nearestRef || !b.isOverPoly || b.nearestRef === a.nearestRef) continue
        const p = query.findPath(a.nearestRef, b.nearestRef, a.nearestPoint, b.nearestPoint, { maxPathPolys: 64 })
        let length = Infinity
        if (p.success && p.polys.size && p.polys.get(p.polys.size - 1) === b.nearestRef) {
          const s = query.findStraightPath(a.nearestPoint, b.nearestPoint, p.polys)
          length = 0
          for (let i = 3; i < s.straightPathCount * 3; i += 3) {
            length += Math.hypot(s.straightPath.get(i) - s.straightPath.get(i - 3), s.straightPath.get(i + 2) - s.straightPath.get(i - 1))
          }
          s.straightPath.destroy(); s.straightPathFlags.destroy(); s.straightPathRefs.destroy()
        }
        p.polys.destroy()
        if (length < reach * detour) continue
        const there = world.move({ x, y, z }, { x: dx, z: dz }, reach)
        if (Math.hypot(there.x - bx, there.z - bz) > 0.05) continue
        const back = world.move({ x: bx, y: by, z: bz }, { x: -dx, z: -dz }, reach)
        const both = Math.hypot(back.x - x, back.z - z) <= 0.05
        if (near((x + bx) / 2, (z + bz) / 2)) continue
        taken.push([(x + bx) / 2, (z + bz) / 2])
        links.push({ kind: 'step', from: [round(x), round(a.nearestPoint.y), round(z)],
          to: [round(bx), round(b.nearestPoint.y), round(bz)], bidirectional: both, radius: 0.3 })
      }
    }
  }
  query.destroy()
  return links
}
const round = v => Math.round(v * 1000) / 1000
