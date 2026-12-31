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

export function lastPreset() {
  const cut = preference('cut')
  const choice = preference('doneness')
  return cuts[cut]?.choices?.[choice] != null ? { cut, choice } : { cut: 'Steak', choice: 'Medium' }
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

export function useDashboard() {
  const [slots, setSlots] = useState([])
  const [device, setDevice] = useState(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [autoReconnect, setAutoReconnect] = useState(() => preference('retry') !== 'false')
  const [unit, setUnit] = useState(() => preference('unit') === 'C' ? 'C' : 'F')
  const nextNumber = useRef(1)

  useEffect(() => {
    rememberedProbe(preference('probe')).then(saved => setDevice(current => current ?? saved)).catch(() => {
      // Some browsers restrict getDevices even when the picker is available.
    })
  }, [])

  function changeUnit(value) {
    setUnit(value)
    savePreference('unit', value)
  }

  function changeAutoReconnect(enabled) {
    setAutoReconnect(enabled)
    savePreference('retry', enabled)
  }

  function updateSlot(id, patch) {
    setSlots(current => current.map(slot => slot.id === id ? { ...slot, ...patch } : slot))
  }

  function remove(id) {
    setSlots(current => current.filter(slot => slot.id !== id))
    setError('')
  }

  async function connect(chooseAnother = false, replaceId) {
    setPending(true)
    setError('')
    try {
      const selected = !chooseAnother && device ? device : await requestProbe()
      const existing = slots.find(slot => slot.id !== replaceId && slot.device?.id === selected.id)
      if (existing) {
        setError(`${existing.session?.name || existing.name} is already on the dashboard. Choose another probe.`)
        return
      }
      const number = nextNumber.current++
      const savedName = preference(`name:${selected.id}`)
      const name = savedName && !slots.some(item => item.id !== replaceId && (item.session?.name || item.name) === savedName)
        ? savedName : `${selected.name || 'MEATER'} · ${number}`
      const slot = { id: crypto.randomUUID(), device: selected, name, number, mode: 'connecting' }
      setDevice(selected)
      setSlots(current => {
        // The original probe can recover while the Bluetooth picker is open.
        const remaining = current.filter(item => item.device && (item.id !== replaceId || item.session))
        if (remaining.some(item => item.device.id === selected.id)) return current
        return [...remaining, slot]
      })
    } catch (problem) {
      if (replaceId && problem.name === 'NotFoundError') return
      setError(problem.name === 'NotFoundError'
        ? 'No probe selected. Open this page directly in Chrome or Edge, wake the probe and disconnect other apps.'
        : problem.message)
    } finally {
      setPending(false)
    }
  }

  async function view(cook) {
    setError('')
    setPending(true)
    try {
      const session = cook ? { ...cook, points: await samples(cook.id) } : example()
      if (!session.points.length) throw new Error('This cook is no longer saved.')
      setSlots([{ id: crypto.randomUUID(), session, mode: cook ? 'saved' : 'demo' }])
    } catch (problem) {
      setError(problem.message)
    } finally {
      setPending(false)
    }
  }

  return { slots, updateSlot, remove, device, pending, error, connect, view,
    unit, changeUnit, autoReconnect, changeAutoReconnect }
}

export function useMonitor(slot, dashboard) {
  const { device, session, mode } = slot
  const { unit, autoReconnect } = dashboard
  const updateSlot = patch => dashboard.updateSlot(slot.id, patch)
  const [pending, setPending] = useState(Boolean(device))
  const [error, setError] = useState('')
  const [storageError, setStorageError] = useState(false)
  const [reached, setReached] = useState(false)
  const [waiting, setWaiting] = useState('')
  // Stays set through a dropped link: the case goes silent until the probe is lifted out.
  const [caseStatus, setCaseStatus] = useState(null)
  const retryEnabled = useRef(autoReconnect)
  const active = useRef(null)
  const connection = useRef(null)
  const audio = useRef(null)

  function stop() {
    if (!connection.current) return
    connection.current.abort()
    connection.current = null
    setPending(false)
    setWaiting('')
    setCaseStatus(null)
    updateSlot({ mode: 'ended' })
  }

  useEffect(() => {
    retryEnabled.current = autoReconnect
    if (!autoReconnect && (waiting || mode === 'reconnecting')) stop()
  }, [autoReconnect, waiting, mode])

  useEffect(() => {
    if (device) connect()
    window.addEventListener('pagehide', stop)
    return () => {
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
    updateSlot({ mode: 'live', session: { ...meta, points: points.slice() } })
    if (!live.unsaved) {
      record({ ...meta }, point).catch(() => {
        live.unsaved = true
        setStorageError(true)
      })
    }
  }

  function connect() {
    if (connection.current) return
    const controller = new AbortController()
    connection.current = controller
    setPending(true)
    setError('')
    updateSlot({ mode: 'connecting' })
    let started = false
    connectProbe(device, {
      signal: controller.signal,
      onReading(reading) {
        if (!started) {
          started = true
          savePreference('probe', device.id)
          if (!active.current) {
            const meta = { id: crypto.randomUUID(), name: slot.name, start: Date.now(), target: null }
            active.current = { meta, points: [] }
          }
          setPending(false)
          setWaiting('')
        }
        update(active.current, reading)
      },
      onCase: setCaseStatus,
      onRetry(problem) {
        if (!retryEnabled.current) return false
        if (started) updateSlot({ mode: 'reconnecting' })
        else setWaiting(problem?.message || 'The probe disconnected before sending a reading.')
        return true
      },
      onError(problem) {
        stop()
        setError(problem.message)
      },
    })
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
    updateSlot({ session: { ...session, ...changes } })
  }

  function rename(name) {
    if (device) savePreference(`name:${device.id}`, name)
    changeCook({ name })
  }

  function setTarget(target, plan) {
    if (target != null) enableSound()
    if (plan?.cut) {
      savePreference('cut', plan.cut)
      savePreference('doneness', plan.choice)
    }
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

  return {
    session, mode, pending, waiting, caseStatus, error, storageError, startRest, reached,
    rested: Boolean(restUntil && completed === restUntil),
    device, unit, connect, stop, setTarget, rename, reset: () => dashboard.remove(slot.id),
  }
}
