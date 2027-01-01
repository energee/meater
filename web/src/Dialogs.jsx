import { useState } from 'react'
import { Bell, ChevronDown, Pencil, Trash2 } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { lastPreset } from './useMonitor'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Switch } from '@/components/ui/switch'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { convert } from './history'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cuts, restSizes, savedCooks, removeCook } from './cooks'

const cutGroups = Object.groupBy(Object.keys(cuts), name => cuts[name].group)

export function Settings({ unit, changeUnit, autoReconnect, changeAutoReconnect, sharing }) {
  let message = 'Share probe names, temperatures, targets, estimates and history for active cooks in this tab with your local MCP server.'
  if (sharing.failed) message = 'Couldn’t connect. Start the local MEATER MCP server, allow local network access and try again.'
  else if (sharing.connected) message = 'Sharing active cooks, including their history and estimates, until you switch this off or leave the page.'
  else if (sharing.enabled) message = 'Connecting to the local MCP server…'
  return <Dialog>
    <DialogTrigger render={<Button variant="ghost"/>}>Settings{sharing.connected && ' · MCP on'}</DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Settings</DialogTitle>
        <DialogDescription>Preferences apply to this browser.</DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <Field>
          <FieldLabel id="unit-label">Temperature unit</FieldLabel>
          <ToggleGroup aria-labelledby="unit-label" value={[unit]} onValueChange={([v]) => v && changeUnit(v)} variant="outline" spacing={0}>
            <ToggleGroupItem value="F">Fahrenheit (°F)</ToggleGroupItem>
            <ToggleGroupItem value="C">Celsius (°C)</ToggleGroupItem>
          </ToggleGroup>
        </Field>
        <Field orientation="horizontal">
          <Switch id="auto-reconnect" checked={autoReconnect} onCheckedChange={changeAutoReconnect}/>
          <FieldLabel htmlFor="auto-reconnect">Auto-reconnect</FieldLabel>
        </Field>
        <Field orientation="horizontal">
          <Switch id="share-mcp" checked={sharing.enabled} onCheckedChange={sharing.toggle} aria-describedby="share-status"/>
          <FieldContent>
            <FieldLabel htmlFor="share-mcp">Share with AI (MCP)</FieldLabel>
            <FieldDescription id="share-status" role="status">{message}</FieldDescription>
          </FieldContent>
        </Field>
      </FieldGroup>
    </DialogContent>
  </Dialog>
}

