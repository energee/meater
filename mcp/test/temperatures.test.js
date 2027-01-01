import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import WebSocket from 'ws'
import { openFeed } from '../feed.js'
import { createServer } from '../tools.js'
import { activeFeed, publishFeed } from '../../web/src/useSharing.js'

const origin = 'https://energ.ee'
const id = crypto.randomUUID()
const point = { id, name: 'Roast', status: 'live', internal: 50, ambient: 100, target: 60 }

async function setup(t) {
  const feed = await openFeed(0)
  t.after(() => feed.close())
  const [a, b] = InMemoryTransport.createLinkedPair()
  const server = createServer(feed)
  const client = new Client({ name: 'test', version: '1' })
  await server.connect(a)
  await client.connect(b)
  t.after(() => client.close())
  const url = `ws://127.0.0.1:${feed.port}/temperatures`
  const socket = new WebSocket(url, { origin })
  await once(socket, 'open')
  async function call(name, args) {
    const reply = await client.callTool({ name, arguments: args })
    assert.ok(!reply.isError, reply.content[0].text)
    return reply.structuredContent
  }
  return {
    socket,
    async send(...probes) {
      socket.send(JSON.stringify(probes))
      await once(feed.events, 'update')
    },
    async share(...slots) {
      publishFeed(socket, activeFeed(slots))
      await once(feed.events, 'update')
    },
    history: args => call('get_temperature_history', { probeId: id, ...args }),
    status: (args = {}) => call('get_cook_status', args),
    get: (unit = 'F') => call('get_temperatures', { unit }),
    wait: args => call('wait_for_temperature', { probeId: id, ...args }),
  }
}

test('publishes only current physical readings and masks disconnected and docked probes', async t => {
  const app = await setup(t)
  assert.equal((await app.get()).sharing, false)
  const time = Date.now()
  const session = { name: 'Roast', target: 60, points: [{ internal: 10 }, { time, internal: 50, ambient: 100 }] }
  const live = { id, mode: 'live', session, device: { id: 'private' } }
  const docked = { ...live, id: crypto.randomUUID(), caseStatus: { probe: 'docked' } }
  const lost = { ...live, id: crypto.randomUUID(), mode: 'reconnecting' }
  const { probes: shared } = activeFeed([live, docked, lost, { ...live, mode: 'ended' }, { mode: 'demo', session }, { mode: 'saved', session }])
  assert.deepEqual(shared, [{ ...point, time }, { id: docked.id, name: 'Roast', status: 'docked' },
    { id: lost.id, name: 'Roast', status: 'reconnecting' }])
  await app.send(...shared)
  const [first] = (await app.get()).probes
  assert.equal(first.internal, 122)
  assert.equal(first.ambient, 212)
  assert.equal(first.target, 140)
  assert.equal((await app.get('C')).probes[0].internal, 50)
})

test('history includes earlier samples, pages backwards and excludes inactive cooks', async t => {
  const app = await setup(t)
  assert.equal((await app.history()).sharing, false)
  const time = Date.now() - 1000
  const points = Array.from({ length: 301 }, (_, i) => ({
    time: time - (300 - i) * 1000, internal: 50, ambient: 100, sensors: [51, 52],
  }))
  const session = { start: points[0].time, name: 'Roast', target: 60, points }
  const slot = { id, device: { id: 'private' }, mode: 'live', session }
  await app.share(slot)
  const recent = await app.history({ limit: 300 })
  assert.equal(recent.samples.length, 300)
  assert.deepEqual(recent.samples.at(-1), { time, internal: 122, ambient: 212 })
  assert.equal(recent.nextBefore, points[1].time)
  const older = await app.history({ before: recent.nextBefore, unit: 'C' })
  assert.deepEqual(older.samples, [{ time: points[0].time, internal: 50, ambient: 100 }])
  assert.equal(older.nextBefore, null)
  await assert.rejects(app.history({ limit: 301 }), /300/)
  await app.share({ ...slot, mode: 'ended' }, { id, mode: 'demo', session }, { id, mode: 'saved', session })
  assert.deepEqual(await app.history(), { sharing: true, status: 'probe_unavailable', samples: [] })
  assert.deepEqual((await app.status()).probes, [])
})

