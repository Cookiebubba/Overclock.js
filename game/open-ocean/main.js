import {PerspectiveCamera} from '../../engine/node_modules/three/build/three.core.js'
import {initial} from './environment.js'
import {flight} from './controls.js'

let canvas = document.querySelector('canvas')
const loading = document.querySelector('#loading')
const events = new AbortController()
const state = {...initial}
const camera = new PerspectiveCamera(56, 1, .05, 24000)

let scene

function resize() {
  const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
  if (scene) scene.resize(w, h)
  else {
    canvas.width = w
    canvas.height = h
  }
}
function ready() {
  loading.classList.add('done')
}
function failed(error) {
  console.error(error)
  loading.firstElementChild.textContent = 'Could not start the ocean. Check that hardware acceleration and WebGL2 are enabled in your browser.'
  loading.classList.remove('done')
}

async function start() {
  resize()
  const update = flight(camera, state, events.signal)
  const forceGL = new URLSearchParams(location.search).has('webgl2')
  const adapter = forceGL ? null : await navigator.gpu?.requestAdapter({powerPreference: 'high-performance'}).catch(() => null)
  if (adapter && !adapter.info?.isFallbackAdapter && adapter.limits.maxSampledTexturesPerShaderStage >= 20) {
    try {
      const {oceanWorld} = await import('./world.js')
      scene = await oceanWorld({canvas, camera, state, update, ready, failed})
    } catch (error) {
      // A canvas bound to a GPU device can't be reused for WebGL.
      console.warn('Switching the ocean to WebGL2', error)
      const next = canvas.cloneNode()
      canvas.replaceWith(next)
      canvas = next
    }
  }
  if (!scene) {
    const {oceanGL} = await import('./webgl.js')
    scene = oceanGL({canvas, camera, state, update, ready})
  }
  resize()
  window.addEventListener('resize', resize, {signal: events.signal})
  window.addEventListener('pagehide', e => {
    if (!e.persisted) {
      events.abort()
      scene.dispose()
    }
  })
}
start().catch(failed)
