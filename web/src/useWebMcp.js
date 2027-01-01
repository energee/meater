import { useLayoutEffect, useState } from 'react'
import { cookStatus } from './cookStatus.js'
import { convert } from './history.js'
import { reading, waitForTemperature } from './temperatures.js'
import { currentProbes } from './useSharing.js'

const unit = { type: 'string', enum: ['F', 'C'], description: 'Defaults to the dashboard unit.' }
const probeId = { type: 'string', description: 'Tab-local ID returned by get_temperatures.' }
const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false })

function history(feed, { probeId, unit, limit = 60, before }) {
  const probe = feed.probes.find(p => p.id === probeId)
  if (!probe) return { status: 'probe_unavailable', samples: [] }
  const points = feed.sessions.get(probeId)?.points ?? []
  let end = points.length
  if (before != null) {
    while (end && points[end - 1].time >= before) end--
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 300) throw new RangeError('Limit must be 1–300 samples.')
  const start = Math.max(0, end - limit)
  const samples = []
  for (let i = start; i < end; i++) {
    const { time, internal, ambient } = points[i]
    samples.push({ time, internal: convert(internal, unit), ambient: convert(ambient, unit) })
  }
  return { probeId, status: reading(probe, unit).status, unit, samples, nextBefore: start ? points[start].time : null }
}

export function browserTools(feed, lifetime) {
  function snapshot(unit, details = false) {
    const probes = feed.probes.map(probe => {
      const point = reading(probe, unit)
      if (!details || point.status !== 'live') return point
      return { ...point, ...cookStatus(feed.sessions.get(probe.id), unit) }
    })
    if (!probes.length) return { unit, probes, message: 'No active probe. Use the connected dashboard tab or ask the user to connect a probe.' }
    return { unit, probes }
  }
  const tools = [
    {
      name: 'get_temperatures',
      description: 'Read active MEATER probe IDs, connection status, live internal and ambient temperatures, targets and timestamps in this tab.',
      inputSchema: schema({ unit }),
      execute: ({ unit }) => snapshot(unit),
    },
    {
      name: 'get_cook_status',
      description: 'Read temperatures, cook stages, rates per minute and estimated finish times. Estimates are not food safety checks.',
      inputSchema: schema({ unit }),
      execute: ({ unit }) => snapshot(unit, true),
    },
    {
      name: 'wait_for_temperature',
      description: 'Wait for a newer live sample, or for a threshold including the current sample. Stops on disconnect or timeout.',
      inputSchema: schema({ probeId, unit, threshold: { type: 'number' },
        field: { type: 'string', enum: ['internal', 'ambient'], default: 'internal' },
        direction: { type: 'string', enum: ['at_least', 'at_most'], default: 'at_least' },
        timeoutSeconds: { type: 'integer', minimum: 1, maximum: 45, default: 30 },
      }, ['probeId']),
      async execute(args, { signal } = {}) {
        const { timeoutSeconds = 30 } = args
        if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > 45) throw new RangeError('Wait must be 1–45 seconds.')
        const reason = await waitForTemperature(feed, args, signal ? AbortSignal.any([signal, lifetime]) : lifetime)
        return { reason, ...snapshot(args.unit) }
      },
    },
    {
      name: 'get_temperature_history',
      description: 'Read recent samples for one active cook, oldest first. Times are Unix milliseconds. Pass nextBefore as before for older samples.',
      inputSchema: schema({ probeId, unit, limit: { type: 'integer', minimum: 1, maximum: 300, default: 60 },
        before: { type: 'integer', description: 'Exclusive timestamp in Unix milliseconds.' },
      }, ['probeId']),
      execute: args => history(feed, args),
    },
  ]
  return tools.map(({ execute, ...tool }) => ({
    ...tool,
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    execute: async (input, context) => execute({ unit: feed.unit, ...input }, context),
  }))
}

export function useWebMcp(slots, unit) {
  const [feed] = useState(() => {
    const context = document.modelContext ?? navigator.modelContext
    if (context?.registerTool) return { context, events: new EventTarget(), sessions: new Map() }
  })
  useLayoutEffect(() => {
    if (!feed) return
    feed.unit = unit
    feed.probes = currentProbes(slots)
    feed.sessions.clear()
    for (const slot of slots) {
      if (slot.device && slot.mode !== 'ended') feed.sessions.set(slot.id, slot.session)
    }
    feed.events.dispatchEvent(new Event('update'))
  }, [feed, slots, unit])

  useLayoutEffect(() => {
    if (!feed) return
    const controller = new AbortController()
    const { context } = feed
    const registrations = browserTools(feed, controller.signal).map(async tool => {
      try {
        await context.registerTool(tool, { signal: controller.signal })
      } catch (error) {
        if (!controller.signal.aborted) console.warn(`WebMCP could not register ${tool.name}`, error)
      }
    })
    context.waitForToolsUntil?.(Promise.all(registrations))
    return () => controller.abort()
  }, [feed])
}