function CookForm({ session, unit, save }) {
  const [initial] = useState(() => session.plan ?? (session.target == null ? lastPreset() : null))
  const [cut, setCut] = useState(initial?.cut ?? 'Custom target')
  const [choice, setChoice] = useState(initial?.choice)
  const [size, setSize] = useState(session.plan?.size ?? 1)
  const [manual, setManual] = useState(() => Boolean(session.plan && session.plan.size == null))
  const [minutes, setMinutes] = useState(() => manual ? session.plan.minutes : null)
  const [adjustRest, setAdjustRest] = useState(manual)
  const preset = cuts[cut]
  const target = preset?.choices[choice]
  const suggested = preset && !manual
  const sizes = restSizes(preset, unit)
  const rest = suggested ? preset.rest[size] : minutes ?? preset?.rest[size] ?? 5
  const format = c => `${convert(c, unit).toFixed(1)}°${unit}`
  return <form className="flex flex-col gap-5" onSubmit={event => {
    event.preventDefault()
    const fields = event.currentTarget.elements
    const custom = fields.target?.valueAsNumber
    save(target ?? (unit === 'F' ? (custom - 32) / 1.8 : custom), {
      cut: preset ? cut : null, choice: preset ? choice : null,
      size: suggested ? size : null,
      minutes: Number(rest),
    })
  }}>
    <FieldGroup className="gap-4">
      <Field>
        <FieldLabel htmlFor="cut">Cut</FieldLabel>
        <Select value={cut} onValueChange={next => {
          setCut(next)
          const choices = cuts[next]?.choices
          if (choices) setChoice('Medium' in choices ? 'Medium' : Object.keys(choices)[0])
          if (restSizes(cuts[next], unit) !== sizes) setSize(1)
        }}>
          <SelectTrigger id="cut" className="w-full"><SelectValue/></SelectTrigger>
          <SelectContent>
            <SelectGroup><SelectItem value="Custom target">Custom target</SelectItem></SelectGroup>
            {Object.entries(cutGroups).map(([group, names]) => <SelectGroup key={group}>
              <SelectLabel>{group}</SelectLabel>
              {names.map(name => <SelectItem key={name} value={name}>{name}</SelectItem>)}
            </SelectGroup>)}
          </SelectContent>
        </Select>
      </Field>
      {preset ? <Field>
        <FieldLabel id="doneness-label">Doneness · {format(target)}</FieldLabel>
        {Object.keys(preset.choices).length > 1 ?
          <ToggleGroup aria-labelledby="doneness-label" className="flex-wrap" variant="outline" value={[choice]} onValueChange={([v]) => v && setChoice(v)}>
            {Object.keys(preset.choices).map(name => <ToggleGroupItem key={name} value={name}>{name}</ToggleGroupItem>)}
          </ToggleGroup> : <span>{choice}</span>}
        {target < preset.minimum ?
          <FieldDescription>Exact alert at {format(target)}. Below the USDA minimum of 145°F (63°C) followed by a 3-minute rest.</FieldDescription> :
          <FieldDescription>{!preset.exact && target > preset.minimum && session.points.at(-1).sensors
          ? `Allowing for carryover, the pull alert may sound from ${format(preset.minimum)}.`
          : `Alert at ${format(target)}.`} {preset.exact ? 'Check for tenderness before pulling.' : 'Verify the thickest part before removing from heat.'}</FieldDescription>}
      </Field> : <Field>
        <FieldLabel htmlFor="target">Probe target (°{unit})</FieldLabel>
        <Input id="target" name="target" type="number" min={convert(1, unit)} max={convert(100, unit)} step="0.1" required defaultValue={session.target == null ? '' : convert(session.target, unit).toFixed(1)}/>
        <FieldDescription>Exact alert only. Check the safe minimum for your food.</FieldDescription>
      </Field>}
      <Collapsible open={adjustRest || !preset} onOpenChange={setAdjustRest}>
        {preset && <CollapsibleTrigger render={<Button variant="outline" className="w-full justify-between" type="button"/>}>
          Rest · {rest} min · {suggested ? sizes[size] : 'Custom'}
          <ChevronDown data-icon="inline-end"/>
        </CollapsibleTrigger>}
        <CollapsibleContent keepMounted>
        <FieldGroup className="gap-4 pt-3">
      {preset && <Field>
        <FieldLabel id="rest-label">Rest time</FieldLabel>
        <ToggleGroup aria-labelledby="rest-label" variant="outline" value={[manual ? 'manual' : 'suggested']} onValueChange={([v]) => v && setManual(v === 'manual')}>
          <ToggleGroupItem value="suggested">Suggested · {preset.rest[size]} min</ToggleGroupItem>
          <ToggleGroupItem value="manual">Custom time</ToggleGroupItem>
        </ToggleGroup>
      </Field>}
      <Field>
        {suggested ? <>
          <FieldLabel id="size-label">{preset.byWeight ? 'Weight' : 'Cut thickness'}</FieldLabel>
          <ToggleGroup aria-labelledby="size-label" className="flex-wrap" variant="outline" value={[String(size)]} onValueChange={([v]) => v && setSize(Number(v))}>
            {sizes.map((label, index) => <ToggleGroupItem key={label} value={String(index)}>{label}</ToggleGroupItem>)}
          </ToggleGroup>
        </> : <>
          <FieldLabel htmlFor="minutes">Rest (minutes)</FieldLabel>
          <Input id="minutes" name="minutes" type="number" min={preset ? 3 : 1} max={120} required value={rest} onInvalid={() => setAdjustRest(true)} onChange={event => {
            setManual(true)
            setMinutes(event.target.value)
          }}/>
        </>}
        <FieldDescription>Start the timer when you take the food off the heat. <a href="https://www.foodsafety.gov/food-safety-charts/safe-minimum-internal-temperatures" target="_blank" rel="noreferrer" className="underline">Safe temperatures and rest times</a></FieldDescription>
      </Field>
        </FieldGroup>
        </CollapsibleContent>
      </Collapsible>
    </FieldGroup>
    <DialogFooter>
      {session.target != null && <Button variant="ghost" type="button" onClick={() => save(null, null)}>Clear target</Button>}
      <Button type="submit">Set alert</Button>
    </DialogFooter>
  </form>
}

