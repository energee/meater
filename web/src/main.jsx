import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Bluetooth, Battery, BellRing, ChevronDown, CircleAlert, Ellipsis, Maximize, Minimize, Plus, Smartphone } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useDisplay } from './useDisplay'
import { useSharing } from './useSharing'
import { useWebMcp } from './useWebMcp'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader } from '@/components/ui/empty'
import { Separator } from '@/components/ui/separator'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Spinner } from '@/components/ui/spinner'
import { useDashboard, useMonitor } from './useMonitor'
import { cuts } from './cooks'
import { cookStatus, cookTiming } from './cookStatus'
import { HistoryChart, CombinedHistory } from './HistoryChart'
import { convert } from './history'
import { TargetDialog, CookHistory, Settings, ProbeName } from './Dialogs'
import logo from './meater.svg'
import './index.css'

const labels = { connecting: 'Connecting…', live: 'Connected', reconnecting: 'Reconnecting…', demo: 'Sample cook', saved: 'Saved cook', ended: 'Disconnected' }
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
  return <span className="flex items-center gap-1 text-xs text-muted-foreground" title={`${label} battery: ${level}%`}>
    <Battery aria-hidden="true">
      <rect x="4" y="8" width={12 * level / 100} height="8" rx="0.75"
        stroke="none" fill={level <= 20 ? 'var(--destructive)' : 'currentColor'}/>
    </Battery>
    <span className="sr-only">{label} battery {level}%</span>
    {level <= 20 && <span aria-hidden="true">{level}%</span>}
  </span>
}

