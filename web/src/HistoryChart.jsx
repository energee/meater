import { useMemo, useState } from 'react'
import { CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis } from 'recharts'
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

const series = {
  internal: { label: 'Probe', color: 'var(--chart-1)' },
  ambient: { label: 'Ambient', color: 'var(--chart-2)' },
}
const keys = Object.keys(series)
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
export const convert = (value, unit) => unit === 'F' ? value * 1.8 + 32 : value

export function HistoryChart({ points, target, unit }) {
  const [range, setRange] = useState('All')
  const data = useMemo(() => {
    const start = points.at(-1).time - ({ '15m': 900000, '1h': 3600000, All: Infinity })[range]
    const result = []
    // Keep both extrema per bucket so brief peaks survive long sessions.
    const visible = range === 'All' ? points : points.filter(p => p.time >= start)
    const stride = Math.ceil(visible.length / 300)
    for (let i = 0; i < visible.length; i += stride) {
      const group = visible.slice(i, i + stride)
      const keep = new Set([group[0], group.at(-1)])
      if (group.length > 2) {
        for (const key of keys) {
          keep.add(group.reduce((a,b) => a[key] < b[key] ? a : b))
          keep.add(group.reduce((a,b) => a[key] > b[key] ? a : b))
        }
      }
      for (const point of group) {
        if (!keep.has(point)) continue
        const { time } = point
        if (time - result.at(-1)?.time > Math.max(60000, stride * 15000)) result.push({ time: time - 1 })
        result.push({ time, internal: convert(point.internal, unit), ambient: convert(point.ambient, unit) })
      }
    }
    return result
  }, [points, range, unit])
  return <section aria-label="Temperature history" className="min-w-0">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-medium">Temperature history</h2>
        <ToggleGroup aria-label="Chart range" size="sm" spacing={0} value={[range]} onValueChange={([v]) => v && setRange(v)}>
          {['15m', '1h', 'All'].map(v => <ToggleGroupItem key={v} value={v}>{v}</ToggleGroupItem>)}
        </ToggleGroup>
      </div>
      <ChartContainer config={series} className="aspect-auto h-56 w-full sm:h-72">
        <LineChart data={data} margin={{ right: 12, top: 8 }}>
          <CartesianGrid vertical={false}/>
          <XAxis dataKey="time" type="number" domain={data.length === 1 ? [data[0].time - 60000, data[0].time] : ['dataMin', 'dataMax']} tickFormatter={clock.format} axisLine={false} tickLine={false} minTickGap={35} tickMargin={10}/>
          <YAxis width={44} unit="°" domain={['auto','auto']} tickLine={false} axisLine={false}/>
          {target != null && <ReferenceLine y={convert(target, unit)} ifOverflow="extendDomain" stroke="var(--muted-foreground)" strokeDasharray="1 4"/>}
          <ChartTooltip content={<ChartTooltipContent labelFormatter={(_, payload) => clock.format(payload[0].payload.time)} formatter={(value, key) => `${series[key].label} ${value.toFixed(1)}°${unit}`}/>}/>
          {keys.map(key => <Line key={key} dataKey={key} stroke={`var(--color-${key})`} strokeWidth={2}
            strokeDasharray={key === 'ambient' ? '6 4' : undefined} dot={data.length === 1} isAnimationActive={false}/>)}
        </LineChart>
      </ChartContainer>
  </section>
}
