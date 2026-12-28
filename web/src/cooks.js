import { openDB } from 'idb'

let database
function db() {
  database ??= openDB('ember-meater', 1, {
    upgrade(store) {
      store.createObjectStore('cooks', { keyPath: 'id' })
      store.createObjectStore('points', { keyPath: ['id', 'bucket'] })
    },
  })
  return database
}

const bounds = id => IDBKeyRange.bound([id, 0], [id, Infinity])
export const bucket = point => Math.floor(point.time / 1000)

export async function record(cook, point) {
  const tx = (await db()).transaction(['cooks', 'points'], 'readwrite')
  await Promise.all([
    tx.objectStore('cooks').put(cook),
    tx.objectStore('points').put({ id: cook.id, bucket: bucket(point), ...point }),
    tx.done,
  ])
}

export async function savedCooks() {
  const cooks = await (await db()).getAll('cooks')
  return cooks.sort((a, b) => b.start - a.start)
}

export async function samples(id) {
  const points = await (await db()).getAll('points', bounds(id))
  // Older Pro cooks saved the tip as the internal temperature.
  for (const point of points) {
    if (point.sensors) point.internal = Math.min(...point.sensors)
  }
  return points
}

export async function removeCook(id) {
  const tx = (await db()).transaction(['cooks', 'points'], 'readwrite')
  await Promise.all([
    tx.objectStore('cooks').delete(id),
    tx.objectStore('points').delete(bounds(id)),
    tx.done,
  ])
}

// Use only the latest uninterrupted five minutes of heating, not ambient heat.
export function estimate(points, target, temperature = point => point.internal) {
  const last = points.at(-1)
  if (!last || target == null) return null
  const current = temperature(last)
  if (current >= target) return 0
  let first = last
  for (let i = points.length - 2; i >= 0; i--) {
    const point = points[i]
    if (last.time - point.time > 300000 || first.time - point.time > 60000) break
    first = point
  }
  const rise = current - temperature(first)
  const elapsed = last.time - first.time
  if (elapsed < 120000 || rise < 0.5) return null
  return Math.ceil((target - current) * elapsed / rise)
}

// Off the heat, the meat evens out: its coldest spot climbs towards the average. So take it
// out when the average of the sensors in the meat reaches the target.
// ponytail: assumes the full climb. Scale it down if real rests fall short of the target.
export function pullEstimate(points, target) {
  const last = points.at(-1)
  if (!last?.sensors) return null
  // A sensor within 8°C of ambient is outside the meat and would make this too early.
  const inside = last.sensors.flatMap((value, i) => value <= last.ambient - 8 ? [i] : [])
  if (!inside.length) return null
  return estimate(points, target, point => inside.reduce((sum, i) => sum + point.sensors[i], 0) / inside.length)
}

// Whole cuts only. Minimums and rest times: FoodSafety.gov safe temperature chart.
const wholeCut = { minimum: 63, choices: { Medium: 63, 'Medium well': 68, 'Well done': 72 } }
export const cuts = {
  Steak: wholeCut,
  'Beef roast': wholeCut,
  'Pork chop': wholeCut,
  'Chicken breast': { minimum: 74, choices: { 'Fully cooked': 74 } },
}

export function pullWait(points, target, plan) {
  const direct = estimate(points, target)
  if (!plan?.cut || direct === 0) return direct
  const minimum = cuts[plan.cut].minimum
  if (target <= minimum) return direct
  const floor = estimate(points, minimum)
  const carryover = pullEstimate(points, target)
  return floor == null || carryover == null ? direct : Math.max(floor, carryover)
}

export function example() {
  const end = Date.now()
  const points = Array.from({ length: 85 }, (_, i) => {
    const tip = 6 + i * 0.45 + Math.sin(i / 6)
    const sensors = [0, -1.2, 0.7, 2.8, 6.4].map(offset =>
      tip + offset * (1 - Math.exp(-i / 25)) * (1 + 0.15 * Math.sin(i / 8)))
    return {
      time: end - (84 - i) * 30000,
      battery: 73,
      internal: Math.min(...sensors),
      sensors,
      ambient: 114 - 56 * Math.exp(-i / 10) + 5 * Math.sin(i / 5) + 2 * Math.sin(i),
    }
  })
  return { name: 'Ribeye steak', target: 60, start: points[0].time, points }
}
