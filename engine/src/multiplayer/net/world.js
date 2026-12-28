export const playerRadius = 0.32
export const eyeHeight = 1.7
const stepHeight = 0.36
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n))

// Slab intersection in the collider's local frame. Return a fraction of this
// movement so a fast object always hits the first surface along its segment.
function clipBox(box, x, z, dx, dz, r) {
  const { cos, sin, hx, hz } = box
  const u = cos * x - sin * z, v = cos * z + sin * x
  const du = cos * dx - sin * dz, dv = cos * dz + sin * dx
  let enter = 0, leave = 1
  if (Math.abs(du) < 1e-10) {
    if (Math.abs(u) > hx + r) return Infinity
  } else {
    const a = (-hx - r - u) / du, b = (hx + r - u) / du
    enter = Math.max(enter, Math.min(a, b))
    leave = Math.min(leave, Math.max(a, b))
  }
  if (Math.abs(dv) < 1e-10) {
    if (Math.abs(v) > hz + r) return Infinity
  } else {
    const a = (-hz - r - v) / dv, b = (hz + r - v) / dv
    enter = Math.max(enter, Math.min(a, b))
    leave = Math.min(leave, Math.max(a, b))
  }
  return enter <= leave ? enter : Infinity
}

export function createMovementWorld(map = { bounds:[-50,50,-50,50], spawns:[[-2,0,0],[2,0,0]] }, manifest = {}) {
  const { bounds, spawns, ground = {} } = map
  const [left, right, top, bottom] = bounds
  if (!(left < right && top < bottom) || !spawns?.length) throw new Error('Invalid bounds or spawns')
  const colliders = []
  for (const { piece, pos, scale = 1, rotY = 0 } of map.placements ?? []) {
    const [sx, sy, sz] = Array.isArray(scale) ? scale : [scale, scale, scale]
    const c = Math.cos(rotY), s = Math.sin(rotY)
    if (!manifest.pieces?.[piece]) throw new Error('Missing map piece ' + piece)
    for (const box of manifest.pieces[piece].colliders ?? []) {
      const [x, y, z] = box.center, [w, h, d] = box.size
      const angle = rotY + (box.rotY ?? 0)
      colliders.push({
        x: pos[0] + x * sx * c + z * sz * s,
        y: pos[1] + y * sy,
        z: pos[2] + z * sz * c - x * sx * s,
        hx: Math.abs(w * sx) / 2, hy: Math.abs(h * sy) / 2, hz: Math.abs(d * sz) / 2,
        angle, cos: Math.cos(angle), sin: Math.sin(angle)
      })
    }
  }
  const grid = ground.heights
  const cols = (grid?.[0]?.length ?? 1) - 1, rows = (grid?.length ?? 1) - 1
  const width = ground.spacing ?? (right - left) / cols
  const depth = ground.spacing ?? (bottom - top) / rows
  function grounded(x, z) {
    if (!grid?.length) return 0
    const u = clamp((x - left) / width, 0, cols), v = clamp((z - top) / depth, 0, rows)
    const i = Math.floor(u), j = Math.floor(v)
    const i1 = Math.min(cols, i + 1), j1 = Math.min(rows, j + 1)
    const a = grid[j][i] + (grid[j][i1] - grid[j][i]) * (u - i)
    const b = grid[j1][i] + (grid[j1][i1] - grid[j1][i]) * (u - i)
    return a + (b - a) * (v - j)
  }
  // Bridge profiles carry the deck where the height grid does not (mid-span
  // the grid lies on the river bed, well below the deck). Grids that already
  // contain the deck are left exactly as they are.
  const decks = (ground.bridges ?? []).filter(b => ['l', 'r', 'z', 'd', 'h'].every(k => Number.isFinite(b[k])) &&
    grounded((b.l + b.r) / 2, b.z) < b.h - 1)
  // A thin slab lying on such a deck (top within half a step of it) is the
  // deck itself, so it is floor rather than a wall.
  for (let i = colliders.length - 1; i >= 0; i--) {
    const b = colliders[i]
    if (decks.some(d => b.x >= d.l && b.x <= d.r && Math.abs(b.z - d.z) <= d.d / 2 &&
        b.hy <= 0.5 && Math.abs(b.y + b.hy - d.h) <= stepHeight / 2)) colliders.splice(i, 1)
  }
  function floor(x, z) {
    const y = grounded(x, z)
    for (const b of decks) {
      if (x >= b.l && x <= b.r && Math.abs(z - b.z) <= b.d / 2 && y < b.h) return b.h
    }
    return y
  }
  // Water: below a flat river level, or below the surface of a sectioned
  // river or mill race ([x, level, z, width] polylines) close to its line.
  const river = ground.river
  const channels = [river?.sections, river?.race].filter(line => line?.length > 1)
  function water(x, z, y = floor(x, z)) {
    if (y <= river?.y) return true
    for (const line of channels) {
      for (let i = 1; i < line.length; i++) {
        const [ax, ay, az, aw = 4] = line[i - 1], [bx, by, bz, bw = 4] = line[i]
        const ux = bx - ax, uz = bz - az, len2 = ux * ux + uz * uz
        const t = len2 ? clamp(((x - ax) * ux + (z - az) * uz) / len2, 0, 1) : 0
        const reach = (aw + (bw - aw) * t) / 2 + 2
        const dx = x - ax - ux * t, dz = z - az - uz * t
        if (dx * dx + dz * dz <= reach * reach && y < ay + (by - ay) * t) return true
      }
    }
    return false
  }
  function canStand(x, z, fromY) {
    const r = playerRadius
    if (!(x >= left + r && x <= right - r && z >= top + r && z <= bottom - r)) return false
    const y = floor(x, z)
    if (!Number.isFinite(y) || water(x, z, y) || Math.abs(y - (fromY ?? y)) > stepHeight) return false
    for (const b of colliders) {
      if (b.y + b.hy <= y || b.y - b.hy >= y + eyeHeight) continue
      const dx = x - b.x, dz = z - b.z
      const du = Math.max(0, Math.abs(dx * b.cos - dz * b.sin) - b.hx)
      const dv = Math.max(0, Math.abs(dz * b.cos + dx * b.sin) - b.hz)
      if (du * du + dv * dv < r * r) return false
    }
    return true
  }
  function move(position, direction, distance) {
    let { x, z } = position
    let y = floor(x, z)
    const n = Math.max(1, Math.ceil(distance / (playerRadius / 2)))
    const amount = distance / (Math.max(1, Math.hypot(direction.x, direction.z)) * n)
    const dx = direction.x * amount, dz = direction.z * amount
    for (let i = 0; i < n; i++) {
      if (dx && canStand(x + dx, z, y)) y = floor(x += dx, z)
      if (dz && canStand(x, z + dz, y)) y = floor(x, z += dz)
    }
    return { x, y, z }
  }
  function trace({ x, y, z }, dx, dz, radius) {
    let t = Infinity
    for (const b of colliders) {
      if (Math.abs(b.y - y) > b.hy + radius) continue
      t = Math.min(t, clipBox(b, x - b.x, z - b.z, dx, dz, radius))
    }
    if (x + dx < left || x + dx > right || z + dz < top || z + dz > bottom ||
        y - radius < floor(x + dx, z + dz)) t = Math.min(t, 1)
    return t
  }
  return { bounds, spawns, colliders, floor, water, canStand, move, trace }
}
