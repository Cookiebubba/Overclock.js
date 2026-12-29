import assert from 'node:assert/strict'
import test from 'node:test'
import {seaState, wander} from '../engine/src/water/sea.js'
import {maxSwell, sea} from '../game/open-ocean/environment.js'
import {capillaries, longCount, ripples, spectrum, swellUniforms, waterGrid, windSea} from '../game/open-ocean/waves.js'

test('crossing swells preserve the selected significant height', () => {
  const [a, b] = sea.swell
  assert.ok(Math.abs(Math.hypot(a.height, b.height) - maxSwell) < 1e-6)
  assert.ok(a.period > b.period)
  assert.notEqual(a.towards[0] * b.towards[1], b.towards[0] * a.towards[1])
  const state = seaState({...sea, split: 13, count: longCount})
  assert.equal(state.waves.length, longCount)
})

test('WebGL swell variations match the engine across a wide view', () => {
  const {waves} = seaState({...sea, split: 13, count: longCount})
  const {patterns, phases, bends} = swellUniforms(waves)
  for (const [x, z] of [[0, 0], [837, -241], [-604, 921]]) {
    const expected = wander(x, z)
    const terms = patterns.value
    for (let i = 0; i < expected.length; i++) {
      let sum = 0
      for (let j = 9*i; j < 9*i + 9; j += 3) {
        sum += Math.sin(terms[j]*x + terms[j+1]*z + terms[j+2])
      }
      assert.ok(Math.abs(.8164966*sum - expected[i]) < 1e-5)
    }
  }
  waves.forEach((wave, i) => {
    assert.equal(phases.value[3*i+2], wave.wander[0])
    assert.deepEqual(bends.value.subarray(4*i, 4*i+4), Float32Array.from(wave.wander.slice(1)))
  })
})

test('the water grid covers the visible sea from the surface to 900 m', () => {
  const fov = 56 * Math.PI / 180
  for (const height of [.55, 2.2, 45, 330, 900]) {
    for (const pitch of [.025, -.48, -.55, -1.15, -1.56]) {
      for (const swell of [0, maxSwell]) {
        const [start, span, tail, scale] = waterGrid(height, pitch, fov, swell)
        const row = u => scale * Math.sinh(start + span*u + tail*u**6)
        const near = height / Math.tan(fov/2 - pitch)
        const far = -pitch <= fov/2 ? Math.sqrt(12742000*height) : height / Math.tan(-pitch - fov/2)
        assert.ok(row(0) <= near && row(1) >= far)
        assert.ok(scale > 0 && span > 0 && tail >= 0)
        if (pitch === -1.56) {
          // Keep at least ten rows per dominant wavelength even at the edges.
          const length = 9.81 * sea.swell[0].period**2 / (2*Math.PI)
          assert.ok(row(1) - row(247/248) < length/10)
        }
      }
    }
  }
})

for (const band of [windSea, ripples, capillaries]) {
  test(`the ${band.size} m patch repeats seamlessly and preserves RMS slope`, () => {
    const field = spectrum(band, sea.wind)
    assert.deepEqual(spectrum(band, sea.wind), field)
    const waves = field.waves.value, coefficients = field.coefficients.value
    let variance = 0
    for (let i = 0; i < waves.length; i += 4) {
      const [x, z, omega] = waves.subarray(i)
      const [dx, dz, slope, height] = coefficients.subarray(i)
      const cycles = Math.hypot(x, z)
      assert.ok(Number.isInteger(x) && Number.isInteger(z) && cycles > 0)
      assert.ok(Math.hypot(dx - x / cycles, dz - z / cycles) < 1e-6)
      const k = 2 * Math.PI * cycles / band.size
      assert.ok(Math.abs(slope - height * k) < 1e-6)
      assert.ok(Math.abs(omega ** 2 / (9.81 * k + .000074 * k ** 3) - 1) < 1e-6)
      variance += slope ** 2 / 2
    }
    assert.ok(Math.abs(Math.sqrt(variance) - band.strength) < 1e-6)
  })
}
