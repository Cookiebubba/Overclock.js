# Working examples

In a fresh copy replace `game/main.js` with **one** complete block, run `node start.js` and open the printed URL. Reload after edits. The lamp needs a second file and its own command. Keep the original [starter](game/main.js) handy for resizing, input and shutdown. These small pages set the viewport once. When switching scenes in an app, stop the loop, release game resources and listeners, dispose the view and finally the renderer. The view owns water it creates. You own objects and textures you supply.

## Choose settings

Use the same settings object for [worldRenderer](engine/src/render/world-renderer.js) and [createWorld](engine/src/render/world.js). Inspect `view.effective()` for the chosen modes and `view.stats().omitted` for unmet requests. Some features also have separate counters.

| Request | What it needs or changes |
| --- | --- |
| `finish: 'high'` | Selects the finish. The [HIGH preset](engine/src/render/world-settings.js) also requests virtual geometry, lighting, reflections and shadows. Pick the systems you need. |
| `aa: 'temporal'` | Use a perspective camera and High finish. Those also allow `renderfraction` from 0.5 to 1. Call `view.resetHistory()` after camera cuts. |
| `aa: 'spatial'` | High finish at native scale, 1–256 samples. Only this mode accepts `samples`. The ordinary AA default is FXAA. |
| `atmosphere: 'on'` | Supply a directional sun. Move it relative to its target. [Daylight](engine/src/lighting/daylight.js) sets colour and power, and zeros the supplied fill. Adjust the atmosphere's `sunlight`, sky or a separate bounce light. |
| Clouds, night, sky blending or haze | Enable atmosphere. In [haze](engine/src/lighting/haze.js) mist runs from 0 to 2 per kilometre and height is in metres. Field lighting's `sky` setting is separate from the visible atmosphere. |
| `shadowsize: 2048` | Enable `sun.castShadow`, fit its camera to the play area, update its projection and mark casters and receivers. Resolution alone cannot enlarge the shadowed region. |
| `geo: 'virtual'` | Put `tau` in settings and `virtualSkip` in the separate geo options. Check live placements and pending work. Use ordinary draws for moving actors. |

## Recipes

### Sail on an open sea

