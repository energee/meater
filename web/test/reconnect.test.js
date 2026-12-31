import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { connectProbe, rememberedProbe, requestProbe } from '../src/bluetooth.js'
import { bucket } from '../src/cooks.js'

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const device = new EventTarget()
  const temperature = new EventTarget()
  const packet = degrees => new DataView(new Int16Array([degrees, 60, 61, 62, 63, 100].map(c => c * 32)).buffer)
  let attempts = 0
  let picks = 0
  let outcome = 'ready'
  let probeState = null // null: no case characteristics, as on the original MEATER.
  let signal = -25
  const bytes = (...values) => new DataView(Uint8Array.from(values).buffer)
  const state = { reads: 0, async readValue() { this.reads++; return bytes(probeState) } }
  const rssi = { async readValue() { return new DataView(Int8Array.of(signal).buffer) } }
  let caseBytes = [85, 0, 15]
  const caseBattery = { async readValue() { return bytes(...caseBytes) } }
  const battery = { async readValue() { return probeState === 8 ? bytes(0, 0, 0, 0, 0) : bytes(99, 188, 9, 0, 0) } }
  device.name = 'MEATER+'
  device.id = 'probe-id'
  const scans = []
  device.watchAdvertisements = async ({ signal }) => {
    scans.push(signal)
    if (outcome === 'blocked-scan') throw new DOMException('Scanning blocked', 'NotAllowedError')
  }
  device.gatt = {
    async connect() {
      attempts++
      if (outcome === 'missing') throw new DOMException('Out of range', 'NetworkError')
      if (outcome === 'undiscovered' || outcome === 'blocked-scan') {
        throw new DOMException('Bluetooth Device is no longer in range.', 'NetworkError')
      }
      if (outcome === 'denied') throw new DOMException('Permission revoked', 'SecurityError')
      if (outcome === 'timeout') return new Promise(() => {})
      this.connected = true
      return this
    },
    disconnect() { this.connected = false },
    async getPrimaryService() {
      return { async getCharacteristic(id) {
        if (probeState !== null && id.startsWith('e03c')) return state
        if (probeState !== null && id.startsWith('370a')) return rssi
        if (probeState !== null && id.startsWith('22db')) {
          if (!caseBytes) throw new DOMException('No case battery', 'NotFoundError')
          return caseBattery
        }
        if (probeState !== null && id.startsWith('2adb')) return Object.assign(new EventTarget(), battery)
        if (!id.startsWith('7edd')) throw new Error('No battery')
        return temperature
      } }
    },
  }
  temperature.readValue = async () => probeState === 8 ? bytes() : probeState === 1 ? packet(99) : packet(40 + attempts)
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
    async getDevices() { return [{ id: 'other-probe' }, device] },
  } })
  const controller = new AbortController()
  t.after(() => {
    controller.abort()
    if (original) Object.defineProperty(navigator, 'bluetooth', original)
    else delete navigator.bluetooth
  })
  const readings = []
  const packets = []
  const errors = []
  const retries = []
  const links = []
  const charges = []
  const bars = []
  const signals = []
  return {
    controller, drop, readings, errors, retries, packets, links, charges, bars, signals, state, scans,
    advertise() {
      outcome = 'ready'
      device.dispatchEvent(new Event('advertisementreceived'))
    },
    disableScan() { delete device.watchAdvertisements },
    probe(value) { probeState = value },
    signal(value) { signal = value },
    chargeCase(...values) { caseBytes = values.length ? values : null },
    async connect({ saved, retry = true } = {}) {
      const selected = saved ? await rememberedProbe(saved) : await requestProbe()
      await connectProbe(selected, {
        onReading(p) { packets.push(p); readings.push(p.internal) },
        onCase(status) { links.push(status.probe); charges.push(status.battery); bars.push(status.bars); signals.push(status.signal) },
        onRetry(error) { retries.push(error?.message); return retry },
        onError: e => errors.push(e.message),
        signal: controller.signal,
      })
    },
    notify(degrees) {
      temperature.value = degrees instanceof DataView ? degrees : packet(degrees)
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

test('Pro notifications keep five signed sensors in tip order, separate from ambient', async t => {
  const link = setup(t)
  await link.connect()
  link.notify(new DataView(Uint8Array.of(0, 5, 224, 255, 16, 4, 0, 0, 32, 6, 0, 25).buffer))
  const point = link.packets.at(-1)
  assert.deepEqual(point.sensors, [40, -1, 32.5, 0, 49])
  assert.equal(point.internal, -1)
  assert.equal(point.ambient, 200)
  link.notify(new DataView(new Int16Array([60, 61, 62, 63, 58, 20].map(c => c * 32)).buffer))
  assert.equal(link.packets.at(-1).internal, 58)
  link.notify(new DataView(new Int16Array([60, 61, 62, 63, 60, 20].map(c => c * 32)).buffer))
  assert.equal(link.packets.at(-1).internal, 60)
  link.notify(new DataView(Uint8Array.of(120, 2, 48, 0, 48, 0).buffer))
  assert.deepEqual(link.packets.at(-1), { internal: 40, ambient: 40, battery: null })
})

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

test('waits for a busy remembered probe and does not open the picker', async t => {
  const link = setup(t)
  await link.advance(0, 'missing')
  await link.connect({ saved: 'probe-id' })
  assert.match(link.retries[0], /MEATER\+.*Out of range/)
  await link.advance(1000, 'ready')
  assert.deepEqual(link.readings, [42])
  assert.deepEqual(link.stats(), { attempts: 2, picks: 0, connected: true })
  assert.equal(await rememberedProbe('revoked'), null)
  delete navigator.bluetooth.getDevices
  assert.equal(await rememberedProbe('probe-id'), null)
})

test('a nearby saved probe missing from Chrome’s cache connects on its first advertisement', async t => {
  const link = setup(t)
  await link.advance(0, 'undiscovered')
  const connecting = link.connect({ saved: 'probe-id', retry: false })
  await setImmediate()
  assert.equal(link.stats().attempts, 1)
  link.advertise()
  await connecting
  assert.deepEqual(link.readings, [42])
  assert.equal(link.scans[0].aborted, true)
  assert.deepEqual(link.stats(), { attempts: 2, picks: 0, connected: true })
})

test('a scan that refreshes the cache without an event still recovers', async t => {
  const link = setup(t)
  await link.advance(0, 'undiscovered')
  const connecting = link.connect({ saved: 'probe-id' })
  await setImmediate()
  await link.advance(3000, 'ready')
  await connecting
  assert.equal(link.scans[0].aborted, true)
  assert.deepEqual(link.readings, [42])
})

test('cancelling during discovery prevents late advertisements from connecting', async t => {
  const link = setup(t)
  await link.advance(0, 'undiscovered')
  const connecting = link.connect({ saved: 'probe-id' })
  await setImmediate()
  link.controller.abort()
  await connecting
  assert.equal(link.scans[0].aborted, true)
  link.advertise()
  await link.advance(60000, 'ready')
  assert.equal(link.stats().attempts, 1)
  assert.deepEqual(link.readings, [])
  assert.deepEqual(link.errors, [])
})

test('a blocked scan offers reselection instead of claiming the device is out of range', async t => {
  const link = setup(t)
  await link.advance(0, 'blocked-scan')
  await link.connect({ saved: 'probe-id' })
  assert.match(link.retries[0], /select it again/)
  assert.doesNotMatch(link.retries[0], /no longer in range/)
  assert.equal(link.scans[0].aborted, true)
  await link.advance(1000, 'ready')
  assert.deepEqual(link.readings, [42])
})

test('without advertisement scanning, use the picker rather than a stale saved device', async t => {
  const link = setup(t)
  link.disableScan()
  assert.equal(await rememberedProbe('probe-id'), null)
  await link.connect()
  assert.deepEqual(link.readings, [41])
  assert.equal(link.stats().picks, 1)
})

test('auto-reconnect off leaves a dropped connection released', async t => {
  const link = setup(t)
  await link.connect({ retry: false })
  link.drop()
  await link.advance(60000, 'ready')
  assert.equal(link.stats().attempts, 1)
  assert.match(link.errors[0], /Auto-reconnect is off/)
})

test('permanent setup errors never start a retry loop', async t => {
  const link = setup(t)
  await link.advance(0, 'denied')
  await link.connect()
  await link.advance(60000, 'ready')
  assert.equal(link.stats().attempts, 1)
  assert.match(link.errors[0], /Permission revoked/)
})

test('notifications arrive immediately and adjacent seconds retain separate chart samples', async t => {
  const link = setup(t)
  await link.connect()
  link.notify(45)
  link.notify(46)
  assert.deepEqual(link.readings, [41, 45, 46])
  assert.equal(bucket({ time: 1001 }), bucket({ time: 1999 }))
  assert.notEqual(bucket({ time: 1001 }), bucket({ time: 2001 }))
})

test('docking and lifting the probe are reported once each over one connection', async t => {
  const link = setup(t)
  link.probe(0)
  await link.connect()
  link.probe(8)
  await link.advance(2000, 'ready')
  await link.advance(2000, 'ready')
  link.probe(0)
  await link.advance(2000, 'ready')
  assert.deepEqual(link.links, ['linked', 'docked', 'linked'])
  assert.equal(link.state.reads, 4)
  assert.deepEqual(link.stats(), { attempts: 1, picks: 1, connected: true })
  link.controller.abort()
  await link.advance(10000, 'ready')
  assert.equal(link.state.reads, 4)
})

test('a docked case connects without a temperature and resumes when the probe is lifted', async t => {
  const link = setup(t)
  link.probe(8)
  await link.connect()
  assert.deepEqual(link.errors, [])
  assert.deepEqual(link.links, ['docked'])
  assert.deepEqual(link.readings, [])
  link.notify(45)
  assert.deepEqual(link.readings, [45])
  assert.equal(link.packets[0].battery, null) // The case sends zeros, not an empty battery.
})

test('the case battery is reported when it changes, and invalid levels are ignored', async t => {
  const link = setup(t)
  link.probe(0)
  await link.connect()
  link.chargeCase(85, 0, 128) // Only the first byte is the level. The last changes while charging.
  await link.advance(2000, 'ready')
  link.chargeCase(84, 0, 15)
  await link.advance(2000, 'ready')
  link.chargeCase(255, 0, 0)
  await link.advance(2000, 'ready')
  assert.deepEqual(link.charges, [85, 84, null])
})

test('docking is still reported by a case without a battery level', async t => {
  const link = setup(t)
  link.probe(8)
  link.chargeCase()
  await link.connect()
  assert.deepEqual(link.links, ['docked'])
  assert.deepEqual(link.charges, [null])
})

test('readings the case repeats after losing the probe are never shown as live', async t => {
  const link = setup(t)
  link.probe(1)
  await link.connect()
  link.notify(99)
  assert.deepEqual(link.readings, [])
  link.probe(0)
  await link.advance(2000, 'ready')
  link.notify(45)
  link.probe(7)
  await link.advance(2000, 'ready')
  link.notify(45)
  assert.deepEqual(link.links, ['lost', 'linked', 'flat'])
  assert.deepEqual(link.readings, [45])
})

test('the probe signal is reported, with a weak warning that does not flicker near the limit', async t => {
  const link = setup(t)
  link.probe(0)
  await link.connect()
  const readings = [-62, -60, -74, -86, -83, -86, -79, -83, -68, -56, -127]
  for (const dbm of readings) {
    link.signal(dbm)
    await link.advance(2000, 'ready')
  }
  assert.deepEqual(link.signals, [-25, ...readings.slice(0, -1), null])
  assert.deepEqual(link.bars, [4, 3, 3, 2, 1, 1, 1, 2, 2, 3, 4, 0])
})
