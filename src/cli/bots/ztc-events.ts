// CLI commands for `orca event` and `orca bot return` (result-driven event engine).
import { readUtf8FlagFile } from '../arguments/read-flag-file'
import type {
  ZtcEventDispatchRecord,
  ZtcEventEnvelope,
  ZtcEventRule,
  ZtcEventTrace,
  ZtcLocalWebhookStatus
} from '../../shared/ztc-events/ztc-event-types'
import { readStdin } from '../arguments/flag-or-stdin-payload'
import { getBooleanFlag, getOptionalStringFlag } from '../arguments/flags'
import { callerChat } from '../automations/automation-caller-chat'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots } from './bot'
import { pelagoCliBotCaller } from './pelago-governance'
import { buildInlineEventRuleSpec } from './pelago-inline-event-rule'
import { formatLocalTime } from '../output/local-time'

const READONLY_RULE_EXPORT_KEYS = new Set([
  'createdAt',
  'updatedAt',
  'failureCount',
  'circuitBroken'
])

async function readTextOrStdin(
  filePath: string,
  label: string,
  otherFlags = '--file <path>'
): Promise<string> {
  return filePath === '-'
    ? readStdin(label, `Pipe the JSON into this command, or use ${otherFlags}.`)
    : readUtf8FlagFile(filePath, label)
}

