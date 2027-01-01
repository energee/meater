import { once } from 'node:events'
import WebSocket, { WebSocketServer } from 'ws'
import { z } from 'zod'

const origins = new Set([
  'https://energ.ee',
  'http://127.0.0.1:5173', 'http://localhost:5173',
  'http://127.0.0.1:4173', 'http://localhost:4173',
])
const identity = { id: z.uuid(), name: z.string().max(256) }
const offline = ['connecting', 'reconnecting', 'lost', 'flat', 'docked']
const sample = { time: z.int().nonnegative(), internal: z.number(), ambient: z.number() }
const snapshot = z.array(z.discriminatedUnion('status', [
  z.strictObject({ ...identity, status: z.literal('live'), ...sample, target: z.number().nullable() }),
  z.strictObject({ ...identity, status: z.enum(offline) }),
]))

const history = z.union([
  z.strictObject({ status: z.literal('probe_unavailable'), samples: z.tuple([]) }),
  z.strictObject({
    probeId: z.uuid(), unit: z.enum(['F', 'C']), status: z.enum([...offline, 'stale', 'live']),
    samples: z.array(z.strictObject(sample)).max(300), nextBefore: z.int().nullable(),
  }),
])
const status = z.strictObject({
  unit: z.enum(['F', 'C']),
  probes: z.array(z.discriminatedUnion('status', [
    z.strictObject({ ...identity, status: z.enum([...offline, 'stale']) }),
    z.strictObject({
      ...identity, status: z.literal('live'), sampledAt: z.iso.datetime(),
      internal: z.number(), ambient: z.number(), target: z.number().nullable(),
      stage: z.enum(['monitoring', 'cooking', 'resting', 'rest_complete', 'alert_triggered']),
      cut: z.string().max(256).nullable(), elapsedSeconds: z.int(),
      internalPerMinute: z.number().nullable(), ambientPerMinute: z.number().nullable(),
      estimatedFinishAt: z.iso.datetime().nullable(),
    }),
  ])),
})

// A single dashboard can publish. There is no network API for reading temperatures.
export async function openFeed(port) {
  const events = new EventTarget()
  let probes = null
  const pending = new Map()

  // Replies must not replace the live snapshot or wake threshold waits.
  async function query(tool, args, signal) {
    const [socket] = sockets.clients
    if (!probes || socket?.readyState !== WebSocket.OPEN) return null
    signal.throwIfAborted()
    const requestId = crypto.randomUUID()
    const { promise, resolve, reject } = Promise.withResolvers()
    const cancel = () => reject(signal.reason)
    const timer = setTimeout(() => {
      reject(new Error('Dashboard did not respond. Check that the sharing tab is open and up to date.'))
    }, 5000)
    pending.set(requestId, resolve)
    signal.addEventListener('abort', cancel, { once: true })
    try {
      socket.send(JSON.stringify({ requestId, tool, args }))
      const reply = await promise
      if (!reply) return null
      const schema = tool === 'get_temperature_history' ? history : status
      const result = schema.safeParse(reply.result)
      if (!result.success || (result.data.unit && result.data.unit !== args.unit) ||
          (result.data.probeId && result.data.probeId !== args.probeId)) {
        socket.close(1008)
        throw new Error('Invalid response from the sharing tab.')
      }
      return result.data
    } finally {
      clearTimeout(timer)
      pending.delete(requestId)
      signal.removeEventListener('abort', cancel)
    }
  }

  function publish(value) {
    probes = value
    events.dispatchEvent(new Event('update'))
  }
  const sockets = new WebSocketServer({
    host: '127.0.0.1', port, path: '/temperatures', maxPayload: 65536,
    verifyClient: ({ origin, req }) => sockets.clients.size === 0 && origins.has(origin) &&
      req.headers.host === `127.0.0.1:${req.socket.localPort}`,
  })
  sockets.on('connection', socket => {
    socket.on('message', (data, binary) => {
      if (binary) return socket.close(1003)
      let value
      try {
        value = JSON.parse(data.toString())
      } catch {
        return socket.close(1007)
      }
      if (typeof value?.requestId === 'string') {
        pending.get(value.requestId)?.(value)
        return
      }
      const result = snapshot.safeParse(value)
      if (!result.success) return socket.close(1008)
      publish(result.data)
    })
    socket.on('error', () => socket.terminate())
    socket.on('close', () => {
      for (const resolve of pending.values()) resolve(null)
      publish(null)
    })
  })
  await once(sockets, 'listening')
  return {
    get probes() { return probes },
    query,
    port: sockets.address().port,
    events,
    close() {
      for (const socket of sockets.clients) socket.terminate()
      sockets.close()
    },
  }
}
