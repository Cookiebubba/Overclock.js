// Server-side navigation over a baked Recast/Detour mesh.
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { navInput } from './input.js'
import { bakeNav, inputHash, loadNav, recastConfig, meshStats } from './bake.js'
import { navFromMesh, seeded } from './query.js'

export const navDir = fileURLToPath(new URL('./baked/', import.meta.url))
const cache = new WeakMap()

// Find a baked file whose input hash matches this world, else bake now.
function obtain(world, { dir = navDir, links = [], log = () => {} } = {}) {
  const input = navInput(world)
  const hash = inputHash(input, recastConfig(), links)
  if (existsSync(dir)) {
    for (const name of readdirSync(dir).filter(n => n.endsWith('.nav.json')).sort()) {
      const meta = JSON.parse(readFileSync(join(dir, name), 'utf8'))
      if (meta.hash !== hash) continue
      const navMesh = loadNav(new Uint8Array(readFileSync(join(dir, name.replace(/\.json$/, '.bin')))))
      log('nav: loaded ' + name)
      return { navMesh, meta: { ...meta, file: name, stats: { ...meta.stats, ...meshStats(navMesh) } }, input }
    }
  }
  const t = performance.now()
  const baked = bakeNav(world, { links, input })
  log('nav: baked in ' + Math.round(performance.now() - t) + ' ms (no matching file in ' + dir + ')')
  return baked
}

export { seeded }

export function createNav(world, options = {}) {
  if (cache.has(world) && !options.fresh) return cache.get(world)
  const { navMesh, meta, input } = obtain(world, options)
  const nav = navFromMesh(world, navMesh, meta, input, () => cache.delete(world))
  cache.set(world, nav)
  return nav
}

export { bakeNav, loadNav, saveNav, recastConfig, inputHash, meshStats } from './bake.js'
export { navInput, blockers } from './input.js'
export { navFromMesh } from './query.js'
export { createAgents } from './agents.js'