function RestCountdown({ until, children }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (now >= until) return
    const timer = setTimeout(() => setNow(Date.now()), Math.min(1000, until - now))
    return () => clearTimeout(timer)
  }, [now, until])
  const remaining = duration(until - now + 999)
  return <div className="text-center">
    <p className="text-muted-foreground">{until > now ? 'Resting' : 'Rest complete'}</p>
    <p role="timer" className="rest-clock font-medium tracking-tight tabular-nums">{remaining.replace(/^00:/, '')}</p>
    <p>Probe {children}</p>
  </div>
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
    <AlertTitle>{!restUntil ? (belowMinimum ? 'Temperature alert' : 'Pull alert') : !rested ? `Rest until ${clock(restUntil)}` :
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

function Readings({ monitor, editable }) {
  const { session, unit, mode } = monitor
  const { target, restUntil } = session
  const point = session.points.at(-1)
  const progress = target == null ? 0 : Math.max(0, Math.min(1, point.internal / target))
  const arc = 'M4 70 A76 66 0 0 1 156 70'
  const temperature = value => <>{convert(value, unit).toFixed(1)}<span>°{unit}</span></>
  if (restUntil && mode !== 'saved') return <RestCountdown until={restUntil}>
    {temperature(point.internal)} · Ambient {temperature(point.ambient)}
  </RestCountdown>
  return <dl className="grid grid-cols-2 gap-4 text-center">
    <div className="reading">
      {target != null && <svg viewBox="0 0 160 74" aria-hidden="true" fill="none" strokeWidth="5" strokeLinecap="round">
        <path d={arc} stroke="var(--border)"/>
        {progress > 0 && <path d={arc} stroke="var(--chart-1)" pathLength="100" strokeDasharray={`${progress * 100} 100`}/>}
      </svg>}
      <dt>Probe</dt>
      <dd className="temperature text-chart-1">{temperature(point.internal)}</dd>
      {editable ? <dd className="mt-1"><TargetDialog session={session} unit={unit} onSave={monitor.setTarget}/></dd>
        : target != null && <dd className="mt-1 text-sm text-muted-foreground">Target {temperature(target)}</dd>}
    </div>
    <div className="reading">
      <dt>Ambient</dt>
      <dd className="temperature text-chart-2">{temperature(point.ambient)}</dd>
    </div>
  </dl>
}

function Disclosure({ label, children }) {
  return <Collapsible className="text-center">
    <CollapsibleTrigger render={<Button variant="ghost" size="sm"/>}>
      {label}<ChevronDown data-icon="inline-end"/>
    </CollapsibleTrigger>
    <CollapsibleContent className="pt-3">{children}</CollapsibleContent>
  </Collapsible>
}

function Timing({ session, finished, timing, focus }) {
  const { points, plan, start } = session
  const { time, sensors } = points.at(-1)
  const stats = [['Elapsed', duration(time - start)]]
  let summary
  if (finished) {
    stats.push(['Started', clock(start)], ['Last reading', clock(time)])
  } else if (timing) {
    const { wait, remaining, ready } = timing
    summary = 'Estimating time…'
    if (ready != null) summary = ready === 0 ? 'Target reached' : `Ready in ${Math.ceil(ready / 60000)} min · ${clock(time + ready)}`
    stats.push([plan ? 'Until pull' : 'Remaining', remaining == null ? '—' : duration(remaining)])
    if (plan || sensors) stats.push(['Take out to rest', wait == null ? '—' : wait === 0 ? 'Now' : clock(time + wait)])
  }
  return <div className="text-center">
    {summary && <p className="ready-time text-xl font-medium tracking-tight">{summary}</p>}
    {!focus && <Disclosure label="Timing details">
      <dl className="flex flex-wrap justify-center gap-6">
        {stats.map(([key, value]) => <div key={key}>
          <dt className="text-sm text-muted-foreground">{key}</dt>
          <dd className="mt-1 font-medium">{value}</dd>
        </div>)}
      </dl>
    </Disclosure>}
  </div>
}

function ProbePanel({ slot, dashboard, multiple, focus, addProbe }) {
  const monitor = useMonitor(slot, dashboard)
  const { session, mode, pending, waiting, caseStatus, device, error, storageError, unit } = monitor
  const [expired, setExpired] = useState(null)
  const reconnecting = mode === 'reconnecting'
  const live = mode === 'live' || reconnecting
  const point = session?.points.at(-1)
  const notice = notices[pending && caseStatus?.probe === 'lost' ? 'searching' : caseStatus?.probe]
  const stale = Boolean(notice) || reconnecting || pending || (live && (expired === point.time || Date.now() - point.time >= 60000))
  let status = labels[mode]
  if (notice) status = notice.label
  else if (waiting) status = 'Retrying…'
  else if (stale && mode === 'live') status = 'Stale reading'
  useEffect(() => {
    if (!live) return
    const timer = setTimeout(() => setExpired(point.time), Math.max(0, point.time + 60000 - Date.now()))
    return () => clearTimeout(timer)
  }, [live, point?.time])
  const name = session?.name || slot.name
  const fresh = mode === 'live' && !stale
  const finished = mode === 'ended' || mode === 'saved'
  const showTiming = session?.target != null && !session.restUntil && !monitor.reached
  const timing = showTiming && !finished && !stale ? cookTiming(session) : null
  const details = fresh ? cookStatus(session, unit, timing) : null
  const state = notice ? caseStatus.probe : mode === 'live' && stale ? 'stale' : mode
  const sampledAt = fresh ? new Date(point.time) : null
  return <section aria-label={name} className="flex min-w-0 flex-col gap-5" data-multiple={multiple}
      data-probe-id={device && slot.id} data-status={state} data-unit={unit}
      data-sampled-at={sampledAt?.toISOString()}
      data-internal={fresh ? convert(point.internal, unit) : undefined}
      data-ambient={fresh ? convert(point.ambient, unit) : undefined}
      data-target={fresh && session.target != null ? convert(session.target, unit) : undefined}
      data-stage={details?.stage} data-internal-per-minute={details?.internalPerMinute}
      data-ambient-per-minute={details?.ambientPerMinute} data-estimated-finish-at={details?.estimatedFinishAt}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex min-w-0 items-center gap-1">
          <h1 className="text-xl font-medium tracking-tight">{name}</h1>
          {!focus && session && device && <ProbeName name={name} onSave={monitor.rename} slots={dashboard.slots} id={slot.id}/>}
          {addProbe}
        </div>
        <span className="flex items-center gap-2 text-sm text-muted-foreground">
          {(pending || reconnecting) && !notice && <Spinner/>}
          {status}
        </span>
        <div className="flex items-center gap-2 empty:hidden">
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
          {live ? !focus && <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label={`Options for ${name}`}/>}>
              <Ellipsis/>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto">
              {point?.battery != null && <p className="px-2 py-1 text-xs text-muted-foreground">Probe battery · {point.battery}%</p>}
              {caseStatus?.battery != null && <p className="px-2 py-1 text-xs text-muted-foreground">Case battery · {caseStatus.battery}%</p>}
              {!stale && caseStatus?.bars > 0 && <p className="px-2 py-1 text-xs text-muted-foreground">Signal · {caseStatus.signal} dBm</p>}
              <DropdownMenuItem onClick={monitor.stop}><Smartphone/>Release to phone</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu> :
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
        <AlertDescription className="flex flex-col items-start gap-3">
          <p>{waiting} Ember will retry automatically.</p>
          {!session && <Button variant="outline" disabled={dashboard.pending} onClick={() => dashboard.connect({ replaceId: slot.id })}>
            Scan for probes
          </Button>}
        </AlertDescription>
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
        <Readings monitor={monitor} editable={!focus && ((live && !stale) || mode === 'demo')}/>
        {details && <p className="sr-only">
          Sampled <time dateTime={sampledAt.toISOString()}>{sampledAt.toLocaleTimeString()}</time>.
          {session.target != null && ` Target ${convert(session.target, unit).toFixed(1)}°${unit}.`}
          {details.internalPerMinute != null && ` Probe trend ${details.internalPerMinute}°${unit} per minute. Ambient trend ${details.ambientPerMinute}°${unit} per minute.`}
          {details.estimatedFinishAt && ` Estimated finish ${clock(details.estimatedFinishAt)}.`}
        </p>}
        {showTiming && <Timing session={session} finished={finished} timing={timing} focus={focus}/>}
        {!multiple && !focus && <>
          <Separator/>
          <HistoryChart points={session.points} target={session.target} unit={unit}/>
        </>}
        {(!live || stale) && <p className="text-sm text-muted-foreground">
          {mode === 'demo' ? 'Simulated temperatures' : `Last reading ${new Date(point.time).toLocaleString()}`}
        </p>}
      </>}
  </section>
}

