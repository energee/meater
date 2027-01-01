import test from 'node:test'
import assert from 'node:assert/strict'
import { browserTools } from '../src/useWebMcp.js'
import { currentProbes } from '../src/useSharing.js'

function setup() {
  const time = Date.now() - 2000
  const points = [0, 1, 2].map(i => ({ time: time - (2 - i) * 60000, internal: 48 + i, ambient: 102 - i }))
  const session = { start: points[0].time, name: 'Roast', target: 60, points }
  const slot = { id: 'a', mode: 'live', device: {}, session }
  const feed = { events: new EventTarget(), sessions: new Map(), unit: 'C' }
  const lifetime = new AbortController()
  const tools = Object.fromEntries(browserTools(feed, lifetime.signal).map(tool => [tool.name, tool.execute]))
  function update(...slots) {
    feed.probes = currentProbes(slots)
    feed.sessions = new Map(slots.map(slot => [slot.id, slot.session]))
    feed.events.dispatchEvent(new Event('update'))
  }
  update(slot)
  return { tools, time, slot, session, update, lifetime }
}

test('browser status uses the dashboard unit, continuous trends and cook rest time', async () => {
  const { tools, time, session } = setup()
  const { probes: [probe] } = await tools.get_cook_status()
  assert.equal(probe.internal, 50)
  assert.equal(probe.ambient, 100)
  assert.equal(probe.target, 60)
  assert.equal(probe.elapsedSeconds, 120)
  assert.equal(probe.estimatedFinishAt, new Date(time + 600000).toISOString())
  session.plan = { cut: 'Steak', minutes: 5 }
  const { probes: [converted] } = await tools.get_cook_status({ unit: 'F' })
  assert.equal(converted.internal, 122)
  assert.equal(converted.target, 140)
  assert.equal(converted.internalPerMinute, 1.8)
  assert.equal(converted.ambientPerMinute, -1.8)
  assert.equal(converted.estimatedFinishAt, new Date(time + 900000).toISOString())
  session.restUntil = time + 180000
  const { probes: [resting] } = await tools.get_cook_status()
  assert.equal(resting.stage, 'resting')
  assert.equal(resting.estimatedFinishAt, new Date(session.restUntil).toISOString())
})

test('a gap resets trends and estimates; stale and non-live data never masquerade as current', async () => {
  const { tools, slot, session, update } = setup()
  session.points.splice(1, 1)
  const [probe] = (await tools.get_cook_status()).probes
  assert.equal(probe.estimatedFinishAt, null)
  assert.equal(probe.internalPerMinute, null)
  session.points.at(-1).time -= 60000
  update(slot, { ...slot, id: 'b', caseStatus: { probe: 'docked' } })
  assert.deepEqual((await tools.get_temperatures()).probes, [
    { id: 'a', name: 'Roast', status: 'stale' }, { id: 'b', name: 'Roast', status: 'docked' },
  ])
  update({ mode: 'demo', session }, { mode: 'saved', session }, { ...slot, mode: 'ended' })
  assert.deepEqual((await tools.get_temperatures()).probes, [])
  assert.deepEqual((await tools.get_temperature_history({ probeId: 'a' })).samples, [])
})

test('history is paged without duplicate timestamps, with units and bounded responses', async () => {
  const { tools, time } = setup()
  const history = tools.get_temperature_history
  const recent = await history({ probeId: 'a', limit: 2, unit: 'F' })
  assert.deepEqual(recent.samples.map(p => p.time), [time - 60000, time])
  assert.equal(recent.samples[1].ambient, 212)
  const older = await history({ probeId: 'a', before: recent.nextBefore })
  assert.deepEqual(older.samples, [{ time: time - 120000, internal: 48, ambient: 102 }])
  assert.equal(older.nextBefore, null)
  await assert.rejects(history({ probeId: 'a', limit: 301 }), RangeError)
})

test('browser waits respect selected probe, threshold, cancellation and losing the tab', async () => {
  const { tools, slot, update, session, time, lifetime } = setup()
  const wait = tools.wait_for_temperature
  const pending = wait({ probeId: 'a', threshold: 125, unit: 'F' })
  const next = wait({ probeId: 'a' })
  update(slot, { ...slot, id: 'b', session: { ...session, points: [{ time: time + 500, internal: 80, ambient: 100 }] } })
  session.points.push({ time: time + 1000, internal: 52, ambient: 95 })
  update(slot)
  assert.equal((await pending).reason, 'threshold_met')
  assert.equal((await next).probes[0].internal, 52)
  const controller = new AbortController()
  const cancelled = wait({ probeId: 'a' }, { signal: controller.signal })
  controller.abort()
  assert.equal((await cancelled).reason, 'cancelled')
  const drop = wait({ probeId: 'a' })
  update({ ...slot, mode: 'reconnecting' })
  assert.equal((await drop).reason, 'reconnecting')
  update(slot)
  const closed = wait({ probeId: 'a' })
  lifetime.abort()
  assert.equal((await closed).reason, 'cancelled')
})
