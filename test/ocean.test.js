import assert from 'node:assert/strict'
import test from 'node:test'
import {seaState} from '../engine/src/water/sea.js'
import {maxSwell, sea} from '../game/open-ocean/environment.js'
import {capillaries, longCount, ripples, spectrum, windSea} from '../game/open-ocean/waves.js'

test('crossing swells preserve the selected significant height', () => {
  const [a, b] = sea.swell
  assert.ok(Math.abs(Math.hypot(a.height, b.height) - maxSwell) < 1e-6)
  assert.ok(a.period > b.period)
  assert.notEqual(a.towards[0] * b.towards[1], b.towards[0] * a.towards[1])
  const state = seaState({...sea, split: 13, count: longCount})
  assert.equal(state.waves.length, longCount)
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
