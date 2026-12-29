// On HTTP and devices without WebGPU, use the same sun, weather definitions
// and Overclock sea spectrum with the engine's bundled WebGL renderer.
import * as T from '../../engine/node_modules/three/build/three.module.js'
import {seaState, seaAt, wander, SWELLS} from '../../engine/src/water/sea.js'
import {weatherNumbers} from '../../engine/src/clouds/kinds.js'
import {sea, orbit, maxSwell, weather} from './environment.js'
import {cloudShader, noiseVolume, skyShader} from './sky.js'
import {capillaries, longCount, oceanShader, ripples, spectrum, surfaceVertex, windSea, windShader} from './waves.js'

const screenVertex = `
varying vec2 coord;
varying vec3 sight;
void main() {
  coord = uv;
  vec2 lens = vec2(projectionMatrix[0][0], projectionMatrix[1][1]);
  sight = vec3((uv*2.-1.)/lens,-1.)*mat3(viewMatrix);
  gl_Position = vec4(position.xy, 0., 1.);
}
`

export function oceanGL({canvas, camera, state, update, ready}) {
  camera.far = 130000
  camera.updateProjectionMatrix()
  const renderer = new T.WebGLRenderer({canvas, alpha: false, powerPreference: 'high-performance'})
  const gl = renderer.getContext(), debug = gl.getExtension('WEBGL_debug_renderer_info')
  const software = debug && /swiftshader|llvmpipe/i.test(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL))
  const light = software || matchMedia('(pointer:coarse)').matches
  // The wind patches below cover waves up to 12 m. Leave longer waves
  // discrete so seaAt and the vertex shader use the same components.
  const longSea = seaState({...sea, split: 13, count: longCount})
  const water = seaAt({state: longSea})
  const free = []
  function keep(item) {free.push(item); return item}
  function target(width, height, wrapT = T.RepeatWrapping, count = 1) {
    return keep(new T.WebGLRenderTarget(width, height, {
      count, depthBuffer: false, wrapS: T.RepeatWrapping, wrapT,
      minFilter: T.LinearMipmapLinearFilter, generateMipmaps: true
    }))
  }
  const width = software ? 1024 : light ? 2048 : 3584
  const sky = target(width, width / 4, T.ClampToEdgeWrapping)
  const sun = new T.Vector3(), noise = keep(noiseVolume(T))
  const params = new T.Vector4(), wind = new T.Vector2()
  const elapsed = {value: 0}, height = {value: state.swell / maxSwell}
  const waves = longSea.waves.map(() => new T.Vector4())
  const shared = {sun: {value: sun}, seconds: elapsed, clouds: {value: params}}
  const lighting = {...shared, sky: {value: sky.texture}}
  const quad = keep(new T.PlaneGeometry(2, 2))
  function mesh(fragmentShader, uniforms, geometry = quad, vertexShader = screenVertex) {
    const material = keep(new T.ShaderMaterial({
      vertexShader, fragmentShader, uniforms, side: T.DoubleSide,
      depthTest: geometry !== quad, depthWrite: geometry !== quad
    }))
    const object = new T.Mesh(geometry, material)
    object.frustumCulled = false
    return object
  }
  const atmosphere = mesh(cloudShader, {...shared, noiseMap: {value: noise}, wind: {value: wind}})
  function band(spec) {
    const side = light ? spec.pixels / 2 : spec.pixels
    const tile = target(side, side, T.RepeatWrapping, spec.range ? 2 : 1)
    // Only the broad wind spectrum needs a full mip chain. The other
    // bands are filtered by grid spacing or projected pixel size.
    for (const texture of tile.textures) {
      if (spec === windSea && texture === tile.texture) continue
      texture.generateMipmaps = false
      texture.minFilter = T.LinearFilter
    }
    const field = mesh(windShader, {
      seconds: elapsed, ...spectrum(spec, sea.wind),
      sharpness: {value: spec.chop}, extent: {value: spec.range}
    })
    if (spec.range) field.material.defines.DISPLACE = 1
    return {tile, field, slope: {value: tile.texture}, offset: {value: tile.textures[1]}}
  }
  const chop = band(windSea), ripple = band(ripples), tiny = band(capillaries)
  const background = mesh(skyShader, lighting)
  const rows = light ? 152 : 280
  const grid = keep(new T.PlaneGeometry(1, 1, light ? 224 : 432, rows))
  const surface = mesh(oceanShader, {
    ...lighting, swell: height, longWaves: {value: waves},
    rows: {value: rows}, motion: chop.offset, lift: ripple.offset,
    chop: chop.slope, ripple: ripple.slope, capillary: tiny.slope
  }, grid, surfaceVertex)
  const scene = new T.Scene()
  background.renderOrder = -1
  scene.add(background, surface)

  let last, cloud, minutes, skyTime = -Infinity
  const eye = new T.Vector3()
  const mood = new Float64Array(8)
  function draw(target, object) {
    renderer.setRenderTarget(target)
    renderer.render(object, camera)
  }
  function frame(now) {
    const first = last === undefined
    const dt = Math.min(.1, (now - (last ?? now)) / 1000)
    last = now
    const t = elapsed.value += dt
    height.value = T.MathUtils.damp(height.value, state.swell / maxSwell, 10, dt)
    update(dt, (x, z) => water.level(x, z, t, height.value))
    const {x, z} = camera.position
    // Evaluate the engine's slow variations at the eye. Shorter crests
    // ride on these waves in the vertex shader.
    wander(x, z, mood)
    longSea.waves.forEach((w, i) => {
      const [group, a, b, c, d] = w.wander
      const u = mood[2 * group], v = mood[2 * group + 1]
      const phase = w.phase + a * u + b * v - w.omega * t
      const amplitude = w.amplitude * (c * u + d * v + 1 / Math.hypot(1, SWELLS))
      waves[i].set(w.k * w.x, w.k * w.z, phase, amplitude)
    })
    if (cloud !== state.cloud || minutes !== state.minutes ||
        camera.position.distanceTo(eye) > 12 || t - skyTime > (software ? 4 : .25)) {
      cloud = state.cloud
      minutes = state.minutes
      sun.fromArray(orbit.at(minutes / 60))
      const w = weatherNumbers(weather[cloud])
      params.set(w.heap, w.layer, w.high, w.tall)
      wind.fromArray(w.wind)
      eye.copy(camera.position)
      skyTime = t
      draw(sky, atmosphere)
    }
    draw(chop.tile, chop.field)
    draw(ripple.tile, ripple.field)
    draw(tiny.tile, tiny.field)
    draw(null, scene)
    if (first) ready()
  }
  function resize(w, h) {
    const scale = Math.min(devicePixelRatio, 2, Math.sqrt((software ? 440000 : light ? 1250000 : 3200000) / (w * h)))
    renderer.setSize(Math.round(w * scale), Math.round(h * scale), false)
  }
  resize(canvas.width, canvas.height)
  renderer.setAnimationLoop(frame)
  return {
    resize,
    dispose() {
      renderer.setAnimationLoop(null)
      free.forEach(item => item.dispose())
      renderer.dispose()
    }
  }
}
