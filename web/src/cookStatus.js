import { estimate, pullEstimate, pullWait, recentStart } from './cooks.js'
import { convert } from './history.js'
import { reading } from './temperatures.js'

// Browser agents and the local MCP bridge read the same active sessions.
export function probeReadings(feed, unit, details = false) {
  const probes = feed.probes.map(probe => {
    const point = reading(probe, unit)
    if (!details || point.status !== 'live') return point
    return { ...point, ...cookStatus(feed.sessions.get(probe.id), unit) }
  })
  return { unit, probes }
}

export function temperatureHistory(feed, { probeId, unit, limit = 60, before }) {
  const probe = feed.probes.find(p => p.id === probeId)
  if (!probe) return { status: 'probe_unavailable', samples: [] }
  if (!Number.isInteger(limit) || limit < 1 || limit > 300) throw new RangeError('Limit must be 1–300 samples.')
  const points = feed.sessions.get(probeId)?.points ?? []
  let end = points.length
  if (before != null) {
    let low = 0
    while (low < end) {
      const mid = Math.floor((low + end) / 2)
      if (points[mid].time < before) low = mid + 1
      else end = mid
    }
  }
  const start = Math.max(0, end - limit)
  const samples = []
  for (let i = start; i < end; i++) {
    const { time, internal, ambient } = points[i]
    samples.push({ time, internal: convert(internal, unit), ambient: convert(ambient, unit) })
  }
  return { probeId, status: reading(probe, unit).status, unit, samples, nextBefore: start ? points[start].time : null }
}

export function cookTiming({ points, target, plan }) {
  const wait = plan ? pullWait(points, target, plan) : pullEstimate(points, target)
  const remaining = plan ? wait : estimate(points, target)
  const ready = remaining == null ? null : remaining + (plan?.minutes ?? 0) * 60000
  return { wait, remaining, ready }
}

export function cookStatus(session, unit, timing) {
  const { points, start, plan, restUntil, alerted } = session
  const last = points.at(-1)
  const first = recentStart(points)
  const minutes = (last.time - first.time) / 60000
  function trend(field) {
    if (minutes < 1) return null
    const delta = convert(last[field], unit) - convert(first[field], unit)
    return Number((delta / minutes).toFixed(2))
  }
  let stage = 'monitoring'
  let finish = null
  if (restUntil) {
    stage = Date.now() < restUntil ? 'resting' : 'rest_complete'
    finish = restUntil
  } else if (alerted) {
    stage = 'alert_triggered'
  } else if (session.target != null) {
    stage = 'cooking'
    const { ready } = timing ?? cookTiming(session)
    if (ready != null) finish = last.time + ready
  }
  return {
    stage, cut: plan?.cut ?? null, elapsedSeconds: Math.floor((last.time - start) / 1000),
    internalPerMinute: trend('internal'), ambientPerMinute: trend('ambient'),
    estimatedFinishAt: finish == null ? null : new Date(finish).toISOString(),
  }
}
