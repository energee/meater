import { estimate, pullEstimate, pullWait, recentStart } from './cooks.js'
import { convert } from './history.js'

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