function App() {
  const dashboard = useDashboard()
  const { slots, pending, device, error, unit, connect, view, remove } = dashboard
  const sharing = useSharing(slots)
  useWebMcp(slots, unit)
  const multiple = slots.length > 1
  const hasProbes = slots.some(slot => slot.device)
  const sessions = slots.filter(slot => slot.session)
  const cooking = slots.some(slot => slot.mode === 'live' || slot.mode === 'reconnecting')
  const restUntil = sessions.reduce((end, slot) => slot.mode === 'saved' ? end : Math.max(end, slot.session.restUntil ?? 0), 0)
  const { focus, toggle } = useDisplay(cooking, restUntil, sessions.length > 0)
  const addProbe = available && hasProbes && !focus && <Button variant="ghost" size="sm" disabled={pending} onClick={() => connect()}>
    {pending ? <Spinner data-icon="inline-start"/> : <Plus data-icon="inline-start"/>}Add probe
  </Button>
  const connectControls = available && <>
    <Button disabled={pending} onClick={() => connect()} size="lg">
      {pending ? <Spinner data-icon="inline-start"/> : <Bluetooth data-icon="inline-start"/>}
      Connect probe
    </Button>
    {device && <Button variant="outline" disabled={pending} onClick={() => connect({ saved: device })}>
      Reconnect {device.name || 'probe'}
    </Button>}
  </>
  return <>
    <header className="shell">
      <nav className="flex h-16 items-center border-b" aria-label="Ember">
        <img src={logo} alt="MEATER" width="120" height="24" className="mr-auto h-auto min-w-0 max-w-[32vw]"/>
        {sessions.length > 0 && <Button variant="ghost" size="icon" onClick={toggle} title={focus ? 'Exit focus mode' : 'Focus mode'} aria-label={focus ? 'Exit focus mode' : 'Focus mode'}>
          {focus ? <Minimize/> : <Maximize/>}
        </Button>}
        {!focus && <>
          <CookHistory disabled={hasProbes || pending} onView={view} onRemove={id => {
            if (slots[0]?.session?.id === id) remove(slots[0].id)
          }}/>
          <Settings unit={unit} changeUnit={dashboard.changeUnit} autoReconnect={dashboard.autoReconnect} changeAutoReconnect={dashboard.changeAutoReconnect} sharing={sharing}/>
        </>}
      </nav>
    </header>
    <main className="shell flex flex-col gap-5 py-6 sm:py-8" data-focus={focus}>
      {error && <Alert variant="destructive"><CircleAlert/><AlertTitle>Could not open probe or cook</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
      {slots.length > 0 ? <>
        <div className={multiple ? 'grid gap-6 md:grid-cols-2' : 'min-w-0'}>
          {slots.map((slot, index) => <ProbePanel key={slot.id} slot={slot} dashboard={dashboard} multiple={multiple} focus={focus} addProbe={index === 0 && addProbe}/>)}
        </div>
        {multiple && !focus && sessions.length > 0 && <CombinedHistory slots={sessions} unit={unit}/>}
      </> : <Empty className="mx-auto w-full max-w-2xl gap-8 px-0 py-12 md:px-0 md:py-20">
        <EmptyHeader>
          <h1 className="text-3xl font-medium tracking-tight">{available ? 'Connect your MEATER' : 'Web Bluetooth unavailable'}</h1>
          <EmptyDescription>{available ? 'Take the probe out of its charger and close the MEATER app on your phone.' : 'Open this page in Chrome or Edge on a Mac or Windows PC, or Chrome on Android. Safari and iOS don’t support Web Bluetooth.'}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent className="gap-3">{connectControls}<Button variant="ghost" disabled={pending} onClick={() => view()}>View sample cook</Button></EmptyContent>
        {available && <Disclosure label="Having trouble connecting?">
        <dl className="grid w-full max-w-sm gap-4 text-left text-sm">
          <div>
            <dt className="font-medium">MEATER or MEATER+</dt>
            <dd className="text-muted-foreground">Choose MEATER or MEATER+ in the Bluetooth list.</dd>
          </div>
          <div>
            <dt className="font-medium">MEATER Pro</dt>
            <dd className="text-muted-foreground">Keep the case near the probe. Choose MEATER+ or lowercase meater2 (the case), not uppercase MEATER2 (the probe).</dd>
          </div>
        </dl>
        </Disclosure>}
        <p className="text-sm text-muted-foreground">No account needed. Agents with access to this tab can read live cooks.</p>
      </Empty>}
    </main>
    {!slots.length && <footer className="shell mt-auto py-6 text-center text-sm text-muted-foreground">
      <a href="./llms.txt" className="mr-4 underline underline-offset-4 hover:text-foreground">AI access</a>
      <a href="https://github.com/energee/meater" target="_blank" rel="noopener noreferrer" className="underline underline-offset-4 hover:text-foreground">
        the official unofficial meater dashboard
      </a>
    </footer>}
  </>
}

createRoot(document.getElementById('root')).render(<App/>)
