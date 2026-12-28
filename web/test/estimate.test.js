// Checks the time to target and when to take the meat out to rest.
import test from 'node:test'
import assert from 'node:assert/strict'
import { estimate, pullEstimate } from '../src/cooks.js'

// Five minutes of steady heating: every sensor gains 1°C a minute.
const cook = (sensors, ambient) => Array.from({ length: 31 }, (_, i) => {
  const now = sensors.map(value => value - (30 - i) / 6)
  return { time: i * 10000, sensors: now, internal: Math.min(...now), ambient }
})
const minutes = ms => Math.round(ms / 60000)

test('take-out comes when the average of the meat reaches the target, before the coldest spot does', () => {
  const points = cook([50, 51, 52, 53, 54], 120)
  assert.equal(minutes(estimate(points, 60)), 10)
  assert.equal(minutes(pullEstimate(points, 60)), 8)
  assert.equal(pullEstimate(points, 52), 0)
})

test('a sensor outside the meat does not bring take-out forward', () => {
  assert.equal(minutes(pullEstimate(cook([50, 51, 52, 53, 115], 120), 60)), 9) // Average 51.5.
})

test('no take-out time without a target, separate sensors or heat around the meat', () => {
  const points = cook([50, 51, 52, 53, 54], 120)
  assert.equal(pullEstimate(points, null), null)
  assert.equal(pullEstimate([], 60), null)
  assert.equal(pullEstimate(points.map(({ sensors, ...point }) => point), 60), null)
  assert.equal(pullEstimate(cook([50, 51, 52, 53, 54], 45), 60), null)
})
