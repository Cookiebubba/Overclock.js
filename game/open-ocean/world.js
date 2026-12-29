import {three, world} from '../../engine/browser.js'
import {skyKey} from '../../engine/src/lighting/moon.js'
import {maxSwell, orbit, sea, weather} from './environment.js'

export async function oceanWorld({canvas, camera, state, update, ready, failed}) {
  const [T, {createWorld, worldRenderer}] = await Promise.all([three(), world()])
  const scene = new T.Scene()
  const sun = new T.DirectionalLight()
  const toSun = new T.Vector3()
  const night = {moon: 'on', stars: {latitude: 35, south: 180}}
  const settings = {
    atmosphere: {aerosol: 1.2, aureole: .22}, night,
    cloudlayer: {weather: weather[state.cloud], seed: 11, raindrops: false},
    framequeue: 2, shadows: 'off', aa: 'temporal',
    grade: 'evening', expose: {mode: 'camera', max: 48, target: .085}
  }
  function light() {
    toSun.fromArray(orbit.at(state.minutes / 60))
    skyKey(toSun, night.moon, sun.position).multiplyScalar(100)
  }
  light()
  scene.add(sun, sun.target)
  const renderer = await worldRenderer({canvas, settings})
  let view, time = 0, cloud = settings.cloudlayer.weather, swell
  function resize(w, h) {
    renderer.setSize(w, h, false)
    view?.resetHistory()
  }
  function dispose() {
    view?.dispose()
    renderer.dispose()
  }
  resize(canvas.width, canvas.height)
  try {
    view = await createWorld({
      renderer, scene, camera, sun, toSun, settings,
      water: {
        ground: () => -500, bodies: [sea], ahead: 0, wind: sea.wind, wetEdges: false, clock: () => time,
        // The engine scales wind roughness with swell. Keep the wind sea
        // visible even when the long waves are low.
        surface: {shelter: 1.54}
      },
      clock: () => ({time, hour: state.minutes / 60}),
      update(now, id, {delta}) {
        time += Math.min(delta, .1)
        if (swell !== state.swell) {
          view.water.change({'sea.waves': state.swell / maxSwell}, {over: id === 1 ? 0 : .25})
          swell = state.swell
        }
        if (cloud !== weather[state.cloud]) {
          cloud = weather[state.cloud]
          view.setWeather(cloud, {over: 0, from: 'everywhere'})
        }
        light()
        update(delta, (x, z) => view.water.swell.level(x, z, time))
      },
      after(id) { if (id === 3) ready() },
      onError: failed
    })
    // Open swells only break in patches. Keep both the foam and the
    // light scattered by bubbles below it from whitening entire crests.
    const {foamGain, milk} = view.water.surface.uniforms
    foamGain.value = .066
    milk.value = .08
    view.start()
    return {resize, dispose}
  } catch (error) {
    dispose()
    throw error
  }
}
