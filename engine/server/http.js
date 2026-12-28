import { createServer } from 'node:http'
import { once } from 'node:events'
import { upgrade } from './socket.js'
import { createRooms } from './rooms.js'
import { createMovementWorld } from '../src/multiplayer/net/world.js'
import { networkRules } from '../src/multiplayer/net/config.js'
import { hostWorld } from '../src/multiplayer/host.js'

// Serve only a game's supplied files. A
// request never becomes a filesystem path. Binary formats keep their MIME.
export function memoryPage(files, entry = '/') {
  if (!files.has(entry)) throw Error('Missing game entry point '+entry)
  return (req, res) => {
    const path = req.url.split('?')[0]
    const file = files.get(path === '/' ? entry : path)
    if (!file) return res.writeHead(404).end()
    res.writeHead(200, { 'Content-Type': file.type, 'Cache-Control': 'no-store' })
    res.end(file.body)
  }
}

// The HTTP page and /play socket share one loopback origin. Omit serve
// for a socket-only game, or supply memoryPage(files, '/index.html').
export async function startWorldServer({
  port = 0, rules:settings, map, manifest, scene, createScene = hostWorld(scene),
  onInput, onTick, serve = (req,res) => res.writeHead(404).end()
} = {}) {
  const rules = networkRules(settings)
  // Validate before listening, then give each room its own collider list.
  // Treat the source map (including its heights and spawns) as read-only.
  let initial = createMovementWorld(map,manifest)
  function worldForRoom() {
    const world = initial ?? createMovementWorld(map,manifest)
    initial = null
    return world
  }
  const host = createRooms({ worldForRoom, rules, createScene, onInput })
  return listen({ port, rules, host, onTick, serve })
}

export async function listen({ port, rules, host, onTick, serve }) {
  const allowed = req => ['127.0.0.1', 'localhost'].some(name => req.headers.host === name + ':' + port)
  const server = createServer((req, res) => {
    if (!allowed(req) || req.method !== 'GET') return res.writeHead(404).end()
    serve(req, res)
  })
  server.on('upgrade', (req, socket, head) => {
    if (!allowed(req)) return socket.destroy()
    upgrade(req, socket, head, host.connect)
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  port = server.address().port
  const interval = 1000 / rules.tickRate
  let next = performance.now() + interval, timer
  function pump() {
    const now = performance.now()
    // Keep up to 30 due ticks (half a second at 60 Hz). Dropping a short
    // pause leaves predicting clients running ahead until their clocks
    // adjust. Yield to socket I/O after every five ticks while catching up.
    next = Math.max(next, now - interval * 29)
    for (let count=0; count<5 && now >= next; count++) {
      const start=onTick && performance.now()
      host.step()
      if (onTick) onTick(performance.now()-start, start-next)
      next += interval
    }
    timer = setTimeout(pump, Math.max(1, next - performance.now()))
  }
  pump()
  async function close() {
    clearTimeout(timer)
    host.close()
    await new Promise(resolve => server.close(resolve))
  }
  return { url: 'http://127.0.0.1:' + port, rooms: host.rooms, close }
}

