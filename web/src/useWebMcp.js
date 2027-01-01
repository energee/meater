import { useLayoutEffect, useState } from 'react'
import { probeReadings, temperatureHistory } from './cookStatus.js'
import { waitForTemperature } from './temperatures.js'
import { activeFeed } from './useSharing.js'

const unit = { type: 'string', enum: ['F', 'C'], description: 'Defaults to the dashboard unit.' }
const probeId = { type: 'string', description: 'Tab-local ID returned by get_temperatures.' }
const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false })

export function browserTools(feed, lifetime) {
  function snapshot(unit, details = false) {
    const data = probeReadings(feed, unit, details)
    if (!data.probes.length) data.message = 'No active probe. Use the connected dashboard tab or ask the user to connect a probe.'
    return data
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
      execute: args => temperatureHistory(feed, args),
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
    if (context?.registerTool) return { context, events: new EventTarget() }
  })
  useLayoutEffect(() => {
    if (!feed) return
    Object.assign(feed, activeFeed(slots), { unit })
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
