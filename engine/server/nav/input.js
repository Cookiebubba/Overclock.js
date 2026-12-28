// Nav-mesh input from the server's movement world (src/multiplayer/net/world.js).
// The authoritative world is 2.5D: one floor height per x/z from the height
// grid (plus bridge decks), water below the river surface, and box colliders
// that block a player whose body [floor, floor + eyeHeight] overlaps them.
// We rasterise exactly that rule on a lattice and hand Recast only the free
// floor cells, so Recast never has to guess what is solid. Recast then erodes
// by the agent radius and splits at ledges taller than the step height.
import { eyeHeight } from '../../src/multiplayer/net/world.js'

export const navDefaults = Object.freeze({
  lattice: 0.25,      // floor sample spacing (m)
  clearance: 0.125,   // a lattice cell is blocked if a collider is this close to its centre
  bucket: 4           // collider spatial hash cell (m)
})

// Collider lookup with the same overlap rule as world.canStand.
export function blockers(world, bucket = navDefaults.bucket) {
  const [left, right, top, bottom] = world.bounds
  const cols = Math.max(1, Math.ceil((right - left) / bucket))
  const rows = Math.max(1, Math.ceil((bottom - top) / bucket))
  const cells = new Map()
  world.colliders.forEach((b, i) => {
    const ex = Math.abs(b.cos) * b.hx + Math.abs(b.sin) * b.hz + 1
    const ez = Math.abs(b.sin) * b.hx + Math.abs(b.cos) * b.hz + 1
    const i0 = Math.max(0, Math.floor((b.x - ex - left) / bucket)), i1 = Math.min(cols - 1, Math.floor((b.x + ex - left) / bucket))
    const j0 = Math.max(0, Math.floor((b.z - ez - top) / bucket)), j1 = Math.min(rows - 1, Math.floor((b.z + ez - top) / bucket))
    for (let j = j0; j <= j1; j++) for (let k = i0; k <= i1; k++) {
      const key = j * cols + k
      if (!cells.has(key)) cells.set(key, [])
      cells.get(key).push(i)
    }
  })
  // Index of the first collider blocking a body of radius r standing at
  // (x, z) on floor y, or -1. Identical arithmetic to world.canStand.
  return function hit(x, z, y, r) {
    const k = Math.floor((x - left) / bucket), j = Math.floor((z - top) / bucket)
    if (k < 0 || j < 0 || k >= cols || j >= rows) return -1
    for (const i of cells.get(j * cols + k) ?? []) {
      const b = world.colliders[i]
      if (b.y + b.hy <= y || b.y - b.hy >= y + eyeHeight) continue
      const dx = x - b.x, dz = z - b.z
      const du = Math.max(0, Math.abs(dx * b.cos - dz * b.sin) - b.hx)
      const dv = Math.max(0, Math.abs(dz * b.cos + dx * b.sin) - b.hz)
      if (du * du + dv * dv < r * r) return i
    }
    return -1
  }
}

