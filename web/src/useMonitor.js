import { useEffect, useRef, useState } from 'react'
import { connectProbe, rememberedProbe, requestProbe } from './bluetooth'
import { bucket, example, record, samples } from './cooks'

function preference(key) {
  try { return localStorage.getItem(`ember-meater:${key}`) }
  catch { return null } // Browser storage may be disabled.
}

function savePreference(key, value) {
  try { localStorage.setItem(`ember-meater:${key}`, value) }
  catch { /* In-memory choices still work for this tab. */ }
}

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
  const [device, setDevice] = useState(null)
  const [waiting, setWaiting] = useState(false)
  // Stays set through a dropped link: the case goes silent until the probe is lifted out.
  const [caseStatus, setCaseStatus] = useState(null)
  const [autoReconnect, setAutoReconnect] = useState(() => preference('retry') !== 'false')
  const [unit, setUnit] = useState(() => preference('unit') === 'C' ? 'C' : 'F')
  const retryEnabled = useRef(autoReconnect)
  const active = useRef(null)
  const connection = useRef(null)
  const audio = useRef(null)

  function stop() {
    if (!connection.current) return
    connection.current.abort()
    connection.current = null
    setPending(false)
    setWaiting(false)
    setCaseStatus(null)
    if (active.current) setMode('ended')
    setReached(false)
  }

  function changeUnit(value) {
    setUnit(value)
    savePreference('unit', value)
  }

  function changeAutoReconnect(enabled) {
    retryEnabled.current = enabled
    setAutoReconnect(enabled)
    savePreference('retry', enabled)
    if (!enabled && (waiting || mode === 'reconnecting')) stop()
  }

  useEffect(() => {
    let mounted = true
    rememberedProbe(preference('probe')).then(saved => {
      if (mounted && saved) setDevice(current => current ?? saved)
    }).catch(() => {
      // Some browsers restrict getDevices even when the picker is available.
    })
    window.addEventListener('pagehide', stop)
    return () => {
      mounted = false
      window.removeEventListener('pagehide', stop)
      connection.current?.abort()
      audio.current?.close()
    }
  }, [])

  function update(live, reading) {
    const { meta, points } = live
    const point = { ...reading, time: Date.now() }
    // Show every notification and keep the latest sample per second for the chart.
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

  async function connect(chooseAnother = false) {
    if (connection.current) return
    const controller = new AbortController()
    connection.current = controller
    setPending(true)
    setError('')
    try {
      const selected = !chooseAnother && device ? device : await requestProbe()
      if (controller.signal.aborted) return
      let started = false
      await connectProbe(selected, {
        signal: controller.signal,
        onReading(reading) {
          if (!started) {
            started = true
            setDevice(selected)
            savePreference('probe', selected.id)
            if (active.current?.deviceId !== selected.id) {
              const meta = { id: crypto.randomUUID(), name: selected.name || 'MEATER probe', start: Date.now(), target: null }
              active.current = { deviceId: selected.id, meta, points: [] }
              setStorageError(false)
              setReached(false)
            }
            setPending(false)
            setWaiting(false)
          }
          update(active.current, reading)
          setMode('live')
        },
        onCase: setCaseStatus,
        onRetry() {
          if (!retryEnabled.current) return false
          if (started) setMode('reconnecting')
          else setWaiting(true)
          return true
        },
        onError(problem) {
          stop()
          setError(problem.message)
        },
      })
    } catch (problem) {
      if (controller.signal.aborted) return
      stop()
      setError(problem.name === 'NotFoundError'
        ? 'No probe selected. If no Bluetooth picker opened, open this page directly in Chrome or Edge, not an embedded browser. If the list was empty, wake the probe and disconnect other apps.'
        : problem.message)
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
    active.current = null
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
    active.current = null
    audio.current?.close()
    audio.current = null
    setSession(null)
    setMode('idle')
    setError('')
    setStorageError(false)
  }

  return {
    session, mode, pending, waiting, caseStatus, error, storageError, reached,
    device, unit, changeUnit, autoReconnect, changeAutoReconnect, connect, stop, setTarget, view, reset,
  }
}