Watch a simple skiff travel at 13 m/s. The camera follows the course and part of the heave. The hull follows the sampled pitch and roll. The same [water](API.md#browser-water) clock drives the picture and the samples. A splash, a trail and drifting rain use separate controls.

`game/main.js`

```js
import {three, world, weather} from '../engine/browser.js'
const T = await three()
const {createWorld, worldRenderer} = await world()
const scene = new T.Scene(), boat = new T.Group()
const camera = new T.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 2200)
camera.position.set(4, 3, 10)
camera.lookAt(0, 0, 0)
const sun = new T.DirectionalLight()
sun.position.set(-12, 8, -4)
scene.add(sun, sun.target, boat)
const paint = new T.MeshStandardMaterial({color: 0xd5592b})
function plank(x, y, z, width, height, length) {
  const mesh = new T.Mesh(new T.BoxGeometry(width, height, length), paint)
  mesh.position.set(x, y, z)
  boat.add(mesh)
}
plank(0, -0.3, 0, 2, 0.2, 5)
for (const side of [-1, 1]) {
  plank(side * 0.94, 0.25, 0, 0.12, 1, 5)
  plank(0, 0.25, side * 2.44, 2, 1, 0.12)
}
const rain = (await weather()).rainStreaks(scene, 1800, {wind: [4, 2], taper: true})
rain(0.25)
const settings = {atmosphere: 'on', aa: 'temporal', framequeue: 2}
const output = document.querySelector('output')
const renderer = await worldRenderer({canvas: document.querySelector('canvas'), settings})
renderer.setSize(innerWidth, innerHeight, false)
let next = 0
const view = await createWorld({renderer, scene, camera, sun, settings,
  water: {quality: 'medium', bodies: [{type: 'sea', wind: [6, 2],
    swell: [{height: 0.6, period: 5, towards: [0, 1]}]}]},
  onProgress({source, stage, completed, total}) {
    output.textContent = source + ' · ' + stage + ' · ' + completed + '/' + total
  },
  update(now, id, {time}) {
    const w = view.water, z = -13 * time
    const height = (x, dz) => w.at(x, z + dz, time).level
    const y = height(0, 0)
    boat.position.set(0, y, z)
    boat.rotation.x = Math.atan2(height(0, -2) - height(0, 2), 4)
    boat.rotation.z = Math.atan2(height(1, 0) - height(-1, 0), 2)
    camera.position.set(4, 3 + y * 0.4, z + 10)
    camera.lookAt(0, y * 0.4, z - 1)
    if (time >= next) {
      next = time + 0.05
      w.push({x: 0, z: z + 2.6, radius: 0.55, foam: 0.4})
      w.spray?.throw({x: 0, y, z: z + 2.6, direction: [0, 0.6, 0.8], speed: 4, amount: 50})
      output.textContent = 'Sailing · waves ' + w.wavesAt(0, z, time).toFixed(2) + ' m'
    }
    if (id === 90) w.splash({at: [2, z - 3], size: 0.32, speed: 4.5}, time)
  }
})
const w = view.water
w.rain = 0.15
w.follow(boat, {size: [2, 1.2, 5], solid: 0.7})
const uncover = w.exclude(boat, {size: [1.8, 2.5, 4.8], center: [0, 1, 0]})
view.start()
window.onpagehide = () => {
  view.stop()
  w.unfollow(boat)
  uncover()
  view.dispose()
  scene.traverse(o => { o.geometry?.dispose(); o.material?.dispose() })
  renderer.dispose()
}
```

#### Loading and timing

Show the latest stage during creation. Each source counts its own completed milestones. A long shader stage can take seconds. The count tracks work completed. Stages vary in duration. Wait for the first draw to hide the loading screen. The browser performance timeline records `world:` and `water:` measures. On a cold device budget seconds to tens of seconds. On WebGPU the [world](engine/src/render/world.js) normally precompiles a pass while its own water loads. This can run render hooks before the world is returned. Pass `prepare: false` if those hooks need the returned world. Explicit `prepare: true` starts preparation for callers that await `view.compile({shadows: true})` before starting. When using `createWater` directly, pass its own `onProgress` and await `water.settled()` before drawing.

#### What should move the boat?

- [at](engine/src/water/water.js) gives a synchronous local sample, or null on dry ground. Use the update's time in seconds, or the same seconds as your custom water clock. Keep race timers separate. For server decisions use [sharedWater](engine/src/water/shared.js) and the same settings, clock and changes on every client. Call its `ready` with upcoming X/Z pairs and time before sampling. The client's counterpart is `w.shared.at`. Local wake detail is cosmetic.
- [follow](engine/src/water/movers.js) takes your moving object and makes a wake. Supply local X/Y/Z dimensions in metres and the solid fraction. Start with the submerged hull, excluding the mast. For a boat without its own movement use `w.float` with size, mass in kg and keel in metres. Register the boat root directly under an untransformed scene. The solver writes world coordinates to its local position and rotation. It already registers a follower. Use `w.sink` to unregister it. The next recipe integrates a mark directly.
- [exclude](engine/src/water/exclusion.js) keeps drawn water out of a closed interior. Fit the box inside the sides and above the keel to avoid cutting through the outside sea. For a curved hull pass `inside` instead of size and center, a function returning a TSL boolean from a local XYZ node. Optional `materials` adds your own spray node materials. Register once, move the object normally and call the returned function when it leaves. Each shape adds shader work. Camera immersion and buoyancy still use the actual sea.
- Tested follower cases include a 2.6 × 1.38 × 8.6 m hull at 13 m/s over 80 m and a 2.5 × 0.62 × 4.25 m hull at 22 m/s over 45 m. Test your own draft, speed and water depth together. Drag and horizontal pushes transfer momentum to a surface layer. Very large or frequent pushes can still build large waves.

#### Depth, wind and effects

An open sea starts 100 m deep. Supply `ground` for a different bed, lakes or rivers. For a height grid give `origin` [X, Z], cell spacing in metres, width, height and row-major heights at cell centres. Terrain affects both the sampled and visible sea. Enclosing shelves can almost cancel an incoming swell. Check `wavesAt` along the course and adjust wind or swell direction. Distant reflection silhouettes use a separate [skyline grid](engine/src/water/skyline.js) with nx and nz in place of width and height.

- [Quality](engine/src/water/water.js) selects grid size, mesh spacing, foam, ripples and spray. Object overrides start with High values. Inspect the exported presets before changing one budget. [Rain streaks](engine/src/rain.js) take horizontal drift in m/s. Surface rain runs from 0 to 1. Wet clouds can override it.
- `push` queues one impulse. Start with foam alone. For thrust try a radius near 0.8 m, horizontal `pushX` or `pushZ` around 0.1 m/s, radial `spread` 0.07 m/s and `lift` −0.02 m at 20 ms intervals. Keep the rate fixed or scale increments with elapsed time. Budget 24 impulses per solver update including splashes. Excess can queue while active. Repeating foam at one point can saturate the trail.
- [splash](engine/src/water/movers.js) combines pressure, a transient [crown sheet](engine/src/water/crowns.js), drops and a delayed rebound. [spray.throw](engine/src/water/spray.js) emits just the airborne part. Budget up to 32 throws per update, 1,024 particles each and 12 simultaneous crowns. Lower count, size and torn fraction if puffs obscure the hull. Ring radius and drop size are in metres.

### Floating mark

Simulate ten seconds of a moored buoy on a rising tide. The page prints `Mark at 10 s, y = 0.80 m` without a renderer. The box is one metre on each local axis (X, Y up, Z). Its mass is in kilograms and `keel` lowers its centre of mass in metres. `turn` is a quaternion [x, y, z, w], velocity is in m/s and spin in rad/s.

`game/main.js`

```js
import { water } from '../engine/browser.js'
const { sharedWater, floatStep } = await water()
const sea = await sharedWater({ bodies: [{ type: 'sea', level: 0, upTo: 1 }] })
sea.change({ 'sea.level': 0.6 }, { time: 0, over: 2 })
const mark = {
  size: [1, 1, 1], mass: 300, keel: 0.2,
  position: [3, 0.2, 5], turn: [0, 0, 0, 1],
  velocity: [0, 0, 0], spin: [0, 0, 0]
}
for (let tick = 0; tick < 600; tick++) {
  floatStep(sea, mark, tick / 60, 1 / 60)
  // Simple mooring. Pin horizontal motion but let the buoy rise and tilt.
  mark.position[0] = 3
  mark.position[2] = 5
  mark.velocity[0] = mark.velocity[2] = 0
}
document.querySelector('output').textContent = `Mark at 10 s, y = ${mark.position[1].toFixed(2)} m`
```

[floatStep](engine/src/water/floating.js) updates the same body in place and caches water samples on it. In a game, step up to the water clock in seconds with a fixed step of 1/60 s or less. Keep that clock running across race restarts. Pass `view.water.shared` for shared motion or `view.water` for local motion. Both supply `at(x,z,time)` for level, depth and flow or `null` on dry land, plus bed and breaker queries. For shared motion through breaking surf, have every player call `await sea.ready(places, time, { breaking: true })` with the same upcoming X/Z pairs before stepping there. After stepping, use `mesh.position.fromArray(mark.position)` and `mesh.quaternion.fromArray(mark.turn)` on a mesh in world space.

### Break a stone wall at a local point

Click a block or drag across the bottom course. Click a hole to confirm a miss. Press R to restore the initial checkpoint. This uses a 2D canvas so you can inspect the support graph without a renderer or physics.

`game/main.js`

```js
import {destruction} from '../engine/browser.js'

const {createStructure} = await destruction()
const wall = createStructure({
  seed: 7, size: [6, 3, 0.3],
  material: {kind: 'stone', pattern: 'courses', pitch: 0.6, reach: 0.55}
})
const intact = wall.getState()
const canvas = document.querySelector('canvas')
canvas.width = 1200
canvas.height = 600
const ctx = canvas.getContext('2d')
function draw(message) {
  ctx.clearRect(0, 0, 1200, 600)
  for (const {free, lo, hi, id} of wall.cells) {
    if (free) continue
    ctx.fillStyle = ['#cca883', '#e4c49f', '#d8b58f'][id % 3]
    ctx.fillRect((lo[0]+3)*200+1, (1.5-hi[1])*200+1,
      (hi[0]-lo[0])*200-2, (hi[1]-lo[1])*200-2)
  }
  document.querySelector('output').textContent = message
}
function hit(e) {
  const x = 6 * (e.offsetX / canvas.clientWidth - 0.5)
  const y = 3 * (0.5 - e.offsetY / canvas.clientHeight)
  const {broken, fall} = wall.apply({at: [x, y, 0.10], energy: 600})
  draw(`${broken.length} broken · ${fall.length} unsupported · R resets`)
}
canvas.onpointerdown = hit
canvas.onpointermove = e => { if (e.buttons & 1) hit(e) }
window.onkeydown = e => { if (e.code === 'KeyR') { wall.setState(intact); draw('Restored') } }
draw('Click the wall · R resets')
```

The panel origin is its centre. The front is at local Z = 0.15 m, so the hit lands 5 cm inside. In 3D, convert the ray hit with `panel.worldToLocal(point.clone())` before calling `apply`. [createStructure](engine/src/destruction/structure.js) takes joules and limits the radius to 2.5 times `reach`. The game draws or removes cells. For world-space hits and physical debris see [createDestruction](engine/src/destruction/destruction.js).

### Leave boot prints and dig in loose snow

Watch two prints appear, then a pit. A 4 m square at 2 cm spacing needs 201 samples per side, including both ends. The bed at Y = −0.4 m plus 0.4 m of powder puts the initial surface at zero.

`game/main.js`

```js
import {ground, three, world} from '../engine/browser.js'

const T = await three()
const {createLooseGround, groundSurface} = await ground()
const {createWorld, worldRenderer} = await world()
const snow = createLooseGround({
  cells: [201, 201], cell: 0.02, centre: [0, 0], bed: -0.4,
  depth: 0.4, material: 'powder', rate: 10
})
const surface = groundSurface(snow)
snow.send({type: 'foot', x: -0.15, z: 0.34, side: -1, heading: -8, kg: 80}, 5)
snow.send({type: 'foot', x: 0.12, z: 0, side: 1, heading: 8, kg: 80}, 10)
snow.send({type: 'dig', x: 0, z: -0.4, radius: 0.23, depth: 0.18}, 15)

const scene = new T.Scene()
const sun = new T.DirectionalLight(0xffedd0, 3)
sun.position.set(-4, 2, -1)
scene.add(surface.mesh, sun, new T.HemisphereLight(0xdbecff, 0x515162, 0.8))
const camera = new T.PerspectiveCamera(50, innerWidth / innerHeight, 0.05, 50)
camera.position.set(0.1, 1.4, 0.8)
camera.lookAt(0, 0, 0)
const renderer = await worldRenderer({canvas: document.querySelector('canvas')})
renderer.setSize(innerWidth, innerHeight, false)
const output = document.querySelector('output')
const view = await createWorld({renderer, scene, camera, sun,
  update(now, id, {time}) {
    const {receipts} = snow.advance(Math.floor(time * snow.rate), 2)
    surface.update()
    if (receipts.length) {
      output.textContent = `Pit depth ${Math.round(-100 * snow.heightAt(0, -0.4))} cm`
    }
  }
})
view.start()
```

Use [ground().groundSurface](engine/src/ground/surface.js) for loose material. The landscape function of the same name builds a shader. Send world X/Z in metres and heading in degrees before the target tick starts. Omit the tick to queue for the next available one. [advance](engine/src/ground/simulation.js) takes an **absolute integer tick** and a **millisecond budget**. If it returns `pending > 0`, keep advancing on subsequent frames. The mesh reads only completed ticks. Call `surface.dispose()` to remove it and release its maps.

### Share a lamp with a late joiner

Save **both files**. Stop the starter, run `node host.mjs` at the project root and open the printed loopback URL. Click to light the lamp. Open the same address in a second visible Chrome window. It should already say **Lit** and both windows should count two players. Keep both visible because browsers can pause animation frames in hidden tabs.

`host.mjs`

```js
import {startWorldServer} from './engine/server.js'
import {gamePage} from './start.js'

const {url} = await startWorldServer({
  port: Number(process.env.PORT || 6021), serve: gamePage(), rules: {maxPlayers: 2},
  scene: {
    setup(room) {
      room.lit = 0
      room.share('lamp', {getState: () => Uint8Array.of(room.lit).buffer})
    }
  },
  onInput({input}, room) {
    if (input.special && !room.lit) {
      room.lit = 1
      room.publish('lamp')
    }
  }
})
console.log(url)
```

`game/main.js`

```js
import {multiplayer} from '../engine/browser.js'

const {joinWorld} = await multiplayer()
let lit, request = false
const lamp = {setState(buffer) { lit = new Uint8Array(buffer)[0] }}
const client = joinWorld({room: 'porch', rules: {maxPlayers: 2}, states: {lamp}})
const output = document.querySelector('output')
window.onclick = () => { request = true }
function draw() {
  const {phase, error, players} = client.frame({special: request && !lit})
  const count = players.filter(p => !p.offline).length
  document.body.style.background = lit
    ? 'radial-gradient(circle, #fff9db 8%, #ffb847 9%, #63381f 25%, #172836 65%)'
    : 'radial-gradient(circle, #4f6371 8%, #172836 9%)'
  const label = lit == null ? 'Connecting' : lit ? 'Lit' : 'Click to light'
  output.textContent = phase === 'error' ? error : `${label} · Players ${count}`
  requestAnimationFrame(draw)
}
requestAnimationFrame(draw)
window.onpagehide = () => client.close()
```

The [host](engine/src/multiplayer/host.js) owns the bit. It publishes a fresh `ArrayBuffer` on change and snapshots the current value for each join. This lasts for the room's lifetime. For small, frequently changing values use `room.shared` and read `client.shared` after [frame](engine/src/multiplayer/client.js). Call it once per draw, including idle frames. In a 3D world use the world's update callback in place of this animation loop. Both sides use the default movement map here. For a custom map, pass matching bounds, spawns and rules to both.

### Grow a grove with sun shadows

The grass uses a flat `Float32Array` of **X, Y, Z in metres and scale from 0 to 1**. Each spruce also has four floats, but the fourth scales a roughly one-metre tree to its full height. Look for branch shadows crossing the grass.

`game/main.js`

```js
import {three, tsl, vegetation, world} from '../engine/browser.js'

const T = await three()
const {uniform} = await tsl()
const {grassField, spruce, sprayTexture, treeMaterial} = await vegetation()
const {createWorld, worldRenderer} = await world()
const scene = new T.Scene()
const camera = new T.PerspectiveCamera(52, innerWidth / innerHeight, 0.1, 100)
camera.position.set(2, 1.4, 8)
camera.lookAt(0, 2.1, 0)
camera.layers.enable(1) // keep layer 0 for the ground and trees

const sun = new T.DirectionalLight()
sun.position.set(-9, 8, 3)
sun.castShadow = true
Object.assign(sun.shadow.camera, {left: -10, right: 10, bottom: -10, top: 10, near: 1, far: 30})
sun.shadow.camera.updateProjectionMatrix()
const soil = new T.Mesh(new T.PlaneGeometry(80, 80), new T.MeshStandardMaterial({color: 0x647641}))
soil.rotation.x = -Math.PI / 2
soil.receiveShadow = true
scene.add(sun, sun.target, soil, new T.HemisphereLight(0xfff5dc, 0xffecd6, 1.2))

const records = new Float32Array(12000 * 4)
const random = () => T.MathUtils.seededRandom()
T.MathUtils.seededRandom(13)
for (let i = 0; i < records.length; i += 4) {
  records.set([random()*18-9, 0, random()*18-9, random()], i)
}
const grass = grassField(records, {height: [0.09, 0.27], shadows: true})
const stems = new Float32Array([-2, 0, 0, 4,  0, 0, -2, 5,  2, 0, 0, 3])
const geometry = new T.InstancedBufferGeometry().copy(spruce(0))
geometry.setAttribute('stem', new T.InstancedBufferAttribute(stems, 4))
geometry.instanceCount = stems.length / 4
const bark = new T.DataTexture(Uint8Array.of(100, 72, 51, 255), 1, 1)
bark.needsUpdate = true
const clock = uniform(0)
const canopy = treeMaterial(0, null, clock, uniform(camera.position), bark, sprayTexture())
const trees = new T.Mesh(geometry, canopy)
trees.castShadow = trees.receiveShadow = true
trees.frustumCulled = false // shader places this small batch outside its unit bounds
scene.add(grass.group, trees)

const settings = {atmosphere: 'on', shadowsize: 2048, sunbias: 'texel'}
const renderer = await worldRenderer({canvas: document.querySelector('canvas'), settings})
renderer.setSize(innerWidth, innerHeight, false)
const view = await createWorld({renderer, scene, camera, sun, settings,
  update(now, id, {time}) { clock.value = time }
})
document.querySelector('output').textContent = `${grass.count} grass clumps · 3 trees`
view.start()
```

[Grass](engine/src/grass-field.js) defaults to camera layer 1 and receives shadows without casting. [treeMaterial](engine/src/woodland.js) reads the `stem` attribute when the storage argument is null. Keep its alpha test for holes between needles. The sun's shadow camera sets coverage in metres and `shadowsize` sets resolution. The extra hemisphere light brightens the needles. Physical daylight would zero its intensity if we passed it as `fill`. For a larger stand, give each batch bounds that include its placements and wind motion. The game owns the grass meshes, tree geometry, materials and both textures.

### Wrap separate albedo and normal maps around a curved surface

This makes two tiny PNGs in memory so it runs offline. Replace the two `tile(...)` arguments to `loadAsync` with your own image URLs. Use sRGB for colour and a linear, OpenGL (+Y) normal map. Watch how the stripes change direction as one projection fades into another.

`game/main.js`

```js
import {layered, three, tsl, world} from '../engine/browser.js'

const T = await three()
const {vec2, vec3, vec4, texture, positionWorld, normalWorldGeometry} = await tsl()
const {layerSample, projectedSlope, projectedNormal} = await layered()
const {createWorld, worldRenderer} = await world()
function tile(normal) {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const ctx = c.getContext('2d')
  for (let x = 0; x < 64; x++) {
    const a = x * Math.PI / 32
    const slope = 0.5 * Math.sin(a)
    ctx.fillStyle = normal
      ? `rgb(${127.5*(1+slope)},128,${127.5*(1+Math.sqrt(1-slope*slope))})`
      : `rgb(${180+45*Math.cos(a)},109,67)`
    ctx.fillRect(x, 0, 1, 64)
  }
  return c.toDataURL()
}
const load = new T.TextureLoader()
const albedo = await load.loadAsync(tile(false))
const normal = await load.loadAsync(tile(true))
albedo.colorSpace = T.SRGBColorSpace
for (const map of [albedo, normal]) map.wrapS = map.wrapT = T.RepeatWrapping

const X = vec3(1, 0, 0), Y = vec3(0, 1, 0), Z = vec3(0, 0, 1)
const p = positionWorld.div(0.3) // metres per repeat
const w = normalWorldGeometry.abs().pow(4)
const weights = w.div(w.x.add(w.y).add(w.z))
let rgb = vec3(0), slope = vec4(0)
for (const [u, v, weight] of [[Y, Z, weights.x], [Z, X, weights.y], [X, Y, weights.z]]) {
  const uv = vec2(p.dot(u), p.dot(v))
  const color = layerSample(texture(albedo), uv)
  const sample = layerSample(texture(normal), uv)
  rgb = rgb.add(color.rgb.mul(weight))
  slope = slope.add(projectedSlope(sample, u, v).mul(weight))
}
const material = new T.MeshStandardNodeMaterial()
material.colorNode = rgb
material.normalNode = projectedNormal(vec4(slope.xyz.mul(1.4), slope.w))

const scene = new T.Scene()
const camera = new T.PerspectiveCamera(48, innerWidth / innerHeight, 0.05, 20)
camera.position.z = 3.3
const sun = new T.DirectionalLight(0xffffff, 3)
sun.position.set(2, 3, 2)
scene.add(new T.Mesh(new T.SphereGeometry(1, 96, 64), material), sun, new T.AmbientLight(0xffffff, 0.45))
const renderer = await worldRenderer({canvas: document.querySelector('canvas')})
renderer.setSize(innerWidth, innerHeight, false)
const view = await createWorld({renderer, scene, camera, sun})
document.querySelector('output').textContent = 'Triplanar · 30 cm tiles'
view.start()
```

The axes used for UVs must also go to [projectedSlope](engine/src/render/layer-sample.js). Blend all three slopes before calling `projectedNormal`, which returns the view-space normal. Increase **XYZ alone** to deepen relief. Scaling W as well cancels the gain during normalization. World-space textures stay put if the mesh moves. Dispose both maps separately from the material.

### Seat an animated actor on a moving platform

This little robot has its pelvis at the model origin. The seat is 0.5 m above the platform. Look for the visor turning while the seat and the actor move together.

`game/main.js`

```js
import {characters, three, world} from '../engine/browser.js'

const T = await three()
const {createCharacter} = await characters()
const {createWorld, worldRenderer} = await world()
const scene = new T.Scene()
const platform = new T.Group()
scene.add(platform)
function box(parent, color, size, at) {
  const m = new T.Mesh(new T.BoxGeometry(...size), new T.MeshStandardMaterial({color}))
  m.position.set(...at)
  parent.add(m)
}
box(platform, 0x324668, [1.5, 0.1, 1.6], [0, -0.05, 0.2])
box(platform, 0x667799, [0.6, 0.5, 0.45], [0, 0.25, 0])
const hips = new T.Bone(), head = new T.Bone()
hips.name = 'Hips'
head.name = 'Head'
head.position.y = 0.55
hips.add(head)
box(hips, 0xe9ae50, [0.42, 0.42, 0.24], [0, 0.21, 0])
box(head, 0xffe4bb, [0.38, 0.26, 0.3], [0, 0, 0])
box(head, 0x183045, [0.33, 0.10, 0.04], [0, 0, 0.15])
for (const x of [-0.13, 0.13]) {
  box(hips, 0xffd589, [0.095, 0.34, 0.15], [2*x, 0.22, 0])
  box(hips, 0xa2bed1, [0.15, 0.13, 0.45], [x, 0.065, 0.22])
  box(hips, 0x7393ab, [0.14, 0.50, 0.14], [x, -0.25, 0.37])
}
const clip = new T.AnimationClip('Watch', 4, [
  new T.NumberKeyframeTrack('Head.rotation[y]', [0, 2, 4], [-0.8, 0.8, -0.8])
])
const actor = await createCharacter({
  scene: platform, source: {scene: hips, animations: [clip]},
  feet: false, lean: 0, rootMotion: false
})
const y = 0.5 - actor.body.position.y

const camera = new T.PerspectiveCamera(45, innerWidth / innerHeight, 0.05, 30)
camera.position.set(1.7, 1.35, 2.4)
camera.lookAt(0, 0.6, 0.2)
const sun = new T.DirectionalLight(0xffedd6, 3)
sun.position.set(3, 4, 2)
scene.add(sun, new T.HemisphereLight(0xf5faff, 0xb3b4db, 1.3))
const renderer = await worldRenderer({canvas: document.querySelector('canvas')})
renderer.setSize(innerWidth, innerHeight, false)
const view = await createWorld({renderer, scene, camera, sun,
  update(now, id, {time, delta}) {
    platform.rotation.y = Math.sin(time) * 0.3
    actor.update(delta, {clip: 'Watch', y})
    actor.rig.head.rotation.x = 0.1 * Math.sin(time * 2)
  }
})
document.querySelector('output').textContent = 'Watch · seated actor'
view.start()
```

[Import](engine/src/characters/import.js) shifts the body's lowest point to zero. Here the original feet are at −0.5 m, so subtract the 0.5 m shift from the desired pelvis height. For a different origin, measure the seated pelvis in platform space with the actor at zero and subtract that height instead. [actor.update](engine/src/characters/index.js) advances the mixer in seconds. Apply additional joint rotations in radians afterwards, on the clone. Call `actor.dispose()` to detach the actor. The original object, geometry and materials belong to the game.

### Check which meshes use virtual geometry

The detailed knot should enter the [virtual geometry](API.md#browser-geometry) renderer on a supported device. The small moving cube stays on the ordinary path. Open the console for the admission report.

`game/main.js`

```js
import {three, world} from '../engine/browser.js'

const T = await three()
const {createWorld, worldRenderer} = await world()
const scene = new T.Scene()
const camera = new T.PerspectiveCamera(46, innerWidth / innerHeight, 0.05, 100)
camera.position.z = 5
const sun = new T.DirectionalLight(0xffedd6, 3)
sun.position.set(-3, 4, 2)
const knot = new T.Mesh(new T.TorusKnotGeometry(0.85, 0.22, 320, 64),
  new T.MeshStandardMaterial({color: 0x52b3b0}))
const cube = new T.Mesh(new T.BoxGeometry(0.3, 0.3, 0.3),
  new T.MeshStandardMaterial({color: 0xf3bc69}))
scene.add(sun, new T.AmbientLight(0xffffff, 0.75), knot, cube)

const settings = {geo: 'virtual', tau: 2, dagprogress: 'off'}
const renderer = await worldRenderer({canvas: document.querySelector('canvas'), settings})
renderer.setSize(innerWidth, innerHeight, false)
const view = await createWorld({renderer, scene, camera, sun, settings,
  geo: {virtualSkip: object => object !== knot},
  update(now, id, {time}) {
    cube.position.set(1.7 * Math.cos(time), 0, 1.7 * Math.sin(time))
    cube.rotation.y = time
    if (id === 5) {
      const {geo, effective, omitted} = view.stats()
      console.log({geo, effective, omitted})
      document.querySelector('output').textContent =
        `${effective.geo} · ${geo.live} live · ${geo.cooking ?? 0} cooking`
    }
  }
})
view.start()
```

[createWorld](engine/src/render/world-sources.js) installs and disposes the virtual renderer. Use only one per scene. `settings.tau` is the allowed projected error in pixels. Raise it to permit coarser detail. `dagprogress: 'off'` waits for initial preparation. Omit it to draw ordinary meshes while cooking. For individual exclusions you can set `mesh.userData.noVirtual = true`. Check `taken` and `live`, then `left` and `problems` for skipped meshes or failures. The game still owns the source geometry and materials.
