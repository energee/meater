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

// Don't measure trends or estimate finish times across gaps in readings.
export function recentStart(points) {
  const last = points.at(-1)
  let first = last
  for (let i = points.length - 2; i >= 0; i--) {
    const point = points[i]
    if (last.time - point.time > 300000 || first.time - point.time > 60000) break
    first = point
  }
  return first
}

export function estimate(points, target, temperature = point => point.internal) {
  const last = points.at(-1)
  if (!last || target == null) return null
  const current = temperature(last)
  if (current >= target) return 0
  const first = recentStart(points)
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

// Rest suggestions are culinary estimates by size, separate from FoodSafety.gov minimums.
const wholeCut = { minimum: 63, choices: { Medium: 63, 'Medium well': 68, 'Well done': 72 } }
const beefAndLamb = {
  ...wholeCut,
  choices: { Rare: (125 - 32) / 1.8, 'Medium rare': (135 - 32) / 1.8, ...wholeCut.choices },
}
const poultry = { group: 'Poultry', minimum: 74, choices: { 'Fully cooked': 74 } }
const barbecue = { minimum: 63, choices: { 'Check tenderness': 93 }, byWeight: true, exact: true }
export const cuts = {
  Steak: { ...beefAndLamb, group: 'Beef', rest: [3, 5, 10] },
  'Beef roast': { ...beefAndLamb, group: 'Beef', rest: [10, 20, 30], byWeight: true },
  Brisket: { ...barbecue, group: 'Beef', rest: [20, 30, 60] },
  'Beef burger': { group: 'Beef', minimum: 71.2, choices: { 'Fully cooked': 71.2 }, rest: [3, 4, 5] },
  'Pork chop': { ...wholeCut, group: 'Pork', rest: [3, 5, 8] },
  'Pork loin': { ...wholeCut, group: 'Pork', rest: [10, 15, 20], byWeight: true },
  'Pork tenderloin': { ...wholeCut, group: 'Pork', rest: [5, 8, 10] },
  'Pork shoulder': { ...barbecue, group: 'Pork', rest: [15, 30, 45] },
  'Chicken breast': { ...poultry, rest: [3, 5, 8] },
  'Chicken thigh': { ...poultry, rest: [3, 5, 8], choices: { 'Fully cooked': 74, Tender: 80 } },
  'Whole chicken': { ...poultry, rest: [10, 15, 20], byWeight: true },
  'Turkey breast': { ...poultry, rest: [10, 15, 20], byWeight: true },
  'Whole turkey': { ...poultry, rest: [20, 25, 30], byWeight: true, largeBird: true },
  'Lamb chop': { ...beefAndLamb, group: 'Lamb', rest: [3, 5, 8] },
  'Leg of lamb': { ...beefAndLamb, group: 'Lamb', rest: [10, 15, 25], byWeight: true },
  Salmon: { group: 'Fish', minimum: 63, choices: { 'Fully cooked': 63 }, rest: [3, 4, 5] },
}

const sizeLabels = {
  thickness: { F: ['Under 1 in', '1–1½ in', 'Over 1½ in'], C: ['Under 2.5 cm', '2.5–4 cm', 'Over 4 cm'] },
  weight: { F: ['Under 3 lb', '3–6 lb', 'Over 6 lb'], C: ['Under 1.4 kg', '1.4–2.7 kg', 'Over 2.7 kg'] },
  turkey: { F: ['Under 12 lb', '12–18 lb', 'Over 18 lb'], C: ['Under 5.4 kg', '5.4–8 kg', 'Over 8 kg'] },
}

export function restSizes(preset, unit) {
  if (preset?.largeBird) return sizeLabels.turkey[unit]
  return preset?.byWeight ? sizeLabels.weight[unit] : sizeLabels.thickness[unit]
}

export function pullWait(points, target, plan) {
  const direct = estimate(points, target)
  if (!plan?.cut || direct === 0) return direct
  const { minimum, exact } = cuts[plan.cut]
  if (exact || target <= minimum) return direct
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
