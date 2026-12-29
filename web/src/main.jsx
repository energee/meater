import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Bluetooth, Battery, BellRing, CircleAlert, Smartphone } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader } from '@/components/ui/empty'
import { Separator } from '@/components/ui/separator'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Spinner } from '@/components/ui/spinner'
import { useDashboard, useMonitor } from './useMonitor'
import { cuts, estimate, pullEstimate, pullWait } from './cooks'
import { HistoryChart, CombinedHistory } from './HistoryChart'
import { convert } from './history'
import { TargetDialog, CookHistory, Settings, ProbeName } from './Dialogs'
import logo from './meater.svg'
import './index.css'

const labels = { live: 'Connected', reconnecting: 'Reconnecting…', demo: 'Sample cook', saved: 'Saved cook', ended: 'Disconnected' }
// Why the case has no live readings, by its link to the probe.
const notices = {
  docked: { label: 'Docked', title: 'Probe is in its case', text: 'Readings and alerts resume when you take the probe out.' },
  // The case reports the probe as lost for the first few seconds of every connection.
  searching: { label: 'Looking for probe…', title: 'The case is looking for the probe', text: 'Keep them close together. This usually takes a few seconds.' },
  lost: { label: 'Probe out of reach', title: 'The case can’t hear the probe', text: 'Move the case closer to the probe. Readings and alerts resume when it reconnects.' },
  flat: { label: 'Probe battery empty', title: 'The probe’s battery is empty', text: 'Put the probe in its case to charge. Readings and alerts are paused.' },
}
const available = Boolean(navigator.bluetooth)
const clock = time => new Date(time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const duration = ms => {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(n => String(n).padStart(2, '0')).join(':')
}

function Charge({ label, level }) {
  if (level == null) return null
  return <span className="flex items-center gap-1 text-sm text-muted-foreground">
    <Battery aria-hidden="true">
      <rect x="4" y="8" width={12 * level / 100} height="8" rx="0.75"
        stroke="none" fill={level <= 20 ? 'var(--destructive)' : 'currentColor'}/>
    </Battery>
    <span>{label}<span className="sr-only"> battery</span> {level}%</span>
  </span>
}

function RestCountdown({ until }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return <>Resting · {duration(until - now + 999)} remaining</>
}

function CookStage({ monitor, stale }) {
  const { session, mode, reached, rested, startRest, setTarget, unit } = monitor
  const { plan, target, peak, restUntil } = session
  if (!plan) return null
  const label = plan.cut ? `${plan.cut} · ${plan.choice}` : 'Custom target'
  const paused = stale || mode === 'ended'
  if (mode === 'saved') return <p>{label}{restUntil && ` · Rest started ${clock(restUntil - plan.minutes * 60000)}`}</p>
  if (!restUntil && (!reached || paused)) return <p className="text-sm text-muted-foreground">{label} · {plan.minutes} min rest</p>
  const belowMinimum = target < cuts[plan.cut]?.minimum
  const targetMet = rested && !paused && peak >= target
  function finish() {
    monitor.stop()
    monitor.reset()
  }
  return <Alert>
    <BellRing/>
    <AlertTitle>{!restUntil ? (belowMinimum ? 'Temperature alert' : 'Pull alert') : !rested ? <RestCountdown until={restUntil}/> :
      targetMet && !belowMinimum ? 'Rest complete · Check before serving' : 'Rest complete · Check temperature'}</AlertTitle>
    <AlertDescription className="flex flex-col items-start gap-3">
      {!restUntil ? <>
        {session.points.at(-1).internal < target ? 'Carryover may finish the cook during rest. ' : 'Target reached. '}
        {belowMinimum ? 'The USDA recommends 145°F (63°C) before resting for at least 3 minutes.' :
          cuts[plan.cut]?.exact ? 'Check tenderness. If the probe slides in easily, take the meat off the heat.' : 'Verify the internal temperature, then take the food off the heat.'}
        <Button onClick={startRest}>Start {plan.minutes} min rest</Button>
      </> : <>
        {label} · Peak since pull {convert(peak, unit).toFixed(1)}°{unit}
        {rested && <p>{paused ? 'No fresh reading. Verify with a thermometer before serving.' :
          belowMinimum ? 'Your target was below the USDA minimum. Resting alone does not make it safe.' :
          !targetMet ? 'The probe didn’t reach your target. Return to heat and resume cooking.' :
          'Target reached. Verify the thickest part is safe before serving.'}</p>}
        {!paused && <div className="flex flex-wrap gap-2">
          {targetMet && <Button onClick={finish}>Finish cook</Button>}
          <Button variant="outline" onClick={() => setTarget(target, plan)}>Resume cooking</Button>
        </div>}
      </>}
    </AlertDescription>
  </Alert>
}

function Readings({ point, target, unit }) {
  const progress = target == null ? 0 : Math.max(0, Math.min(1, point.internal / target))
  const arc = 'M4 70 A76 66 0 0 1 156 70'
  const temperature = value => <>{convert(value, unit).toFixed(1)}<span>°{unit}</span></>
  return <dl className="grid grid-cols-2 gap-4 text-center">
    <div className="reading">
      {target != null && <svg viewBox="0 0 160 74" aria-hidden="true" fill="none" strokeWidth="5" strokeLinecap="round">
        <path d={arc} stroke="var(--border)"/>
        {progress > 0 && <path d={arc} stroke="var(--chart-1)" pathLength="100" strokeDasharray={`${progress * 100} 100`}/>}
      </svg>}
      <dt>Probe</dt>
      <dd className="temperature text-chart-1">{temperature(point.internal)}</dd>
      {target != null && <dd className="mt-1 text-sm text-muted-foreground">Target {convert(target, unit).toFixed(1)}°{unit}</dd>}
    </div>
    <div className="reading">
      <dt>Ambient</dt>
      <dd className="temperature text-chart-2">{temperature(point.ambient)}</dd>
    </div>
  </dl>
}

function Timing({ session, live, stale }) {
  const time = session.points.at(-1).time
  const finished = !live && stale
  const { points, target, plan } = session
  const stats = [['Elapsed', duration(time - session.start)]]
  if (finished) {
    stats.push(['Started', clock(session.start)], ['Last reading', clock(time)])
  } else {
    const remaining = stale || plan ? null : estimate(points, target)
    const wait = stale ? null : plan ? pullWait(points, target, plan) : pullEstimate(points, target)
    const countdown = plan ? wait : remaining
    stats.push([plan ? 'Until pull' : 'Remaining', countdown != null ? duration(countdown) : stale ? '—' : 'Calculating'])
    if (plan || points.at(-1).sensors) {
      stats.push(['Take out to rest', wait == null ? '—' : wait === 0 ? 'Now' : clock(time + wait)])
    }
    if (plan) stats.push(['Est. serve', wait == null ? '—' : clock(time + wait + plan.minutes * 60000)])
    else stats.push(['Estimated finish', remaining == null ? '—' : clock(time + remaining)])
  }
  return <dl className={`grid gap-x-2 gap-y-4 border-t pt-4 ${stats.length === 4 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'}`}>
      {stats.map(([key, value]) => <div key={key}>
        <dt className="text-xs text-muted-foreground sm:text-sm">{key}</dt>
        <dd className="mt-1 font-medium sm:text-2xl">{value}</dd>
      </div>)}
    </dl>
}

function ProbePanel({ slot, dashboard, multiple }) {
  const monitor = useMonitor(slot, dashboard)
  const { session, mode, pending, waiting, caseStatus, device, error, storageError, unit } = monitor
  const [expired, setExpired] = useState(null)
  const reconnecting = mode === 'reconnecting'
  const live = mode === 'live' || reconnecting
  const point = session?.points.at(-1)
  const notice = notices[pending && caseStatus?.probe === 'lost' ? 'searching' : caseStatus?.probe]
  const stale = Boolean(notice) || reconnecting || pending || (live && expired === point.time)
  useEffect(() => {
    if (!live) return
    const timer = setTimeout(() => setExpired(point.time), 60000)
    return () => clearTimeout(timer)
  }, [live, point?.time])
  const name = session?.name || slot.name
  return <section aria-label={name} className="flex min-w-0 flex-col gap-5" data-multiple={multiple}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex min-w-0 items-center gap-1">
          <h1 className="text-xl font-medium tracking-tight">{name}</h1>
          {session && device && <ProbeName name={name} onSave={monitor.rename} slots={dashboard.slots} id={slot.id}/>}
        </div>
        <span className="flex items-center gap-2 text-sm text-muted-foreground">
          {(pending || reconnecting) && !notice && <Spinner/>}
          {notice?.label ?? (pending ? 'Connecting…' : stale && !reconnecting ? 'Stale reading' : labels[mode])}
        </span>
        <div className="flex flex-wrap items-center gap-3 empty:hidden">
          <Charge label="Probe" level={point?.battery}/>
          <Charge label="Case" level={caseStatus?.battery}/>
          {!stale && caseStatus?.bars > 0 && <svg width="22" height="16" viewBox="0 0 22 16" fill="currentColor" role="img"
            aria-label={`Probe to case signal: ${caseStatus.bars} of 4 bars`}>
            <title>{`Probe to case: ${caseStatus.signal} dBm`}</title>
            {[4, 8, 12, 16].map((height, i) =>
              <rect key={height} x={i * 6} y={16 - height} width="4" height={height} rx="1" opacity={i < caseStatus.bars ? 1 : 0.22}/>
            )}
          </svg>}
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          {((live && !stale) || mode === 'demo') && !session.restUntil && <TargetDialog session={session} unit={unit} onSave={monitor.setTarget}/>}
          {live ? <Button variant="outline" onClick={monitor.stop}><Smartphone data-icon="inline-start"/>Release to phone</Button> :
            pending ? <Button variant="outline" onClick={session ? monitor.stop : monitor.reset}>Cancel</Button> :
            <>
              <Button variant="ghost" onClick={monitor.reset}>{device && session ? 'End cook' : 'Close'}</Button>
              {device && <Button variant="outline" onClick={monitor.connect}>Reconnect</Button>}
            </>}
        </div>
      </div>
      {notice && <Alert><Bluetooth/><AlertTitle>{notice.title}</AlertTitle><AlertDescription>{notice.text}</AlertDescription></Alert>}
      {caseStatus?.bars === 1 && !notice && !reconnecting && <Alert><Bluetooth/><AlertTitle>Weak probe signal</AlertTitle>
        <AlertDescription>Move the case closer to the probe, or you may lose readings and alerts.</AlertDescription>
      </Alert>}
      {waiting && !notice && <Alert><Bluetooth/><AlertTitle>Waiting for probe</AlertTitle>
        <AlertDescription>Close the MEATER app on your phone and keep the probe nearby. Ember will retry automatically.</AlertDescription>
      </Alert>}
      {mode === 'ended' && session && !pending && !error && <Alert><Smartphone/><AlertTitle>Probe released</AlertTitle>
        <AlertDescription>Open MEATER on your phone. Ember won’t reconnect until you ask. Reconnect here to resume this cook.</AlertDescription>
      </Alert>}
      {error && <Alert variant="destructive"><CircleAlert/><AlertTitle>Connection or storage problem</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
      {storageError && <Alert><CircleAlert/><AlertTitle>History unavailable</AlertTitle><AlertDescription>Allow browser storage to save new readings. Live readings still work.</AlertDescription></Alert>}
      {!notice && !pending && (reconnecting ? <Alert><Bluetooth/><AlertTitle>Connection lost. Showing the last reading.</AlertTitle>
        <AlertDescription>Ember will keep trying this probe. Keep it nearby and this tab open. Alerts resume when readings return.</AlertDescription>
      </Alert> : stale && <Alert><CircleAlert/><AlertTitle>No new reading for over a minute. Check the probe and reconnect.</AlertTitle></Alert>)}
      {session && <>
        <CookStage monitor={monitor} stale={stale}/>
        <Readings point={point} target={session.target} unit={unit}/>
        {!multiple && <>
          <Separator/>
          <HistoryChart points={session.points} target={session.target} unit={unit}/>
        </>}
        {session.target != null && !session.restUntil && <Timing session={session} live={live} stale={stale || mode === 'ended' || mode === 'saved'}/>}
        {(!live || stale) && <p className="text-sm text-muted-foreground">
          {mode === 'demo' ? 'Simulated temperatures' : `Last reading ${new Date(point.time).toLocaleString()}`}
        </p>}
      </>}
  </section>
}

function App() {
  const dashboard = useDashboard()
  const { slots, pending, device, error, unit, connect, view, remove } = dashboard
  const multiple = slots.length > 1
  const hasProbes = slots.some(slot => slot.device)
  const sessions = slots.filter(slot => slot.session)
  const connectControls = available && <>
    <Button disabled={pending} onClick={() => connect(hasProbes)} size="lg">
      {pending ? <Spinner data-icon="inline-start"/> : <Bluetooth data-icon="inline-start"/>}
      {hasProbes ? 'Add probe' : device ? `Reconnect ${device.name || 'probe'}` : 'Connect probe'}
    </Button>
    {!hasProbes && device && <Button variant="outline" disabled={pending} onClick={() => connect(true)}>Choose another probe</Button>}
  </>
  return <>
    <header className="shell">
      <nav className="flex h-16 items-center border-b" aria-label="Ember">
        <img src={logo} alt="MEATER" width="120" height="24" className="mr-auto h-auto min-w-0 max-w-[32vw]"/>
        <CookHistory disabled={hasProbes || pending} onView={view} onRemove={id => {
          if (slots[0]?.session?.id === id) remove(slots[0].id)
        }}/>
        <Settings unit={unit} changeUnit={dashboard.changeUnit} autoReconnect={dashboard.autoReconnect} changeAutoReconnect={dashboard.changeAutoReconnect}/>
      </nav>
    </header>
    <main className="shell flex flex-col gap-5 py-6 sm:py-8">
      {error && <Alert variant="destructive"><CircleAlert/><AlertTitle>Could not open probe or cook</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
      {slots.length > 0 ? <>
        {available && <div className="flex flex-wrap items-center justify-between gap-3">
          {hasProbes && <span className="text-sm text-muted-foreground">{slots.length} {multiple ? 'probes' : 'probe'}</span>}
          {connectControls}
        </div>}
        <div className={multiple ? 'grid gap-6 md:grid-cols-2' : 'min-w-0'}>
          {slots.map(slot => <ProbePanel key={slot.id} slot={slot} dashboard={dashboard} multiple={multiple}/>)}
        </div>
        {multiple && sessions.length > 0 && <CombinedHistory slots={sessions} unit={unit}/>}
      </> : <Empty className="mx-auto w-full max-w-2xl gap-8 px-0 py-12 md:px-0 md:py-20">
        <EmptyHeader>
          <h1 className="text-3xl font-medium tracking-tight">{available ? 'Connect your MEATER' : 'Web Bluetooth unavailable'}</h1>
          <EmptyDescription>{available ? 'Take the probe out of its charger and close the MEATER app on your phone.' : 'Open this page in Chrome or Edge on a Mac or Windows PC, or Chrome on Android. Safari and iOS don’t support Web Bluetooth.'}</EmptyDescription>
        </EmptyHeader>
        {available && <dl className="grid w-full max-w-sm gap-4 text-left text-sm">
          <div>
            <dt className="font-medium">MEATER or MEATER+</dt>
            <dd className="text-muted-foreground">Choose MEATER or MEATER+ in the Bluetooth list.</dd>
          </div>
          <div>
            <dt className="font-medium">MEATER Pro</dt>
            <dd className="text-muted-foreground">Keep the case near the probe. Choose MEATER+ or lowercase meater2 (the case), not uppercase MEATER2 (the probe).</dd>
          </div>
        </dl>}
        <EmptyContent className="gap-3">{connectControls}<Button variant="ghost" disabled={pending} onClick={() => view()}>View sample cook</Button></EmptyContent>
        <p className="text-sm text-muted-foreground">Readings stay in this browser. No account needed.</p>
      </Empty>}
    </main>
    <footer className="shell mt-auto py-6 text-center text-sm text-muted-foreground">
      <a href="https://github.com/energee/meater" target="_blank" rel="noopener noreferrer" className="underline underline-offset-4 hover:text-foreground">
        the official unofficial meater dashboard
      </a>
    </footer>
  </>
}

createRoot(document.getElementById('root')).render(<App/>)
