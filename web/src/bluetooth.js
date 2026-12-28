const SERVICES = [
  'a75cc7fc-c956-488f-ac2a-2dbc08b63a04', // MEATER / MEATER+
  'c9e2746c-59f1-4e54-a0dd-e1e54555cf8b', // MEATER Pro / MEATER 2 Plus
];
// The Pro charging dock also advertises as MEATER2, but has no temperature sensor.
const DOCK = 'dcbb67ca-64fb-41a3-99d1-5d9fd8cf33ca';
const TEMPERATURE = '7edda774-045e-4bbf-909b-45d1991a2876';
const BATTERY = '2adb4877-68d8-4884-bd3c-d83853bf27b8';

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
  if (value.byteLength === 5) return Math.min(100, value.getUint8(0));
  if (value.byteLength >= 2) return Math.min(100, value.getUint16(0, true) * 10);
  return null;
}

export async function rememberedProbe(id) {
  if (!id || !navigator.bluetooth?.getDevices) return null;
  const devices = await navigator.bluetooth.getDevices();
  return devices.find(device => device.id === id) ?? null;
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
    exclusionFilters: [{services: [DOCK]}],
    optionalServices: SERVICES,
  });
}

export async function connectProbe(device, {signal, onReading, onRetry, onError}) {
  let retryTimer;
  let delay = 1000;

  function retry(error) {
    if (signal.aborted) return;
    // A busy or out-of-range probe can recover; permissions and protocol errors cannot.
    if ((error && error.cause?.name !== 'NetworkError') || !onRetry()) {
      onError(error ?? new Error('Probe disconnected. Auto-reconnect is off.'));
      return;
    }
    retryTimer = setTimeout(subscribe, delay);
    delay = Math.min(delay * 2, 30000);
  }

  async function subscribe() {
    if (signal.aborted) return;
    try {
      await openConnection(device, onReading, retry, signal);
      delay = 1000;
    } catch (error) {
      retry(error);
    }
  }

  signal.addEventListener('abort', () => clearTimeout(retryTimer), {once: true});
  await subscribe();
}

// Every GATT connection needs fresh services, characteristics and listeners.
async function openConnection(device, onReading, onDisconnect, signal) {
  const name = device.name || 'MEATER probe';
  let server;
  let temperature;
  let battery;
  let reading;
  let level = null;
  let ready = false;
  let closed = false;
  let timer;
  let rejectSetup;
  const interrupted = new Promise((resolve, reject) => { rejectSetup = reject; });

  function cleanup() {
    clearTimeout(timer);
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

  function temperatureChanged(event) {
    if (closed) return;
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

  signal.addEventListener('abort', cancel, {once: true});
  device.addEventListener('gattserverdisconnected', dropped);
  timer = setTimeout(() => {
    rejectSetup(new DOMException(`Timed out reading ${name}`, 'NetworkError'));
    disconnect();
  }, 15000);

  try {
    if (!device.gatt) throw new Error('This device does not expose a Bluetooth GATT server.');
    server = await step(device.gatt.connect());
    let service;
    for (const uuid of SERVICES) {
      try {
        service = await step(server.getPrimaryService(uuid));
        break;
      } catch (error) {
        ensureConnected();
        if (error.name !== 'NotFoundError') throw error;
        if (uuid === SERVICES[SERVICES.length - 1]) {
          throw new Error('No probe service found. Choose MEATER+ or meater2 rather than the MEATER2 charging dock', {cause: error});
        }
      }
    }
    temperature = await step(service.getCharacteristic(TEMPERATURE));
    reading = temperatures(await step(temperature.readValue()));
    if (!reading) throw new Error('The probe returned an unsupported temperature packet.');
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

    ensureConnected();
    clearTimeout(timer);
    ready = true;
    onReading({...reading, battery: level});
  } catch (error) {
    disconnect();
    const reason = String(error.message || error).replace(/\.$/, '');
    throw new Error(`Could not connect to ${name}: ${reason}. Keep the probe nearby and close any other app connected to it.`, {cause: error});
  }
}
