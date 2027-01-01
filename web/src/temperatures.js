import { convert } from './history.js'

export function reading(probe, unit) {
  if (probe.status !== 'live') return probe
  const { id, name, time, internal, ambient, target } = probe
  const age = Date.now() - time
  if (age < 0 || age >= 60000) return { id, name, status: 'stale' }
  return { id, name, status: 'live', sampledAt: new Date(time).toISOString(),
    internal: convert(internal, unit), ambient: convert(ambient, unit),
    target: target == null ? null : convert(target, unit) }
}

// Both transports publish a new snapshot on each update. Never wait on another probe.
export function waitForTemperature(feed, {
  probeId, unit, field = 'internal', direction = 'at_least', threshold, timeoutSeconds = 30,
}, signal) {
  const current = () => feed.probes?.find(probe => probe.id === probeId)
  const initialTime = current()?.time
  return new Promise(resolve => {
    const timer = setTimeout(() => check('timeout'), timeoutSeconds * 1000)
    const cancel = () => finish('cancelled')
    const update = () => check()
    function finish(reason) {
      clearTimeout(timer)
      feed.events.removeEventListener('update', update)
      signal.removeEventListener('abort', cancel)
      resolve(reason)
    }
    function check(fallback) {
      const probe = current()
      if (!probe) return finish(feed.probes ? 'probe_unavailable' : 'sharing_stopped')
      const point = reading(probe, unit)
      if (point.status !== 'live') return finish(point.status)
      if (threshold == null) {
        if (probe.time > initialTime) return finish('new_reading')
      } else if (direction === 'at_least' ? point[field] >= threshold : point[field] <= threshold) {
        return finish('threshold_met')
      }
      if (fallback) finish(fallback)
    }
    if (signal.aborted) return cancel()
    signal.addEventListener('abort', cancel, { once: true })
    feed.events.addEventListener('update', update)
    check()
  })
}
