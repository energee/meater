import { once } from 'node:events'
import { WebSocketServer } from 'ws'
import { z } from 'zod'

const origins = new Set([
  'https://energ.ee',
  'http://127.0.0.1:5173', 'http://localhost:5173',
  'http://127.0.0.1:4173', 'http://localhost:4173',
])
const identity = { id: z.uuid(), name: z.string().max(256) }
const snapshot = z.array(z.discriminatedUnion('status', [
  z.strictObject({ ...identity, status: z.literal('live'), time: z.int().nonnegative(),
    internal: z.number(), ambient: z.number(), target: z.number().nullable() }),
  z.strictObject({ ...identity, status: z.enum(['connecting', 'reconnecting', 'lost', 'flat', 'docked']) }),
]))

// A single dashboard can publish. There is no network API for reading temperatures.
export async function openFeed(port) {
  const events = new EventTarget()
  let probes = null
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
      const result = snapshot.safeParse(value)
      if (!result.success) return socket.close(1008)
      publish(result.data)
    })
    socket.on('error', () => socket.terminate())
    socket.on('close', () => publish(null))
  })
  await once(sockets, 'listening')
  return {
    get probes() { return probes },
    port: sockets.address().port,
    events,
    close() {
      for (const socket of sockets.clients) socket.terminate()
      sockets.close()
    },
  }
}