function parseJsonObj(raw: string, label: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Expected a JSON object.')
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: verified non-null plain object.
    return parsed as Record<string, unknown>
  } catch (error) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid ${label} JSON: ${error instanceof Error ? error.message : String(error)}`
    )
  }
}

function parseBoundedIntFlag(raw: string, label: string, min: number, max: number): number {
  if (!/^\d+$/.test(raw.trim())) {
    throw new RuntimeClientError('invalid_argument', `${label} must be an integer (${min}..${max})`)
  }
  const value = Number.parseInt(raw.trim(), 10)
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RuntimeClientError('invalid_argument', `${label} must be between ${min} and ${max}`)
  }
  return value
}

function stripReadonlyRuleFields(input: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input)) {
    if (!READONLY_RULE_EXPORT_KEYS.has(key)) {
      cleaned[key] = value
    }
  }
  return cleaned
}

function formatWebhookStatus(webhook: ZtcLocalWebhookStatus): string {
  const lines = [
    `Local webhook: ${webhook.enabled ? (webhook.listening ? 'enabled (listening)' : 'enabled (stopped)') : 'disabled'}`,
    `Port: ${webhook.port}`,
    ...(webhook.url ? [`URL: ${webhook.url}`] : []),
    ...(webhook.token ? [`Token: ${webhook.token}`] : []),
    ...(webhook.tokenPreview && !webhook.token ? [`Token: ${webhook.tokenPreview}`] : [])
  ]
  return lines.join('\n')
}

export const ZTC_EVENT_HANDLERS: Record<string, CommandHandler> = {
  'bot return': async ({ flags, client, json }) => {
    const file = getOptionalStringFlag(flags, 'file')
    const raw = file
      ? await readTextOrStdin(file, 'return JSON', '--file <path> or --data <json>')
      : (getOptionalStringFlag(flags, 'json-payload') ?? getOptionalStringFlag(flags, 'data'))
    if (!raw) {
      throw new RuntimeClientError('invalid_argument', 'Missing --data <json> or --file <path|->')
    }
    const resultObj = parseJsonObj(raw, 'return')
    const runId = getOptionalStringFlag(flags, 'run-id')?.trim()
    const res = await callBots<{ recorded: boolean; sessionId: string }>(
      client,
      'events.return.set',
      { ...callerChat(), ...pelagoCliBotCaller(), ...(runId ? { runId } : {}), result: resultObj }
    )
    printResult(
      res,
      json,
      ({ sessionId }) => `Recorded structured return for session ${sessionId}.`
    )
  },

  'event emit': async ({ flags, client, json }) => {
    const type = getOptionalStringFlag(flags, 'type')?.trim()
    if (!type) {
      throw new RuntimeClientError('invalid_argument', 'Missing <type>')
    }
    const file = getOptionalStringFlag(flags, 'file')
    const payloadRaw = file
      ? await readTextOrStdin(file, '--file', '--file <path> or --payload <json>')
      : getOptionalStringFlag(flags, 'payload')
    const resultRaw = getOptionalStringFlag(flags, 'result')
    const subject = getOptionalStringFlag(flags, 'subject')
    const correlationId = getOptionalStringFlag(flags, 'correlation-id')
    const payload = payloadRaw ? parseJsonObj(payloadRaw, '--payload') : {}
    const result = resultRaw ? parseJsonObj(resultRaw, '--result') : payload
    const res = await callBots<{ event: ZtcEventEnvelope; dispatches: ZtcEventDispatchRecord[] }>(
      client,
      'events.emit',
      {
        ...callerChat(),
        ...pelagoCliBotCaller(),
        type,
        payload,
        result,
        ...(subject ? { subject } : {}),
        ...(correlationId ? { correlationId } : {})
      }
    )
    printResult(
      res,
      json,
      ({ event, dispatches }) =>
        `Emitted ${event.type} (${event.eventId}, correlation ${event.correlationId}) -> ${dispatches.length} dispatch(es).`
    )
  },

  'event rules list': async ({ client, json }) => {
    const res = await callBots<{ rules: ZtcEventRule[] }>(client, 'events.rules.list', {})
    printResult(res, json, ({ rules }) =>
      rules.length === 0
        ? 'No event rules configured.'
        : rules
            .map(
              (r) =>
                `${r.enabled ? '[ON] ' : '[OFF]'}${r.circuitBroken ? ' [TRIPPED]' : ''} ${r.id} — ${r.name} (${r.eventTypes.join(', ')}) [${r.routes.length} routes]`
            )
            .join('\n')
    )
  },

  'event rules upsert': async ({ flags, client, json }) => {
    const file = getOptionalStringFlag(flags, 'file')
    const reason = getOptionalStringFlag(flags, 'reason')
    const spec = file
      ? stripReadonlyRuleFields(parseJsonObj(await readTextOrStdin(file, '--file'), '--file'))
      : buildInlineEventRuleSpec(flags)
    const res = await callBots<{
      rule: ZtcEventRule | null
      pendingApproval?: boolean
      proposal?: { proposalId: string }
    }>(client, 'events.rules.upsert', {
      ...spec,
      ...pelagoCliBotCaller(),
      ...(reason ? { reason } : {})
    })
    printResult(res, json, ({ rule, pendingApproval, proposal }) =>
      pendingApproval
        ? `Queued event rule change for owner approval (${proposal?.proposalId ?? 'pending'}).`
        : `Saved event rule "${rule?.name ?? 'rule'}" (${rule?.id ?? ''}).`
    )
  },

  'event rules toggle': async ({ flags, client, json }) => {
    const id = getOptionalStringFlag(flags, 'id')?.trim()
    const enabledRaw = getOptionalStringFlag(flags, 'enabled')
    const reason = getOptionalStringFlag(flags, 'reason')
    if (!id || (enabledRaw !== 'true' && enabledRaw !== 'false')) {
      throw new RuntimeClientError('invalid_argument', 'Required: <id> --enabled true|false')
    }
    const res = await callBots<{
      rule: ZtcEventRule | null
      pendingApproval?: boolean
      proposal?: { proposalId: string }
    }>(client, 'events.rules.toggle', {
      id,
      enabled: enabledRaw === 'true',
      resetCircuitBreaker: true,
      ...pelagoCliBotCaller(),
      ...(reason ? { reason } : {})
    })
    printResult(res, json, ({ rule, pendingApproval, proposal }) =>
      pendingApproval
        ? `Queued rule toggle for owner approval (${proposal?.proposalId ?? 'pending'}).`
        : `Rule "${rule?.id ?? id}" is now ${rule?.enabled ? 'enabled' : 'disabled'}.`
    )
  },

  'event rules remove': async ({ flags, client, json }) => {
    const id = getOptionalStringFlag(flags, 'id')?.trim()
    const reason = getOptionalStringFlag(flags, 'reason')
    if (!id) {
      throw new RuntimeClientError('invalid_argument', 'Missing <id>')
    }
    const res = await callBots<{
      removed: boolean
      pendingApproval?: boolean
      proposal?: { proposalId: string }
    }>(client, 'events.rules.delete', {
      id,
      ...pelagoCliBotCaller(),
      ...(reason ? { reason } : {})
    })
    printResult(res, json, ({ removed, pendingApproval, proposal }) =>
      pendingApproval
        ? `Queued rule deletion for owner approval (${proposal?.proposalId ?? 'pending'}).`
        : removed
          ? `Removed event rule "${id}".`
          : `Event rule "${id}" did not exist.`
    )
  },

  'event log': async ({ flags, client, json }) => {
    const type = getOptionalStringFlag(flags, 'type')?.trim()
    const correlationId = getOptionalStringFlag(flags, 'correlation-id')?.trim()
    const limitRaw = getOptionalStringFlag(flags, 'limit')
    const limit = limitRaw ? parseBoundedIntFlag(limitRaw, '--limit', 1, 200) : undefined
    const res = await callBots<{ events: ZtcEventEnvelope[] }>(client, 'events.log.list', {
      ...(type ? { type } : {}),
      ...(correlationId ? { correlationId } : {}),
      ...(limit !== undefined ? { limit } : {})
    })
    printResult(res, json, ({ events }) =>
      events.length === 0
        ? 'No events recorded yet.'
        : events
            .map(
              (ev) =>
                `${formatLocalTime(ev.occurredAt, true)}  ${ev.type}  depth=${ev.depth}  corr=${ev.correlationId}  id=${ev.eventId}`
            )
            .join('\n')
    )
  },

  'event trace': async ({ flags, client, json }) => {
    const correlationId = getOptionalStringFlag(flags, 'correlation-id')?.trim()
    if (!correlationId) {
      throw new RuntimeClientError('invalid_argument', 'Missing <correlation-id>')
    }
    const res = await callBots<{ trace: ZtcEventTrace }>(client, 'events.trace.get', {
      correlationId
    })
    printResult(res, json, ({ trace }) => JSON.stringify(trace, null, 2))
  },

  'event replay': async ({ flags, client, json }) => {
    const eventId = getOptionalStringFlag(flags, 'event-id')?.trim()
    const reason = getOptionalStringFlag(flags, 'reason')
    if (!eventId) {
      throw new RuntimeClientError('invalid_argument', 'Missing <event-id>')
    }
    const res = await callBots<{ event: ZtcEventEnvelope; dispatches: ZtcEventDispatchRecord[] }>(
      client,
      'events.replay',
      { eventId, ...pelagoCliBotCaller(), ...(reason ? { reason } : {}) }
    )
    printResult(
      res,
      json,
      ({ event, dispatches }) =>
        `Replayed as ${event.eventId} (${event.type}) -> ${dispatches.length} dispatch(es).`
    )
  },

  'event webhook status': async ({ flags, client, json }) => {
    const revealToken = getBooleanFlag(flags, 'reveal-token')
    const res = await callBots<{ webhook: ZtcLocalWebhookStatus }>(
      client,
      'events.webhook.status',
      revealToken ? { revealToken: true } : {}
    )
    printResult(res, json, ({ webhook }) => formatWebhookStatus(webhook))
  },

  'event webhook enable': async ({ flags, client, json }) => {
    const portRaw = getOptionalStringFlag(flags, 'port')
    const port = portRaw ? parseBoundedIntFlag(portRaw, '--port', 0, 65_535) : undefined
    const rotateToken = getBooleanFlag(flags, 'rotate-token')
    const res = await callBots<{ webhook: ZtcLocalWebhookStatus }>(client, 'events.webhook.set', {
      enabled: true,
      ...(port !== undefined ? { port } : {}),
      ...(rotateToken ? { rotateToken: true } : {})
    })
    printResult(res, json, ({ webhook }) => formatWebhookStatus(webhook))
  },

  'event webhook disable': async ({ client, json }) => {
    const res = await callBots<{ webhook: ZtcLocalWebhookStatus }>(client, 'events.webhook.set', {
      enabled: false
    })
    printResult(res, json, ({ webhook }) => formatWebhookStatus(webhook))
  }
}
