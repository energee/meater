import { useEffect, useState } from 'react'
import { probeReadings, temperatureHistory } from './cookStatus.js'

// Session objects stay in the tab. Only physical probes in active slots are queryable.
export function activeFeed(slots) {
  const probes = []
  const sessions = new Map()
  for (const { id, device, mode, name, session, caseStatus } of slots) {
    if (!device || mode === 'ended') continue
    sessions.set(id, session)
    const link = caseStatus?.probe
    const status = link && link !== 'linked' ? link : mode
    const probe = { id, name: session?.name || name, status }
    if (status === 'live') {
      const { time, internal, ambient } = session.points.at(-1)
      Object.assign(probe, { time, internal, ambient, target: session.target })
    }
    probes.push(probe)
  }
  return { probes, sessions }
}

// Push only current readings. Serve bounded pages and estimates on demand.
export function publishFeed(socket, feed) {
  socket.onmessage = ({ data }) => {
    let request
    try {
      request = JSON.parse(data)
    } catch {
      return socket.close(4000, 'Invalid request')
    }
    const { requestId, tool, args } = request ?? {}
    if (typeof requestId !== 'string' || !['C', 'F'].includes(args?.unit)) return
    let result
    if (tool === 'get_cook_status') result = probeReadings(feed, args.unit, true)
    else if (tool === 'get_temperature_history') {
      if (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > 300) return
      result = temperatureHistory(feed, args)
    } else return
    socket.send(JSON.stringify({ requestId, result }))
  }
  socket.send(JSON.stringify(feed.probes))
}

export function useSharing(slots) {
  const [enabled, setEnabled] = useState(false)
  const [socket, setSocket] = useState(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!enabled) return
    const stop = () => setEnabled(false)
    function disconnected() {
      setFailed(true)
      stop()
    }
    let connection
    try {
      connection = new WebSocket('ws://127.0.0.1:38473/temperatures')
    } catch {
      disconnected()
      return
    }
    connection.onopen = () => setSocket(connection)
    connection.onclose = disconnected
    window.addEventListener('pagehide', stop)
    return () => {
      window.removeEventListener('pagehide', stop)
      connection.onopen = connection.onclose = connection.onmessage = null
      connection.close()
      setSocket(null)
    }
  }, [enabled])

  useEffect(() => {
    if (enabled && socket?.readyState === WebSocket.OPEN) {
      publishFeed(socket, activeFeed(slots))
    }
  }, [enabled, socket, slots])

  function toggle(value) {
    setFailed(false)
    setEnabled(value)
  }
  return { enabled, toggle, failed, connected: enabled && Boolean(socket) }
}
