import { useState } from 'react'
import { Bell, Trash2 } from 'lucide-react'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Switch } from '@/components/ui/switch'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { convert } from './HistoryChart'
import { savedCooks, removeCook } from './cooks'

export function Settings({ unit, changeUnit, autoReconnect, changeAutoReconnect }) {
  return <Dialog>
    <DialogTrigger render={<Button variant="ghost"/>}>Settings</DialogTrigger>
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
      </FieldGroup>
    </DialogContent>
  </Dialog>
}

export function TargetDialog({ target, unit, onSave }) {
  const [open, setOpen] = useState(false)
  function save(value) {
    onSave(value)
    setOpen(false)
  }
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger render={<Button variant="outline"/>}><Bell data-icon="inline-start"/>{target == null ? 'Set target' : 'Edit target'}</DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Temperature alert</DialogTitle>
        <DialogDescription>Ember will sound once when the probe reaches your target. Keep this tab open and the device awake.</DialogDescription>
      </DialogHeader>
      <form className="flex flex-col gap-6" onSubmit={event => {
        event.preventDefault()
        const value = event.currentTarget.elements.target.valueAsNumber
        save(unit === 'F' ? (value - 32) / 1.8 : value)
      }}>
        <FieldGroup><Field>
          <FieldLabel htmlFor="target">Probe target (°{unit})</FieldLabel>
          <Input id="target" name="target" type="number" min={convert(1, unit)} max={convert(100, unit)} step="0.1" required defaultValue={target == null ? '' : convert(target, unit).toFixed(1)}/>
          <FieldDescription>Finish and take-out times are estimates based on recent heating, not food safety checks.</FieldDescription>
        </Field></FieldGroup>
        <DialogFooter>
          {target != null && <Button variant="ghost" type="button" onClick={() => save(null)}>Clear target</Button>}
          <Button type="submit">Set alert</Button>
        </DialogFooter>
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
              {cook.name}<span>{new Date(cook.start).toLocaleString()}</span>
            </Button>
            <Button variant="outline" size="icon" aria-label={`Delete ${cook.name} cook`} onClick={() => remove(cook)}><Trash2/></Button>
          </li>)}
        </ul>}
    </DialogContent>
  </Dialog>
}
