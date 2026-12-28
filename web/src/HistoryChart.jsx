import { useMemo, useState } from 'react'
import { CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis } from 'recharts'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

const overview = {
  internal: { label: 'Internal', color: 'var(--chart-1)', read: point => point.internal },
  ambient: { label: 'Ambient', color: 'var(--chart-2)', read: point => point.ambient },
}
const sensorSeries = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [
  `sensor${i + 1}`, {
    label: i === 0 ? 'S1 (tip)' : `S${i + 1}`,
    color: `var(--chart-${i + 1})`,
    read: point => point.sensors[i],
  },
]))
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
export const convert = (value, unit) => unit === 'F' ? value * 1.8 + 32 : value

export function SensorReadings({ sensors, unit }) {
  return <Card>
    <CardHeader><CardTitle>Internal sensors</CardTitle></CardHeader>
    <CardContent>
      <dl className="grid grid-cols-5 divide-x text-center">
        {Object.values(sensorSeries).map(({ label, color }, i) =>
          <div key={label} className="flex flex-col items-center gap-1">
            <dt className="flex items-center gap-1.5 text-xs text-muted-foreground sm:text-sm">
              <i className="hidden w-4 border-t-2 sm:block" style={{ borderColor: color }}/>{label}
            </dt>
            <dd className="text-sm font-medium sm:text-2xl">{convert(sensors[i], unit).toFixed(1)}°<span className="max-sm:sr-only">{unit}</span></dd>
          </div>)}
      </dl>
      <p className="mt-4 text-center text-sm text-muted-foreground">From tip to handle. The dial, alerts and estimate use the lowest reading.</p>
    </CardContent>
  </Card>
}

export function HistoryChart({ points, target, unit }) {
  const [range, setRange] = useState('All')
  const [view, setView] = useState('Overview')
  const pro = Boolean(points.at(-1).sensors)
  const series = pro && view === 'Sensors' ? sensorSeries : overview
  const data = useMemo(() => {
    const start = points.at(-1).time - ({ '15m': 900000, '1h': 3600000, All: Infinity })[range]
    const result = []
    // Keep both extrema per bucket so brief peaks survive long sessions.
    const visible = points.filter(p => p.time >= start && (series === overview || p.sensors))
    const entries = Object.entries(series)
    const stride = Math.ceil(visible.length / 300)
    for (let i = 0; i < visible.length; i += stride) {
      const group = visible.slice(i, i + stride)
      const keep = new Set([group[0], group.at(-1)])
      if (group.length > 2) {
        for (const [, { read }] of entries) {
          keep.add(group.reduce((a,b) => read(a) < read(b) ? a : b))
          keep.add(group.reduce((a,b) => read(a) > read(b) ? a : b))
        }
      }
      for (const point of group) {
        if (!keep.has(point)) continue
        const { time } = point
        if (time - result.at(-1)?.time > Math.max(60000, stride * 15000)) result.push({ time: time - 1 })
        const row = { time }
        for (const [key, { read }] of entries) row[key] = convert(read(point), unit)
        result.push(row)
      }
    }
    return result
  }, [points, range, unit, series])
  return <Card className="min-w-0">
    <CardHeader>
      <CardTitle>Temperature history</CardTitle>
      <CardAction>
        <ToggleGroup aria-label="Chart range" variant="outline" size="sm" spacing={0} value={[range]} onValueChange={([v]) => v && setRange(v)}>
          {['15m', '1h', 'All'].map(v => <ToggleGroupItem key={v} value={v}>{v}</ToggleGroupItem>)}
        </ToggleGroup>
      </CardAction>
    </CardHeader>
    <CardContent className="flex flex-1 flex-col gap-5">
      {pro && <ToggleGroup aria-label="Temperature series" variant="outline" size="sm" spacing={0} value={[view]} onValueChange={([v]) => v && setView(v)}>
        <ToggleGroupItem value="Overview">Overview</ToggleGroupItem>
        <ToggleGroupItem value="Sensors">All five sensors</ToggleGroupItem>
      </ToggleGroup>}
      <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
        {Object.entries(series).map(([key, item]) => <span key={key} className="flex items-center gap-2"><i className="w-5 border-t-2" style={{ borderColor: item.color }}/>{item.label}</span>)}
        {target != null && <span className="flex items-center gap-2"><i className="w-5 border-t border-dashed"/>Target</span>}
      </div>
      <ChartContainer config={series} className="aspect-auto min-h-60 w-full flex-1">
        <LineChart data={data} margin={{ right: 12, top: 8 }}>
          <CartesianGrid vertical={false}/>
          <XAxis dataKey="time" type="number" domain={data.length === 1 ? [data[0].time - 60000, data[0].time] : ['dataMin', 'dataMax']} tickFormatter={clock.format} axisLine={false} tickLine={false} minTickGap={35} tickMargin={10}/>
          <YAxis width={44} unit="°" domain={['auto','auto']} tickLine={false} axisLine={false}/>
          {target != null && <ReferenceLine y={convert(target, unit)} ifOverflow="extendDomain" stroke="var(--muted-foreground)" strokeDasharray="5 5"/>}
          <ChartTooltip content={<ChartTooltipContent labelFormatter={(_, payload) => clock.format(payload[0].payload.time)} formatter={(value, key) => `${series[key].label} ${value.toFixed(1)}°${unit}`}/>}/>
          {Object.keys(series).map(key => <Line key={key} dataKey={key} stroke={`var(--color-${key})`} strokeWidth={2.5} dot={data.length === 1} isAnimationActive={false}/>)}
        </LineChart>
      </ChartContainer>
    </CardContent>
  </Card>
}
