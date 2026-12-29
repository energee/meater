// Checks the time to target and when to take the meat out to rest.
import test from 'node:test'
import assert from 'node:assert/strict'
import { cuts, estimate, pullEstimate, pullWait } from '../src/cooks.js'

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

test('guided carryover cannot trigger below a whole cut minimum or ahead of a poultry target', () => {
  const steak = { cut: 'Steak' }
  const heating = cook([62, 70, 71, 72, 73], 120)
  assert.equal(pullWait(heating, 68, steak), 60000)
  const ready = cook([63, 70, 71, 72, 73], 120)
  assert.equal(pullWait(ready, 68, steak), 0)
  assert.equal(minutes(pullWait(ready, 74, { cut: 'Chicken breast' })), 11)
})

test('custom targets and single-sensor probes wait for the coldest reading', () => {
  const points = cook([65, 70, 71, 72, 73], 120)
  assert.equal(minutes(pullWait(points, 68, { cut: null })), 3)
  const single = points.map(({ internal, time }) => ({ internal, time }))
  assert.equal(minutes(pullWait(single, 68, { cut: 'Steak' })), 3)
  assert.equal(pullWait(single, 65, { cut: 'Steak' }), 0)
})

test('rare and medium rare wait for the coldest sensor, not predicted carryover', () => {
  for (const cut of ['Steak', 'Beef roast', 'Lamb chop', 'Leg of lamb']) {
    for (const [choice, fahrenheit] of [['Rare', 125], ['Medium rare', 135]]) {
      const target = cuts[cut].choices[choice]
      const c = (fahrenheit - 32) / 1.8
      assert.equal(minutes(pullWait(cook([c - 1, c + 3, c + 4], 120), target, { cut })), 1)
      assert.equal(pullWait(cook([c, c + 3, c + 4], 120), target, { cut }), 0)
    }
  }
})

test('brisket and pork shoulder use the coldest reading for tenderness checks', () => {
  const points = cook([90, 94, 95, 96, 97], 120)
  for (const cut of ['Brisket', 'Pork shoulder']) {
    assert.equal(minutes(pullWait(points, 93, { cut })), 3)
  }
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
