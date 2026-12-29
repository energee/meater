const ranges = { '15m': 900000, '1h': 3600000, All: Infinity }
const keys = ['internal', 'ambient']

export const convert = (value, unit) => unit === 'F' ? value * 1.8 + 32 : value

// Keep both extrema in each bucket so brief peaks survive long sessions.
function sample(points, start, fields, visit) {
  let first = 0
  while (first < points.length && points[first].time < start) first++
  const stride = Math.ceil((points.length - first) / 300)
  let last
  function emit(point) {
    visit(point, point.time - last > Math.max(60000, stride * 15000))
    last = point.time
  }
  for (let i = first; i < points.length; i += stride) {
    const end = Math.min(i + stride, points.length)
    if (stride <= 2) {
      for (let j = i; j < end; j++) emit(points[j])
      continue
    }
    const keep = new Set([i, end - 1])
    for (const field of fields) {
      let low = i, high = i
      for (let j = i + 1; j < end; j++) {
        if (points[j][field] < points[low][field]) low = j
        if (points[j][field] > points[high][field]) high = j
      }
      keep.add(low).add(high)
    }
    for (let j = i; j < end; j++) if (keep.has(j)) emit(points[j])
  }
}

export function singleHistory(points, range, unit) {
  const data = []
  const start = points.at(-1).time - ranges[range]
  sample(points, start, keys, (point, gap) => {
    const { time } = point
    if (gap) data.push({ time: time - 1 })
    data.push({ time, internal: convert(point.internal, unit), ambient: convert(point.ambient, unit) })
  })
  return data
}

// Probes report asynchronously. Merge on wall-clock seconds, never by array index.
// A separate line per uninterrupted run bridges other probes' samples, not outages.
export function combinedHistory(slots, range, unit, field) {
  const end = Math.max(...slots.map(slot => slot.session.points.at(-1).time))
  const rows = new Map()
  const lines = []
  for (const { number, session } of slots) {
    let line
    sample(session.points, end - ranges[range], [field], (point, gap) => {
      if (!line || gap) {
        line = { key: `line${lines.length}`, number, name: session.name, count: 0 }
        lines.push(line)
      }
      const time = Math.floor(point.time / 1000) * 1000
      if (!rows.has(time)) rows.set(time, { time })
      rows.get(time)[line.key] = convert(point[field], unit)
      line.count++
    })
  }
  return { data: [...rows.values()].sort((a, b) => a.time - b.time), lines }
}
