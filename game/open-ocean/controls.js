import {MathUtils, Vector3} from '../../engine/node_modules/three/build/three.core.js'
import {initial, maxSwell} from './environment.js'

const byId = id => document.getElementById(id)
const mod = MathUtils.euclideanModulo
const pad = n => String(n).padStart(2, '0')

function compass() {
  const scale = byId('scale')
  const points = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
  const ticks = Array.from({length: 25}, (_, i) => {
    const tick = document.createElement('span')
    tick.style.left = (i - 12) * 18 + 'px'
    scale.append(tick)
    return tick
  })
  let last
  return yaw => {
    const angle = 270 - MathUtils.radToDeg(yaw)
    const middle = 5 * Math.round(angle / 5)
    scale.style.transform = 'translateX(' + (middle - angle) * 3.6 + 'px)'
    if (last === middle) return
    last = middle
    ticks.forEach((tick, i) => {
      const n = mod(middle + (i - 12) * 5, 360)
      tick.className = n % 15 ? '' : n % 45 ? 'major' : 'major cardinal'
      tick.textContent = n % 15 ? '' : points[n / 45] ?? n
    })
  }
}

export function flight(camera, state, signal) {
  const on = (target, type, action) => target.addEventListener(type, action, {signal})
  const heading = compass()
  const keys = new Set(), pointers = new Map()
  const velocity = new Vector3(), target = new Vector3()
  const touch = new Vector3()
  const swell = byId('swell'), time = byId('time'), cloud = byId('cloud')
  const hud = byId('hud'), show = byId('show'), fullscreen = byId('fullscreen')
  let altitude, bob = 0, idle
  swell.max = maxSwell

  function apply() {
    state.swell = swell.valueAsNumber
    state.minutes = time.valueAsNumber
    state.cloud = cloud.value
    swell.style.setProperty('--fill', state.swell / maxSwell * 100 + '%')
    const height = state.swell.toFixed(1) + ' m'
    const hour = pad(Math.floor(state.minutes / 60)) + ':' + pad(state.minutes % 60)
    byId('height').value = height
    byId('hour').value = hour
    time.setAttribute('aria-valuetext', hour)
    swell.setAttribute('aria-valuetext', height)
  }
  for (const input of [swell, time, cloud]) on(input, 'input', apply)
  function stop() {
    keys.clear()
    pointers.clear()
    velocity.set(0, 0, 0)
    touch.set(0, 0, 0)
  }
  function reset() {
    stop()
    swell.value = initial.swell
    time.value = initial.minutes
    cloud.value = initial.cloud
    apply()
    altitude = 2.2
    bob = 0
    camera.position.set(0, altitude, 0)
    camera.rotation.set(.025, -.12 * (1 - MathUtils.smoothstep(camera.aspect, .5, 1.15)), 0, 'YXZ')
    heading(camera.rotation.y)
  }
  function overhead() {
    stop()
    altitude = 900
    bob = 0
    swell.value = maxSwell
    apply()
    camera.position.set(0, altitude, 0)
    camera.rotation.set(-1.47, 0, 0, 'YXZ')
    heading(0)
  }
  function revealButton() {
    if (!hud.hidden) return
    show.classList.remove('idle')
    clearTimeout(idle)
    idle = setTimeout(() => show.classList.add('idle'), 1800)
  }
  function toggleHUD() {
    hud.hidden = !hud.hidden
    show.hidden = !hud.hidden
    revealButton()
  }
  async function toggleSize() {
    if (!document.fullscreenEnabled) return
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  }
  fullscreen.hidden = !document.fullscreenEnabled
  on(document, 'fullscreenchange', () => {
    const label = document.fullscreenElement ? 'Exit fullscreen' : 'Enter fullscreen'
    fullscreen.title = label + ' (F)'
    fullscreen.setAttribute('aria-label', label)
  })
  on(fullscreen, 'click', toggleSize)
  on(byId('reset'), 'click', reset)
  on(byId('hide'), 'click', toggleHUD)
  on(show, 'click', toggleHUD)
  on(window, 'pointermove', revealButton)
  on(window, 'blur', stop)
  on(window, 'keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (e.target === cloud && /^Key[WASDQERHF]$/.test(e.code)) e.preventDefault()
    keys.add(e.code)
    if (e.repeat) return
    if (e.code === 'KeyR') reset()
    if (e.code === 'KeyO') overhead()
    if (e.code === 'KeyH' || (e.code === 'Escape' && hud.hidden)) toggleHUD()
    if (e.code === 'KeyF') toggleSize()
  })
  on(window, 'keyup', e => keys.delete(e.code))
  // One pointer looks around. Two control flight with a drag and pinch.
  let origin
  function gesture() {
    const [a,b] = pointers.values()
    const span = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
    return new Vector3((a.clientX+b.clientX)/2, -span, (a.clientY+b.clientY)/2)
  }
  on(window, 'pointerdown', e => {
    if (e.target.tagName !== 'CANVAS' || e.button !== 0 || pointers.size === 2) return
    e.target.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId, e)
    if (pointers.size === 2) origin = gesture()
    revealButton()
  })
  on(window, 'lostpointercapture', e => {
    if (pointers.delete(e.pointerId)) touch.set(0, 0, 0)
  })
  on(window, 'pointermove', e => {
    const pointer = pointers.get(e.pointerId)
    if (!pointer) return
    pointers.set(e.pointerId, e)
    if (pointers.size === 2) {
      touch.subVectors(gesture(), origin).multiplyScalar(1/70)
      return
    }
    const speed = e.pointerType === 'touch' ? .005 : .003
    camera.rotation.y -= (e.clientX - pointer.clientX) * speed
    camera.rotation.x = MathUtils.clamp(camera.rotation.x - (e.clientY - pointer.clientY) * speed, -1.56, 1.56)
    heading(camera.rotation.y)
  })

  reset()
  if (new URLSearchParams(location.search).has('overhead')) overhead()
  return function update(delta, level) {
    const dt = Math.min(delta, .1)
    const forward = keys.has('KeyW') - keys.has('KeyS')
    const strafe = keys.has('KeyD') - keys.has('KeyA')
    const rise = keys.has('KeyE') - keys.has('KeyQ')
    const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 45 : 7
    target.set(strafe + touch.x, 0, -forward + touch.z).applyQuaternion(camera.quaternion)
    target.y += rise + touch.y
    target.clampLength(0, 1).multiplyScalar(speed)
    velocity.lerp(target, 1 - Math.exp(-13 * dt))
    camera.position.addScaledVector(velocity, dt)
    altitude = MathUtils.clamp(altitude + velocity.y * dt, .55, 900)

    // Follow long waves near the surface. Above them, hold altitude.
    const surface = level(camera.position.x, camera.position.z)
    const follow = 1 - MathUtils.smoothstep(altitude, .55, 8)
    bob = MathUtils.damp(bob, surface * follow, 3.2, dt)
    camera.position.y = Math.max(surface + .55, altitude + bob)
  }
}
