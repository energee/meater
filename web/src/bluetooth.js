const SERVICES = [
  'a75cc7fc-c956-488f-ac2a-2dbc08b63a04', // MEATER / MEATER+
  'c9e2746c-59f1-4e54-a0dd-e1e54555cf8b', // MEATER Pro / MEATER 2 Plus
];
// We connect to the Pro's case (MEATER+), which relays its probe. The probe's own radio
// also advertises, as MEATER2, but it only talks to the case.
const PROBE_RADIO = 'dcbb67ca-64fb-41a3-99d1-5d9fd8cf33ca';
const TEMPERATURE = '7edda774-045e-4bbf-909b-45d1991a2876';
const BATTERY = '2adb4877-68d8-4884-bd3c-d83853bf27b8';
// Only the Pro case has these, each in its first byte: how the probe is linked to it, its
// own battery percentage and how strongly it hears the probe.
// Meanings: github.com/jiskim/hacs-govee-h5055a, meater.py.
const PROBE_STATE = 'e03c6ccc-2aa7-40a4-8a66-c98b599b737a';
const CASE_BATTERY = '22db81c4-d125-4e8f-99a4-3609e4c9a017';
const PROBE_SIGNAL = '370aabe7-4837-4bee-aadc-cd1836dbce53';
// Any other value is a working link, a brief setup step or a firmware update.
const PROBE_LINKS = {1: 'lost', 2: 'lost', 7: 'flat', 8: 'docked', 10: 'lost', 11: 'lost'};
// Approximate probe-to-case RSSI thresholds in dBm, not distance measurements.
const SIGNAL_THRESHOLDS = [-85, -73, -61];

// Packet formats: github.com/the-component-factory/python-meater-ble, parser.py.
function temperatures(value) {
  if (value.byteLength === 12) {
    // Pro packets run from tip to handle. The sixth reading is ambient.
    const sensors = Array.from({length: 5}, (_, i) => value.getInt16(i * 2, true) / 32);
    return {internal: Math.min(...sensors), sensors, ambient: value.getInt16(10, true) / 32};
  }
  if (value.byteLength >= 6 && value.byteLength <= 8) {
    const tip = value.getUint16(0, true);
    const handle = value.getUint16(2, true);
    const offset = Math.min(48, value.getUint16(4, true));
    const ambient = tip + Math.max(0, Math.floor((handle - offset) * 16 * 589 / 1487));
    return {internal: (tip + 8) / 16, ambient: (ambient + 8) / 16};
  }
  return null;
}

function batteryLevel(value) {
  // The Pro case sends zeros while it has no battery reading from the probe.
  if (value.byteLength === 5) return Math.min(100, value.getUint8(0)) || null;
  if (value.byteLength >= 2) return Math.min(100, value.getUint16(0, true) * 10);
  return null;
}

function caseLevel(value) {
  const level = value.byteLength ? value.getUint8(0) : null;
  return level > 100 ? null : level; // Above 100 means the case has no valid level.
}

function signalBars(dbm, previous) {
  if (dbm == null) return 0;
  let bars = 1;
  for (const threshold of SIGNAL_THRESHOLDS) {
    // Require 5 dBm of recovery before lighting a lost bar to avoid flicker.
    const recovering = previous > 0 && previous <= bars;
    if (dbm < threshold + (recovering ? 5 : 0)) break;
    bars++;
  }
  return bars;
}

function signalLevel(value) {
  const dbm = value.getInt8(0);
  const missing = dbm >= 0 || dbm === -127; // What the case sends without a signal reading.
  return missing ? null : dbm;
}

export async function rememberedProbe(id) {
  if (!id || !navigator.bluetooth?.getDevices) return null;
  const devices = await navigator.bluetooth.getDevices();
  // Permission can outlive discovery. Without a way to rescan, use the picker on click.
  return devices.find(device => device.id === id && device.watchAdvertisements) ?? null;
}