test('status uses the active cook’s rest plan and trends alongside concurrent history requests', async t => {
  const app = await setup(t)
  assert.equal((await app.status()).sharing, false)
  const time = Date.now() - 1000
  const points = [0, 1, 2].map(i => ({ time: time - (2 - i) * 60000, internal: 48 + i, ambient: 102 - i }))
  const session = { start: points[0].time, name: 'Roast', points, target: 60, plan: { cut: 'Steak', minutes: 5 } }
  const slot = { id, device: {}, mode: 'live', session }
  await app.share(slot)
  const [status, page] = await Promise.all([app.status(), app.history({ unit: 'C' })])
  assert.deepEqual(page.samples, points)
  const [probe] = status.probes
  assert.equal(probe.stage, 'cooking')
  assert.equal(probe.cut, 'Steak')
  assert.equal(probe.internalPerMinute, 1.8)
  assert.equal(probe.ambientPerMinute, -1.8)
  assert.equal(probe.estimatedFinishAt, new Date(time + 900000).toISOString())
  session.restUntil = time + 180000
  await app.share(slot)
  const [rest] = (await app.status({ unit: 'C' })).probes
  assert.equal(rest.stage, 'resting')
  assert.equal(rest.internalPerMinute, 1)
  assert.equal(rest.estimatedFinishAt, new Date(session.restUntil).toISOString())
  session.points = points.slice(0, 2)
  await app.share(slot)
  assert.deepEqual((await app.status()).probes, [{ id, name: 'Roast', status: 'stale' }])
  assert.equal((await app.history()).status, 'stale')
})

test('stopping sharing clears in-flight requests without serving cached history or estimates', async t => {
  const app = await setup(t)
  await app.send({ ...point, time: Date.now() })
  const requested = once(app.socket, 'message')
  const pending = app.history()
  await requested
  app.socket.close()
  const response = await pending
  assert.equal(response.sharing, false)
  assert.deepEqual(response.samples, [])
  assert.equal((await app.status()).sharing, false)
})

test('a mismatched history reply is rejected instead of showing another probe’s readings', async t => {
  const app = await setup(t)
  await app.send({ ...point, time: Date.now() })
  app.socket.once('message', data => {
    const { requestId } = JSON.parse(data)
    app.socket.send(JSON.stringify({ requestId, result: {
      probeId: crypto.randomUUID(), status: 'live', unit: 'F', samples: [], nextBefore: null,
    } }))
  })
  await assert.rejects(app.history(), /Invalid response/)
})

test('stale samples never trigger temperature thresholds or appear as current readings', async t => {
  const app = await setup(t)
  await app.send({ ...point, time: Date.now() - 61000 })
  const response = await app.wait({ threshold: 100 })
  assert.equal(response.reason, 'stale')
  assert.deepEqual(response.probes, [{ id, name: 'Roast', status: 'stale' }])
})

test('follows only the selected probe, including a falling ambient threshold and loss of sharing', async t => {
  const app = await setup(t)
  const time = Date.now() - 5000
  await app.send({ ...point, time })
  assert.equal((await app.wait({ threshold: 122 })).reason, 'threshold_met')
  const next = app.wait({})
  const cooling = app.wait({ field: 'ambient', unit: 'C', direction: 'at_most', threshold: 90 })
  await setImmediate()
  await app.send({ ...point, time }, { ...point, time, id: crypto.randomUUID(), ambient: 80 })
  await app.send({ ...point, time: time + 1000, internal: 55 })
  assert.equal((await next).probes[0].internal, 131)
  await app.send({ ...point, time: time + 2000, ambient: 90 })
  const cooled = await cooling
  assert.equal(cooled.reason, 'threshold_met')
  assert.equal(cooled.probes[0].ambient, 90)
  const pending = app.wait({ threshold: 150 })
  await setImmediate()
  app.socket.close()
  const stopped = await pending
  assert.equal(stopped.reason, 'sharing_stopped')
  assert.deepEqual(stopped.probes, [])
})

test('a wait times out without reporting a false threshold crossing', async t => {
  const app = await setup(t)
  await app.send({ ...point, time: Date.now() })
  const response = await app.wait({ threshold: 140, timeoutSeconds: 1 })
  assert.equal(response.reason, 'timeout')
  assert.equal(response.probes[0].internal, 122)
})

test('rejects untrusted origins, a second publisher and malformed samples', async t => {
  const feed = await openFeed(0)
  t.after(() => feed.close())
  const url = `ws://127.0.0.1:${feed.port}/temperatures`
  const blocked = new WebSocket(url, { origin: 'https://example.org' })
  await assert.rejects(once(blocked, 'open'), /401/)
  const publisher = new WebSocket(url, { origin })
  await once(publisher, 'open')
  const other = new WebSocket(url, { origin })
  await assert.rejects(once(other, 'open'), /401/)
  publisher.send(JSON.stringify([{ ...point, internal: 'not a temperature' }]))
  const [code] = await once(publisher, 'close')
  assert.equal(code, 1008)
  assert.equal(feed.probes, null)
})
