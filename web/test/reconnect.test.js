import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { connectProbe } from '../src/bluetooth.js'

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const device = new EventTarget()
  const temperature = new EventTarget()
  const packet = degrees => new DataView(new Int16Array([degrees * 32, 0, 0, 0, 0, 3200]).buffer)
  let attempts = 0
  let picks = 0
  let outcome = 'ready'
  device.name = 'MEATER+'
  device.gatt = {
    async connect() {
      attempts++
      if (outcome === 'missing') throw new Error('Out of range')
      if (outcome === 'timeout') return new Promise(() => {})
      this.connected = true
      return this
    },
    disconnect() { this.connected = false },
    async getPrimaryService() {
      return { async getCharacteristic(id) {
        if (!id.startsWith('7edd')) throw new Error('No battery')
        return temperature
      } }
    },
  }
  temperature.readValue = async () => packet(40 + attempts)
  temperature.startNotifications = async () => {
    if (outcome === 'setup-drop') drop()
  }
  function drop() {
    device.gatt.connected = false
    device.dispatchEvent(new Event('gattserverdisconnected'))
  }
  const original = Object.getOwnPropertyDescriptor(navigator, 'bluetooth')
  Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: {
    async requestDevice() { picks++; return device },
  } })
  const controller = new AbortController()
  t.after(() => {
    controller.abort()
    if (original) Object.defineProperty(navigator, 'bluetooth', original)
    else delete navigator.bluetooth
  })
  const readings = []
  return {
    controller, drop, readings,
    connect: () => connectProbe(p => readings.push(p.internal), () => {}, controller.signal),
    notify(degrees) {
      temperature.value = packet(degrees)
      temperature.dispatchEvent(new Event('characteristicvaluechanged'))
    },
    stats: () => ({ attempts, picks, connected: device.gatt.connected }),
    async advance(ms, next) {
      outcome = next
      t.mock.timers.tick(ms)
      await setImmediate()
    },
  }
}

test('retries the selected probe, resubscribes once and resets backoff after recovery', async t => {
  const link = setup(t)
  await link.connect()
  link.drop()
  link.notify(99)
  await link.advance(1000, 'missing')
  await link.advance(2000, 'setup-drop')
  await link.advance(4000, 'ready')
  link.notify(45)
  assert.deepEqual(link.readings, [41, 44, 45])
  link.drop()
  await link.advance(1000, 'ready')
  assert.deepEqual(link.stats(), { attempts: 5, picks: 1, connected: true })
})

for (const when of ['connected', 'waiting', 'connecting']) {
  test(`manual disconnect while ${when} ends retries and ignores late readings`, async t => {
    const link = setup(t)
    await link.connect()
    if (when !== 'connected') link.drop()
    if (when === 'connecting') await link.advance(1000, 'timeout')
    link.controller.abort()
    link.drop()
    link.notify(77)
    await link.advance(60000, 'ready')
    await link.advance(60000, 'ready')
    assert.deepEqual(link.readings, [41])
    assert.deepEqual(link.stats(), { attempts: when === 'connecting' ? 2 : 1, picks: 1, connected: false })
  })
}

test('failed initial setup does not start a retry loop', async t => {
  const link = setup(t)
  await link.advance(0, 'missing')
  await assert.rejects(link.connect(), /Out of range/)
  await link.advance(60000, 'ready')
  assert.equal(link.stats().attempts, 1)
})
