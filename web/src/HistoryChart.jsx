import { useMemo, useState } from 'react'
import { CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis } from 'recharts'
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { combinedHistory, singleHistory, convert } from './history'

const series = {
  internal: { label: 'Probe', color: 'var(--chart-1)' },
  ambient: { label: 'Ambient', color: 'var(--chart-2)' },
}
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const patterns = ['', '7 4', '2 4', '9 3 2 3', '12 4']
const preciseClock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' })
const pattern = number => patterns[(number - 1) % patterns.length]

function Plot({ data, config, unit, target, children }) {
  const time = data.at(-1).time - data[0].time < 300000 ? preciseClock : clock
  return <ChartContainer config={config} className="aspect-auto h-56 w-full sm:h-72">
    <LineChart data={data} margin={{ right: 12, top: 8 }}>
      <CartesianGrid vertical={false}/>
      <XAxis dataKey="time" type="number" domain={data.length === 1 ? [data[0].time - 60000, data[0].time] : ['dataMin', 'dataMax']} tickFormatter={time.format} axisLine={false} tickLine={false} minTickGap={35} tickMargin={10}/>
      <YAxis width={44} unit="°" domain={['auto','auto']} tickLine={false} axisLine={false}/>
      {target != null && <ReferenceLine y={convert(target, unit)} ifOverflow="extendDomain" stroke="var(--muted-foreground)" strokeDasharray="1 4"/>}
      <ChartTooltip content={<ChartTooltipContent labelFormatter={(_, payload) => time.format(payload[0].payload.time)} formatter={(value, key) => `${config[key].label} ${value.toFixed(1)}°${unit}`}/>}/>
      {children}
    </LineChart>
  </ChartContainer>
}

function ChartHeader({ range, onRange }) {
  return <div className="flex flex-wrap items-center justify-between gap-3">
    <h2 className="text-sm font-medium">Temperature history</h2>
    <ToggleGroup aria-label="Chart range" size="sm" spacing={0} value={[range]} onValueChange={([v]) => v && onRange(v)}>
      {['15m', '1h', 'All'].map(v => <ToggleGroupItem key={v} value={v}>{v}</ToggleGroupItem>)}
    </ToggleGroup>
  </div>
}

export function HistoryChart({ points, target, unit }) {
  const [range, setRange] = useState('All')
  const data = useMemo(() => singleHistory(points, range, unit), [points, range, unit])
  return <section aria-label="Temperature history" className="grid min-w-0 gap-5">
    <ChartHeader range={range} onRange={setRange}/>
    <Plot data={data} config={series} unit={unit} target={target}>
      {Object.keys(series).map(key => <Line key={key} dataKey={key} stroke={`var(--color-${key})`} strokeWidth={2}
        strokeDasharray={key === 'ambient' ? '6 4' : undefined} dot={data.length === 1} isAnimationActive={false}/>)}
    </Plot>
  </section>
}

export function CombinedHistory({ slots, unit }) {
  const [range, setRange] = useState('All')
  const [field, setField] = useState('internal')
  const [hidden, setHidden] = useState([])
  const visible = slots.filter(slot => !hidden.includes(slot.id))
  const selected = visible.length ? visible : slots
  const { data, lines } = combinedHistory(selected, range, unit, field)
  const config = Object.fromEntries(lines.map(line => [line.key, { label: line.name }]))
  return <section aria-label="Combined temperature history" className="grid min-w-0 gap-4 border-t pt-4">
    <ChartHeader range={range} onRange={setRange}/>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <ToggleGroup multiple aria-label="Visible probes" className="flex-wrap" variant="outline" value={selected.map(slot => slot.id)} onValueChange={ids => {
        if (ids.length) setHidden(slots.filter(slot => !ids.includes(slot.id)).map(slot => slot.id))
      }}>
        {slots.map(({ id, session, number }) => <ToggleGroupItem key={id} value={id} className="max-w-full">
          <svg width="28" height="8" aria-hidden="true"><path d="M0 4H28" stroke="currentColor" strokeWidth="2" strokeDasharray={pattern(number)}/></svg>
          <span className="truncate">{session.name}</span>
        </ToggleGroupItem>)}
      </ToggleGroup>
      <ToggleGroup aria-label="Temperature to compare" spacing={0} value={[field]} onValueChange={([v]) => v && setField(v)}>
        {Object.entries(series).map(([key, item]) => <ToggleGroupItem key={key} value={key}>{item.label}</ToggleGroupItem>)}
      </ToggleGroup>
    </div>
    <Plot data={data} config={config} unit={unit} target={selected.length === 1 ? selected[0].session.target : null}>
      {lines.map(line => <Line key={line.key} dataKey={line.key} stroke={line.number % 2 ? 'var(--chart-1)' : 'var(--chart-2)'}
        strokeDasharray={pattern(line.number)} strokeWidth={2} dot={line.count === 1} connectNulls isAnimationActive={false}/>)}
    </Plot>
  </section>
}
