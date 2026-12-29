import {solarPath} from '../../engine/src/lighting/day-cycle.js'

// West is -Z and north is +X. Keep solar time independent of wave time.
export const orbit = solarPath({latitude: 35, dayOfYear: 109, south: 180})
export const initial = {minutes: 18 * 60 + 15, swell: 1.8, cloud: 'fair'}
export const maxSwell = 6
export const sea = {
  type: 'sea', level: 0, look: 'ocean', wind: [6.2, 4.4], seed: 42,
  // Independent long swell and a shorter crossing sea. Their variances
  // add to the selected significant wave height.
  swell: [
    {height: maxSwell * .96, period: 6.4, towards: [.38, 1], spread: 21},
    {height: maxSwell * .28, period: 3.72, towards: [-.67, 1], spread: 24}
  ]
}
export const weather = {
  clear: {kind: 'clear', high: 0},
  feathers: {kind: 'feathers', heap: 0},
  fair: {kind: 'fair', daily: 0, high: .36, cover: 1.15},
  towering: {kind: 'towering', daily: 0},
  broken: {kind: 'broken'},
  overcast: {kind: 'overcast'}
}
