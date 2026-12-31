import { useEffect, useState } from 'react'

// Only send the latest live sample, never a Bluetooth ID, saved cook or sample cook.
export function currentProbes(slots) {
  const probes = []
  for (const { id, device, mode, name, session, caseStatus } of slots) {
    if (!device || mode === 'ended') continue
    const link = caseStatus?.probe
    const status = link && link !== 'linked' ? link : mode
    const probe = { id, name: session?.name || name, status }
    if (status === 'live') {
      const { time, internal, ambient } = session.points.at(-1)
      Object.assign(probe, { time, internal, ambient, target: session.target })
    }
    probes.push(probe)
  }
  return probes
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
      connection.onopen = connection.onclose = null
      connection.close()
      setSocket(null)
    }
  }, [enabled])

  useEffect(() => {
    if (enabled && socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(currentProbes(slots)))
    }
  }, [enabled, socket, slots])

  function toggle(value) {
    setFailed(false)
    setEnabled(value)
  }
  return { enabled, toggle, failed, connected: enabled && Boolean(socket) }
}