export function TargetDialog({ session, unit, onSave }) {
  const [open, setOpen] = useState(false)
  return <Dialog open={open} onOpenChange={setOpen}>
    {session.target == null
      ? <DialogTrigger render={<Button variant="outline"/>}><Bell data-icon="inline-start"/>Plan cook</DialogTrigger>
      : <DialogTrigger render={<Button variant="link" size="sm"/>} title="Edit cook">Target {convert(session.target, unit).toFixed(1)}°{unit}</DialogTrigger>}
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>Plan cook</DialogTitle>
        <DialogDescription>Keep this tab visible for pull and rest alerts.</DialogDescription>
      </DialogHeader>
      <CookForm session={session} unit={unit} save={(target, plan) => {
        onSave(target, plan)
        setOpen(false)
      }}/>
    </DialogContent>
  </Dialog>
}

export function ProbeName({ name, onSave, slots, id }) {
  const [open, setOpen] = useState(false)
  const [problem, setProblem] = useState('')
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger render={<Button variant="ghost" size="icon" aria-label={`Rename ${name}`}/>}><Pencil/></DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Name this probe</DialogTitle>
        <DialogDescription>This name appears on the chart and in cook history.</DialogDescription>
      </DialogHeader>
      <form className="flex flex-col gap-4" onSubmit={event => {
        event.preventDefault()
        const value = event.currentTarget.elements.probeName.value.trim()
        if (slots.some(slot => slot.id !== id && (slot.session?.name || slot.name) === value)) {
          setProblem('Another probe already has this name.')
          return
        }
        onSave(value)
        setOpen(false)
      }}>
        <FieldGroup><Field>
          <FieldLabel htmlFor="probeName">Probe name</FieldLabel>
          <Input id="probeName" name="probeName" defaultValue={name} required maxLength={40} pattern=".*\S.*" aria-invalid={Boolean(problem)} onChange={() => setProblem('')}/>
          {problem && <p role="alert">{problem}</p>}
        </Field></FieldGroup>
        <DialogFooter><Button type="submit">Save name</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}

export function CookHistory({ disabled, onView, onRemove }) {
  const [open, setOpen] = useState(false)
  const [cooks, setCooks] = useState(null)
  const [problem, setProblem] = useState('')
  async function show(next) {
    setOpen(next)
    if (!next) return
    setCooks(null)
    setProblem('')
    try { setCooks(await savedCooks()) }
    catch { setProblem('Allow site storage to view saved cooks.') }
  }
  async function remove(cook) {
    if (!window.confirm(`Delete the cook from ${new Date(cook.start).toLocaleString()}?`)) return
    try {
      await removeCook(cook.id)
      setCooks(items => items.filter(item => item.id !== cook.id))
      onRemove(cook.id)
    } catch { setProblem('Could not delete this cook. Check site storage permissions.') }
  }
  return <Dialog open={open} onOpenChange={show}>
    <DialogTrigger disabled={disabled} render={<Button variant="ghost" aria-label="Cook history"/>}>
      Cook history
    </DialogTrigger>
    <DialogContent>
      <DialogHeader><DialogTitle>Cook history</DialogTitle><DialogDescription>Saved in this browser only. Automatic reconnects continue the same cook.</DialogDescription></DialogHeader>
      {problem ? <p role="alert">{problem}</p> : !cooks ? <Spinner/> : !cooks.length ? <p>No saved cooks yet. Connect a probe to start recording.</p> :
        <ul className="max-h-[60vh] divide-y overflow-y-auto">
          {cooks.map(cook => <li className="flex items-center gap-2 py-2" key={cook.id}>
            <Button className="h-auto flex-1 flex-col items-start" variant="ghost" onClick={() => { setOpen(false); onView(cook) }}>
              {cook.name}{cook.plan?.cut && ` · ${cook.plan.cut}`}<span>{new Date(cook.start).toLocaleString()}</span>
            </Button>
            <Button variant="outline" size="icon" aria-label={`Delete ${cook.name} cook`} onClick={() => remove(cook)}><Trash2/></Button>
          </li>)}
        </ul>}
    </DialogContent>
  </Dialog>
}
