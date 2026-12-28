import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Bluetooth, Battery, BellRing, CircleAlert, Flame, ShieldCheck, Smartphone } from 'lucide-react'
import { Field, FieldLabel } from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Separator } from '@/components/ui/separator'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Spinner } from '@/components/ui/spinner'
import { useMonitor } from './useMonitor'
import { estimate } from './cooks'
import { HistoryChart, SensorReadings, convert } from './HistoryChart'
import { TargetDialog, CookHistory } from './Dialogs'
import './index.css'

const labels = { idle: 'Not connected', live: 'Connected', reconnecting: 'Reconnecting…', demo: 'Sample cook', saved: 'Saved cook', ended: 'Disconnected' }
const available = Boolean(navigator.bluetooth)
const clock = time => new Date(time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const duration = ms => {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(n => String(n).padStart(2, '0')).join(':')
}

function Dial({ point, target, unit }) {
  const temp = value => value == null ? `—°${unit}` : `${convert(value, unit).toFixed(1)}°${unit}`
  const fraction = point && target ? Math.max(0, Math.min(1, point.internal / target)) : 0
  const arc = 'M56 219 A122 122 0 1 1 244 219'
  return <Card>
    <CardHeader className="justify-center"><CardTitle>{point?.sensors ? 'Lowest internal temperature' : 'Internal temperature'}</CardTitle></CardHeader>
    <CardContent className="flex flex-1 flex-col justify-center gap-3">
      <div className="relative mx-auto w-full max-w-72">
        <svg viewBox="0 0 300 240" fill="none" strokeWidth="12" aria-hidden="true">
          <path d={arc} pathLength="100" stroke="var(--border)" strokeLinecap="round"/>
          {fraction > 0 && <path d={arc} pathLength="100" stroke="var(--primary)" strokeLinecap="round" strokeDasharray={`${fraction * 100} 100`}/>}
          <path d="M69 208 A105 105 0 1 1 231 208" stroke="var(--muted-foreground)" strokeWidth="5" pathLength="100" strokeDasharray=".2 1.796"/>
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 pt-9">
          <strong className="text-4xl font-semibold tracking-tight text-primary sm:text-[2.65rem]">{temp(point?.internal)}</strong>
          <span className="text-sm text-muted-foreground">{target != null ? `Target ${temp(target)}` : point ? 'No target set' : 'Waiting for probe'}</span>
        </div>
      </div>
      <Separator/>
      <div className="flex items-center justify-between pt-1"><span className="text-muted-foreground">Ambient</span><strong className="text-2xl font-medium text-chart-2">{temp(point?.ambient)}</strong></div>
    </CardContent>
  </Card>
}

function Timing({ session, live, stale }) {
  const time = session.points.at(-1).time
  const remaining = estimate(session.points, session.target)
  const showEstimate = !stale && remaining != null
  const finished = !live && stale
  return <Card><CardContent>
    <dl className="grid gap-4 sm:grid-cols-3 sm:divide-x">
      {[
        ['Elapsed', duration(time - session.start)],
        finished ? ['Started', clock(session.start)] : ['Remaining', showEstimate ? duration(remaining) : live && !stale ? 'Calculating' : '—'],
        finished ? ['Last reading', clock(time)] : ['Estimated finish', showEstimate ? clock(time + remaining) : '—'],
      ].map(([key, value]) => <div key={key} className="flex items-center justify-between sm:block sm:pl-5">
        <dt className="text-sm text-muted-foreground">{key}</dt><dd className="text-xl font-medium sm:text-2xl">{value}</dd>
      </div>)}
    </dl>
  </CardContent></Card>
}

function ReadingAge({ time }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const age = Math.max(0, Math.floor((now - time) / 1000))
  return <span>Last reading {age ? `${age}s ago` : 'just now'}</span>
}

function App() {
  const monitor = useMonitor()
  const { session, mode, pending, waiting, device, error, storageError, reached } = monitor
  const [unit, setUnit] = useState('F')
  const [expired, setExpired] = useState(null)
  const reconnecting = mode === 'reconnecting'
  const live = mode === 'live' || reconnecting
  const point = session?.points.at(-1)
  const stale = reconnecting || (live && expired === point.time)
  useEffect(() => {
    if (!live) return
    const timer = setTimeout(() => setExpired(point.time), 60000)
    return () => clearTimeout(timer)
  }, [live, point?.time])
  const connectControls = <>
    <Button disabled={pending || !available} onClick={() => monitor.connect()} size="lg">
      {pending ? <Spinner data-icon="inline-start"/> : <Bluetooth data-icon="inline-start"/>}
      {waiting ? 'Waiting for probe…' : pending ? 'Connecting…' : device ? `Reconnect ${device.name || 'probe'}` : 'Connect probe'}
    </Button>
    {pending ? <Button variant="outline" onClick={monitor.stop}>Cancel</Button> :
      device && <Button variant="outline" onClick={() => monitor.connect(true)}>Choose another probe</Button>}
  </>
  return <>
    <header className="border-b">
      <div className="mx-auto flex h-18 max-w-6xl items-center gap-3 px-4 sm:px-8">
        <div className="mr-auto flex items-center gap-1.5 text-2xl font-semibold tracking-tight"><Flame className="size-7 fill-primary text-primary"/>Ember</div>
        <CookHistory disabled={live || pending} onView={monitor.view} onRemove={id => { if (session?.id === id) monitor.reset() }}/>
        <ToggleGroup value={[unit]} onValueChange={([v]) => v && setUnit(v)} aria-label="Temperature unit" variant="outline" spacing={0}>
          <ToggleGroupItem value="F">°F</ToggleGroupItem><ToggleGroupItem value="C">°C</ToggleGroupItem>
        </ToggleGroup>
      </div>
    </header>
    <main className="mx-auto flex max-w-6xl flex-col gap-5 px-4 py-7 sm:px-8 sm:py-10">
      <div className="flex flex-wrap items-center gap-3 pb-1">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{session?.name || 'Probe monitor'}</h1>
        <Badge variant={live && !stale ? 'default' : 'secondary'}>{reconnecting && <Spinner/>}{stale && !reconnecting ? 'Stale reading' : labels[mode]}</Badge>
        {point?.battery != null && (
          <span className="flex items-center gap-1 text-sm text-muted-foreground">
            <Battery aria-hidden="true">
              <rect x="4" y="8" width={12 * point.battery / 100} height="8" rx="0.75"
                stroke="none" fill={point.battery <= 20 ? 'var(--destructive)' : 'currentColor'}/>
            </Battery>
            <span className="sr-only">Battery level: </span>{point.battery}%
          </span>
        )}
        {session && <div className="ml-auto flex flex-wrap gap-2">
          {live ? <><TargetDialog target={session.target} unit={unit} onSave={monitor.setTarget}/><Button variant="outline" onClick={monitor.stop}><Smartphone data-icon="inline-start"/>Release to phone</Button></> :
            <><Button variant="ghost" disabled={pending} onClick={monitor.reset}>{mode === 'ended' ? 'End cook' : 'Close'}</Button>{available && connectControls}</>}
        </div>}
      </div>
      {available && <Field orientation="horizontal">
        <Switch id="auto-reconnect" checked={monitor.autoReconnect} onCheckedChange={monitor.changeAutoReconnect}/>
        <FieldLabel htmlFor="auto-reconnect">Auto-reconnect</FieldLabel>
      </Field>}
      {waiting && <Alert><Bluetooth/><AlertTitle>Waiting for probe</AlertTitle>
        <AlertDescription>Close the MEATER app on your phone and keep the probe nearby. Ember will retry automatically.</AlertDescription>
      </Alert>}
      {mode === 'ended' && !pending && !error && <Alert><Smartphone/><AlertTitle>Probe released</AlertTitle>
        <AlertDescription>Open MEATER on your phone. Ember won’t reconnect until you ask. Reconnect here to resume this cook.</AlertDescription>
      </Alert>}
      {error && <Alert variant="destructive"><CircleAlert/><AlertTitle>Connection or storage problem</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
      {storageError && <Alert><CircleAlert/><AlertTitle>History unavailable</AlertTitle><AlertDescription>Allow browser storage to save new readings. Live readings still work.</AlertDescription></Alert>}
      {reconnecting ? <Alert><Bluetooth/><AlertTitle>Connection lost. Showing the last reading.</AlertTitle>
        <AlertDescription>Ember will keep trying this probe. Keep it nearby and this tab open. Alerts resume when readings return.</AlertDescription>
      </Alert> : stale && <Alert><CircleAlert/><AlertTitle>No new reading for over a minute. Check the probe and reconnect.</AlertTitle></Alert>}
      {reached && <Alert><BellRing/><AlertTitle>Target reached</AlertTitle><AlertDescription>Check the internal temperature before serving.</AlertDescription></Alert>}
      <div className="grid gap-5 md:grid-cols-[minmax(18rem,1fr)_minmax(0,1.9fr)]">
        <Dial point={point} target={session?.target} unit={unit}/>
        {session ? <HistoryChart points={session.points} target={session.target} unit={unit}/> :
          <Card className="max-md:order-first"><Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon"><Bluetooth/></EmptyMedia>
              <EmptyTitle>{available ? 'Connect your MEATER' : 'Web Bluetooth unavailable'}</EmptyTitle>
              <EmptyDescription>{available ? 'Remove the probe from its charger and close the MEATER app. For Pro, choose MEATER+ or lowercase meater2, not the MEATER2 dock.' : 'Open this page in Chrome or Edge on a Mac or Windows PC, or Chrome on Android. Safari and iOS don’t support Web Bluetooth.'}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>{available && connectControls}<Button variant="outline" disabled={pending} onClick={() => monitor.view()}>View sample cook</Button></EmptyContent>
          </Empty></Card>}
      </div>
      {point?.sensors && <SensorReadings sensors={point.sensors} unit={unit}/>}
      {session?.target != null && <Timing session={session} live={live} stale={stale || mode === 'ended' || mode === 'saved'}/>}
      <footer className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
        <span className="flex items-center gap-2"><ShieldCheck className="size-4"/>Readings stay in this browser</span>
        {live ? <ReadingAge time={point.time}/> : <span>{mode === 'demo' ? 'Simulated temperatures' : point ? `Last reading ${new Date(point.time).toLocaleString()}` : 'Bluetooth only. No account needed.'}</span>}
      </footer>
    </main>
  </>
}

createRoot(document.getElementById('root')).render(<App/>)
