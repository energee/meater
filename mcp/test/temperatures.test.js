import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import WebSocket from 'ws'
import { openFeed } from '../feed.js'
import { createServer } from '../tools.js'
import { currentProbes } from '../../web/src/useSharing.js'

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
  const shared = currentProbes([live, docked, lost, { ...live, mode: 'ended' }, { mode: 'demo', session }, { mode: 'saved', session }])
  assert.deepEqual(shared, [{ ...point, time }, { id: docked.id, name: 'Roast', status: 'docked' },
    { id: lost.id, name: 'Roast', status: 'reconnecting' }])
  await app.send(...shared)
  const [first] = (await app.get()).probes
  assert.equal(first.internal, 122)
  assert.equal(first.ambient, 212)
  assert.equal(first.target, 140)
  assert.equal((await app.get('C')).probes[0].internal, 50)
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
