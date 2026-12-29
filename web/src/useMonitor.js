import { useEffect, useRef, useState } from 'react'
import { connectProbe, rememberedProbe, requestProbe } from './bluetooth'
import { bucket, cuts, example, record, samples, pullWait } from './cooks'

function preference(key) {
  try { return localStorage.getItem(`ember-meater:${key}`) }
  catch { return null } // Browser storage may be disabled.
}

function savePreference(key, value) {
  try { localStorage.setItem(`ember-meater:${key}`, value) }
  catch { /* In-memory choices still work for this tab. */ }
}

function sound(context) {
  if (!context || context.state === 'closed') return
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

  function checkPull(meta, points) {
    // The handle cools as soon as food leaves the heat. Keep the rest action
    // available once alerted. Lower doneness targets are exact alerts only.
    const minimum = Math.min(meta.target, cuts[meta.plan?.cut]?.minimum ?? meta.target)
    const ready = Boolean(meta.plan && points.at(-1).internal >= minimum &&
      (meta.alerted || pullWait(points, meta.target, meta.plan) === 0))
    setReached(ready)
    if (ready && !meta.alerted) {
      meta.alerted = true
      sound(audio.current)
    }
  }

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
    if (meta.restUntil) meta.peak = Math.max(meta.peak, point.internal)
    else checkPull(meta, points)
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

  function enableSound() {
    if (!window.AudioContext) return
    audio.current ??= new AudioContext()
    audio.current.resume().catch(() => setError('Sound unavailable. Watch this tab for alerts.'))
  }

  function changeCook(changes) {
    const live = active.current
    if (live) {
      Object.assign(live.meta, changes)
      record({ ...live.meta }, live.points.at(-1)).catch(() => setStorageError(true))
    }
    setSession(current => ({ ...current, ...changes }))
  }

  function setTarget(target, plan) {
    if (target != null) enableSound()
    const changes = { target, plan, restUntil: null, peak: null, alerted: false }
    checkPull(changes, session.points)
    changeCook(changes)
  }

  function startRest() {
    enableSound()
    setReached(false)
    changeCook({
      restUntil: Date.now() + session.plan.minutes * 60000,
      peak: session.points.at(-1).internal,
    })
  }

  const restUntil = session?.restUntil
  const [completed, setCompleted] = useState(null)
  useEffect(() => {
    if (!restUntil || mode === 'saved' || completed === restUntil) return
    const timer = setTimeout(() => {
      setCompleted(restUntil)
      sound(audio.current)
    }, Math.max(0, restUntil - Date.now()))
    return () => clearTimeout(timer)
  }, [restUntil, mode, completed])

  async function view(cook) {
    active.current = null
    setReached(false)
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
    setReached(false)
    audio.current?.close()
    audio.current = null
    setSession(null)
    setMode('idle')
    setError('')
    setStorageError(false)
  }

  return {
    session, mode, pending, waiting, caseStatus, error, storageError, startRest, reached,
    rested: Boolean(restUntil && completed === restUntil),
    device, unit, changeUnit, autoReconnect, changeAutoReconnect, connect, stop, setTarget, view, reset,
  }
}