// Free/blocked raster plus the triangle soup for Recast.
// cell codes: 0 free, 1 collider, 2 water, 3 no floor
export function navInput(world, options = {}) {
  const { lattice, clearance, bucket } = { ...navDefaults, ...options }
  const [left, right, top, bottom] = world.bounds
  const nx = Math.ceil((right - left) / lattice - 1e-9), nz = Math.ceil((bottom - top) / lattice - 1e-9)
  const vx = nx + 1
  const positions = new Float32Array(vx * (nz + 1) * 3)
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const x = Math.min(right, left + i * lattice), z = Math.min(bottom, top + j * lattice)
    const o = (j * vx + i) * 3
    positions[o] = x; positions[o + 1] = world.floor(x, z); positions[o + 2] = z
  }
  const hit = blockers(world, bucket)
  const cells = new Uint8Array(nx * nz)
  const blockedBy = new Int32Array(nx * nz).fill(-1)
  let free = 0
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = left + (i + 0.5) * lattice, z = top + (j + 0.5) * lattice
    const y = world.floor(x, z)
    const c = j * nx + i
    if (!Number.isFinite(y)) { cells[c] = 3; continue }
    if (world.water?.(x, z, y)) { cells[c] = 2; blockedBy[c] = hit(x, z, y, clearance); continue }
    const b = hit(x, z, y, clearance)
    if (b >= 0) { cells[c] = 1; blockedBy[c] = b; continue }
    free++
  }
  // Emit free cells as two triangles each, merging a free 2x2 block into one
  // quad when its nine heights are planar within `flat` (open ground), so the
  // bake stays fast without smoothing away steps.
  const flat = options.flat ?? 0.02
  const tri = []
  const Y = (i, j) => positions[(j * vx + i) * 3 + 1]
  const quad = (i, j, k) => {
    const a = j * vx + i, b = a + k, c = a + k * vx, d = c + k
    // Counter-clockwise seen from +Y so Recast reads the floor as facing up.
    tri.push(a, c, b, b, c, d)
  }
  const done = new Uint8Array(nx * nz)
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const c = j * nx + i
    if (cells[c] || done[c]) continue
    if (i % 2 === 0 && j % 2 === 0 && i + 1 < nx && j + 1 < nz &&
        !cells[c + 1] && !cells[c + nx] && !cells[c + nx + 1]) {
      const a = Y(i, j), b = Y(i + 2, j), cc = Y(i, j + 2), d = Y(i + 2, j + 2)
      // planar split a-c-b / b-c-d: sample the 5 inner and edge midpoints
      const ok = Math.abs(Y(i + 1, j) - (a + b) / 2) <= flat && Math.abs(Y(i, j + 1) - (a + cc) / 2) <= flat &&
        Math.abs(Y(i + 2, j + 1) - (b + d) / 2) <= flat && Math.abs(Y(i + 1, j + 2) - (cc + d) / 2) <= flat &&
        Math.abs(Y(i + 1, j + 1) - (b + cc) / 2) <= flat
      if (ok) {
        quad(i, j, 2)
        done[c] = done[c + 1] = done[c + nx] = done[c + nx + 1] = 1
        continue
      }
    }
    quad(i, j, 1)
  }
  // Lattice holes alone can miss thin posts (a hole narrower than a voxel
  // column is covered by its neighbours' triangles). So colliders also get
  // vertical walls round their footprint (grown by the clearance), from just
  // below the floor to 2.2 m above it, but only along the stretches where
  // they block by the server's rule there: a pier under a bridge deck walls
  // the river bed, not the deck. Voxels under a wall are never walkable.
  const extra = []
  const base = positions.length / 3
  const floorAt = (x, z) => world.floor(Math.min(right, Math.max(left, x)), Math.min(bottom, Math.max(top, z)))
  const blocksAt = (b, y) => Number.isFinite(y) && b.y + b.hy > y && b.y - b.hy < y + eyeHeight
  for (const b of world.colliders) {
    const hx = b.hx + clearance, hz = b.hz + clearance
    const corners = [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]].map(([u, v]) =>
      [b.x + u * b.cos + v * b.sin, b.z - u * b.sin + v * b.cos])
    for (let e = 0; e < 4; e++) {
      const [ax, az] = corners[e], [bx, bz] = corners[(e + 1) % 4]
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / lattice))
      let prev = null
      for (let k = 0; k <= n; k++) {
        const x = ax + (bx - ax) * k / n, z = az + (bz - az) * k / n, y = floorAt(x, z)
        const here = blocksAt(b, y) ? { x, z, y } : null
        if (here && prev) {
          const lo = Math.min(prev.y, here.y) - 0.3, hi = Math.max(prev.y, here.y) + 2.2
          const v = base + extra.length / 3
          extra.push(prev.x, lo, prev.z, here.x, lo, here.z, here.x, hi, here.z, prev.x, hi, prev.z)
          tri.push(v, v + 1, v + 2, v, v + 2, v + 3)
        }
        prev = here
      }
    }
  }
  const all = new Float32Array(positions.length + extra.length)
  all.set(positions); all.set(extra, positions.length)
  const indices = Uint32Array.from(tri)
  return { positions: all, indices, cells, blockedBy, nx, nz, lattice, left, top, free, hit, floorVertices: base }
}
