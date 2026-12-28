import { useEffect, useRef, useState } from 'react'
import { connectProbe } from './bluetooth'
import { bucket, example, record, samples } from './cooks'

function sound(context) {
  if (context?.state !== 'running') return
  const tone = context.createOscillator()
  const volume = context.createGain()
  volume.gain.value = 0.15
  tone.connect(volume).connect(context.destination)
  tone.start()
  tone.stop(context.currentTime + 0.65)
}

export function useMonitor() {
  const [session, setSession] = useState(null)
  const [mode, setMode] = useState('idle')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [storageError, setStorageError] = useState(false)
  const [reached, setReached] = useState(false)
  const active = useRef(null)
  const connection = useRef(null)
  const audio = useRef(null)

  function stop() {
    if (!connection.current) return
    connection.current.abort()
    connection.current = null
    active.current = null
    setPending(false)
    audio.current?.close()
    audio.current = null
    setMode('ended')
    setReached(false)
  }

  useEffect(() => {
    window.addEventListener('pagehide', stop)
    return () => {
      window.removeEventListener('pagehide', stop)
      connection.current?.abort()
      audio.current?.close()
    }
  }, [])

  function update(live, reading) {
    const { meta, points } = live
    const point = { ...reading, time: Date.now() }
    // Coalesce fast notifications into five-second samples while checking every reading.
    const previous = points.at(-1)
    if (previous && bucket(previous) === bucket(point)) {
      points.pop()
    }
    points.push(point)
    meta.end = point.time
    if (meta.target != null && !live.alerted && point.internal >= meta.target) {
      live.alerted = true
      setReached(true)
      sound(audio.current)
    }
    setSession({ ...meta, points: points.slice() })
    if (!live.unsaved) {
      record({ ...meta }, point).catch(() => {
        live.unsaved = true
        setStorageError(true)
      })
    }
  }

  async function connect() {
    const controller = new AbortController()
    connection.current = controller
    setPending(true)
    setError('')
    try {
      let first
      const name = await connectProbe(reading => {
        if (!active.current) {
          first = reading
          return
        }
        update(active.current, reading)
        setMode('live')
      }, () => setMode('reconnecting'), controller.signal)
      if (controller.signal.aborted) return
      const meta = { id: crypto.randomUUID(), name, start: Date.now(), target: null }
      active.current = { meta, points: [] }
      setStorageError(false)
      setMode('live')
      update(active.current, first)
    } catch (problem) {
      if (controller.signal.aborted) return
      connection.current = null
      setError(problem.name === 'NotFoundError'
        ? 'No probe selected. If no Bluetooth picker opened, open this page directly in Chrome or Edge, not an embedded browser. If the list was empty, wake the probe and disconnect other apps.'
        : problem.message)
    } finally {
      if (!controller.signal.aborted) setPending(false)
    }
  }

  function setTarget(target) {
    const live = active.current
    if (!live) return
    if (target != null && window.AudioContext) {
      audio.current ??= new AudioContext()
      audio.current.resume().catch(() => setError('Sound unavailable. Watch this tab for the target alert.'))
    }
    live.meta.target = target
    live.alerted = false
    setReached(false)
    const point = live.points.at(-1)
    setSession(session => ({ ...session, target }))
    record({ ...live.meta }, point).catch(() => setStorageError(true))
  }

  async function view(cook) {
    setError('')
    setPending(true)
    try {
      if (cook) {
        const points = await samples(cook.id)
        if (!points.length) throw new Error('This cook is no longer saved.')
        setSession({ ...cook, points })
        setMode('saved')
      } else {
        setSession(example())
        setMode('demo')
      }
    } catch (problem) {
      setError(problem.message)
    } finally {
      setPending(false)
    }
  }

  function reset() {
    setSession(null)
    setMode('idle')
    setError('')
    setStorageError(false)
  }

  return { session, mode, pending, error, storageError, reached, connect, stop, setTarget, view, reset }
}
