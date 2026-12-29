import test from 'node:test'
import assert from 'node:assert/strict'
import { combinedHistory, singleHistory } from '../src/history.js'

function slot(number, name, samples) {
  const points = samples.map(([time, internal]) => ({ time, internal, ambient: internal + 50 }))
  return { number, session: { name, points } }
}

const steak = slot(1, 'Steak', [[1200, 35], [2800, 36], [92000, 44]])
const chicken = slot(2, 'Chicken', [[2100, 50], [3500, 51], [52000, 60]])

test('simultaneous histories align by second and separate runs across a lost link', () => {
  const { data, lines } = combinedHistory([steak, chicken], 'All', 'C', 'internal')
  const [first, resumed, other] = lines
  assert.deepEqual(lines.map(line => line.name), ['Steak', 'Steak', 'Chicken'])
  assert.deepEqual(data.map(row => row.time), [1000, 2000, 3000, 52000, 92000])
  assert.equal(data[1][first.key], 36)
  assert.equal(data[1][other.key], 50)
  assert.equal(data[2][first.key], undefined)
  assert.equal(data[4][resumed.key], 44)
})

test('combined ranges use the most recent selected probe and convert ambient readings', () => {
  const later = slot(3, 'Roast', [[1200000, 40]])
  const { data, lines } = combinedHistory([chicken, later], '15m', 'F', 'ambient')
  assert.deepEqual(lines.map(line => line.name), ['Roast'])
  assert.equal(data[0][lines[0].key], 194)
  const isolated = combinedHistory([chicken], '15m', 'C', 'ambient')
  assert.equal(isolated.data.at(-1)[isolated.lines[0].key], 110)
})

test('single history keeps subsecond timestamps and both peaks during downsampling', () => {
  const points = Array.from({ length: 1500 }, (_, i) => ({ time: i * 1000 + 123, internal: i === 2 ? 55 : 30, ambient: i === 3 ? 200 : 100 }))
  const data = singleHistory(points, 'All', 'C')
  assert.equal(data.find(p => p.time === 2123).internal, 55)
  assert.equal(data.find(p => p.time === 3123).ambient, 200)
  assert.equal(singleHistory(steak.session.points, 'All', 'C').at(-2).internal, undefined)
})