export async function requestProbe() {
  if (!globalThis.navigator?.bluetooth) {
    throw new Error('Web Bluetooth is unavailable. Open this HTTPS page in Chrome or Edge on a Bluetooth-capable device.');
  }

  // Keep the chooser before any await: requestDevice needs the click's user activation.
  return navigator.bluetooth.requestDevice({
    filters: [
      ...SERVICES.map(service => ({services: [service]})),
      {name: 'MEATER'}, {name: 'MEATER+'}, {name: 'meater2'},
    ],
    exclusionFilters: [{services: [PROBE_RADIO]}],
    optionalServices: SERVICES,
  });
}

export async function connectProbe(device, {signal, onReading, onCase, onRetry, onError}) {
  let retryTimer;
  let delay = 1000;

  function retry(error) {
    if (signal.aborted) return;
    // A busy or out-of-range probe can recover; permissions and protocol errors cannot.
    if ((error && error.cause?.name !== 'NetworkError') || !onRetry(error)) {
      onError(error ?? new Error('Probe disconnected. Auto-reconnect is off.'));
      return;
    }
    retryTimer = setTimeout(subscribe, delay);
    delay = Math.min(delay * 2, 30000);
  }

  async function subscribe() {
    if (signal.aborted) return;
    try {
      await openConnection(device, onReading, onCase, retry, signal);
      delay = 1000;
    } catch (error) {
      retry(error);
    }
  }

  signal.addEventListener('abort', () => clearTimeout(retryTimer), {once: true});
  await subscribe();
}

// Chrome reports a discovery cache miss as a range error, even for nearby devices.
function needsDiscovery(error) {
  return error.name === 'NetworkError' && /no longer in range/i.test(error.message);
}

// Every GATT connection needs fresh services, characteristics and listeners.
async function openConnection(device, onReading, onCase, onDisconnect, signal) {
  const name = device.name || 'MEATER probe';
  let server;
  let temperature;
  let battery;
  let state;
  let caseBattery;
  let signalStrength;
  let caseStatus;
  let reading;
  let level = null;
  let ready = false;
  let closed = false;
  let timer;
  let pollTimer;
  let rejectSetup;
  const interrupted = new Promise((resolve, reject) => { rejectSetup = reject; });

  function cleanup() {
    clearTimeout(timer);
    clearTimeout(pollTimer);
    signal.removeEventListener('abort', cancel);
    device.removeEventListener('gattserverdisconnected', dropped);
    temperature?.removeEventListener('characteristicvaluechanged', temperatureChanged);
    battery?.removeEventListener('characteristicvaluechanged', batteryChanged);
    // Also cancel any pending GATT connect before the next attempt starts.
    device.gatt?.disconnect();
  }

  function disconnect() {
    if (closed) return;
    closed = true;
    cleanup();
  }

  function cancel() {
    if (!ready) rejectSetup(signal.reason);
    disconnect();
  }

  function dropped() {
    if (closed) return;
    disconnect();
    if (ready) onDisconnect();
    else rejectSetup(new DOMException(`${name} disconnected during setup`, 'NetworkError'));
  }

  function ensureConnected() {
    if (closed || (server && !server.connected)) {
      throw new DOMException(`${name} disconnected while connecting. Keep it nearby and try again.`, 'NetworkError');
    }
  }

  async function step(operation) {
    const result = await Promise.race([operation, interrupted]);
    ensureConnected();
    return result;
  }

  async function connectGatt() {
    try {
      return await step(device.gatt.connect());
    } catch (error) {
      if (closed || !needsDiscovery(error) || !device.watchAdvertisements) throw error;

      const scan = new AbortController();
      let timeout;
      try {
        await step(new Promise((resolve, reject) => {
          device.addEventListener('advertisementreceived', resolve, {once: true, signal: scan.signal});
          // Some Chrome versions refresh the cache without delivering the event.
          timeout = setTimeout(resolve, 3000);
          device.watchAdvertisements({signal: scan.signal}).catch(reject);
        }));
      } catch {
        // A blocked scan should still allow manual selection and normal retries.
        throw error;
      } finally {
        clearTimeout(timeout);
        scan.abort();
      }
      return step(device.gatt.connect());
    }
  }

  async function findOptional(service, uuid) {
    try {
      return await step(service.getCharacteristic(uuid));
    } catch {
      ensureConnected();
      return null;
    }
  }

  async function readOptional(characteristic) {
    try {
      return await characteristic?.readValue() ?? null;
    } catch {
      return null;
    }
  }

  // Without a probe, the case can keep repeating the last temperatures it heard.
  function repeating() {
    return ['lost', 'flat'].includes(caseStatus?.probe);
  }

  function temperatureChanged(event) {
    if (closed || repeating()) return;
    const next = temperatures(event.target.value);
    if (!next) return;
    reading = next;
    if (ready) onReading({...reading, battery: level});
  }

  function batteryChanged(event) {
    if (closed) return;
    const next = batteryLevel(event.target.value);
    if (next !== null) level = next;
  }

  // Soon after docking, the case drops the link and stays silent until the probe is lifted
  // out. Polling learns that it was docked, not lost, before that happens.
  async function pollCase() {
    try {
      const link = await state.readValue();
      const charge = await readOptional(caseBattery);
      const strength = await readOptional(signalStrength);
      const dbm = strength && signalLevel(strength);
      const next = {
        probe: PROBE_LINKS[link.getUint8(0)] ?? 'linked',
        battery: charge && caseLevel(charge),
        signal: dbm,
        bars: signalBars(dbm, caseStatus?.bars),
      };
      if (closed) return;
      if (Object.keys(next).some(key => next[key] !== caseStatus?.[key])) {
        caseStatus = next;
        onCase(caseStatus);
      }
    } catch {
      // One failed read is harmless. A real drop fires gattserverdisconnected.
    }
    if (!closed) pollTimer = setTimeout(pollCase, 2000);
  }

  signal.addEventListener('abort', cancel, {once: true});
  device.addEventListener('gattserverdisconnected', dropped);
  timer = setTimeout(() => {
    rejectSetup(new DOMException(`Timed out reading ${name}`, 'NetworkError'));
    disconnect();
  }, 15000);

  try {
    if (!device.gatt) throw new Error('This device does not expose a Bluetooth GATT server.');
    server = await connectGatt();
    let service;
    for (const uuid of SERVICES) {
      try {
        service = await step(server.getPrimaryService(uuid));
        break;
      } catch (error) {
        ensureConnected();
        if (error.name !== 'NotFoundError') throw error;
        if (uuid === SERVICES[SERVICES.length - 1]) {
          throw new Error('No probe service found. Choose MEATER+ or meater2 rather than MEATER2, which only talks to its case', {cause: error});
        }
      }
    }
    temperature = await step(service.getCharacteristic(TEMPERATURE));
    const packet = await step(temperature.readValue());
    reading = temperatures(packet);
    // The case sends an empty packet while the probe is docked or still linking to it.
    if (!reading && packet.byteLength) throw new Error('The probe returned an unsupported temperature packet.');
    temperature.addEventListener('characteristicvaluechanged', temperatureChanged);
    await step(temperature.startNotifications());

    // Battery support varies by firmware. Its absence must not prevent temperatures.
    try {
      battery = await step(service.getCharacteristic(BATTERY));
      level = batteryLevel(await step(battery.readValue()));
      if (battery.properties?.notify || battery.properties?.indicate) {
        battery.addEventListener('characteristicvaluechanged', batteryChanged);
        try {
          await step(battery.startNotifications());
        } catch {
          battery.removeEventListener('characteristicvaluechanged', batteryChanged);
          ensureConnected();
        }
      }
    } catch {
      ensureConnected();
    }

    state = await findOptional(service, PROBE_STATE);
    caseBattery = await findOptional(service, CASE_BATTERY);
    signalStrength = await findOptional(service, PROBE_SIGNAL);
    if (state) await step(pollCase());

    ensureConnected();
    clearTimeout(timer);
    ready = true;
    if (reading && !repeating()) onReading({...reading, battery: level});
  } catch (error) {
    disconnect();
    if (needsDiscovery(error)) {
      throw new Error(`Your browser hasn’t rediscovered ${name}. If it’s nearby, select it again in the Bluetooth list.`, {cause: error});
    }
    const reason = String(error.message || error).replace(/\.$/, '');
    throw new Error(`Could not connect to ${name}: ${reason}. Keep the probe nearby and close any other app connected to it.`, {cause: error});
  }
}
