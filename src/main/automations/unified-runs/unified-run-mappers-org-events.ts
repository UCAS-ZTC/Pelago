// Source-to-unified mappers for delegations (`pelago-org`) and event-rule dispatches (`ztc-events`).
import type {
  UnifiedRunDeliverable,
  UnifiedRunItem,
  UnifiedRunOutcome
} from '../../../shared/automations/unified-run-history'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { ZtcEventRule } from '../../../shared/ztc-events/ztc-event-types'
import { parseDelegationDeliverables } from '../../bots/pelago-org/pelago-delegation-deliverables'
import type { ZtcEventDispatchWithContext } from '../../bots/ztc-events/ztc-events-dispatch-keyset'

export type TextScrubber = (text: string) => string

export function cleanUnifiedText(text: string | null | undefined, scrub: TextScrubber): string | null {
  if (!text) {
    return null
  }
  const trimmed = scrub(text).trim()
  return trimmed ? trimmed.slice(0, 320) : null
}

export function basenameOfPath(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/')
  const idx = normalized.lastIndexOf('/')
  return idx !== -1 ? normalized.slice(idx + 1) || filePath : filePath
}

function mapDelegationOutcome(del: PelagoDelegationRecord): UnifiedRunOutcome {
  switch (del.status) {
    case 'accepted':
      return 'done'
    case 'assigned':
    case 'in_progress':
      return 'running'
    case 'rejected':
      return del.settledAt === null ? 'running' : 'failed'
    case 'submitted':
      return del.issuerBotId === null ? 'needs_owner' : 'done'
    case 'escalated':
    case 'stalled':
      return 'needs_owner'
    case 'failed':
      return 'failed'
    case 'canceled':
      return 'unspecified'
  }
}

export function mapDelegationToUnified(input: {
  delegation: PelagoDelegationRecord
  botNameById: ReadonlyMap<string, string>
  now: number
  scrub: TextScrubber
}): UnifiedRunItem {
  const { delegation: del, botNameById, now, scrub } = input
  const parsed = parseDelegationDeliverables(del.resultJson)
  const deliverables: UnifiedRunDeliverable[] = []
  const seen = new Set<string>()
  for (const p of parsed.deliverablePaths) {
    if (!seen.has(p)) {
      seen.add(p)
      deliverables.push({
        name: cleanUnifiedText(basenameOfPath(p), scrub) || basenameOfPath(p),
        path: scrub(p)
      })
    }
  }
  if (parsed.fullReportPath && !seen.has(parsed.fullReportPath)) {
    seen.add(parsed.fullReportPath)
    deliverables.push({
      name:
        cleanUnifiedText(basenameOfPath(parsed.fullReportPath), scrub) ||
        basenameOfPath(parsed.fullReportPath),
      path: scrub(parsed.fullReportPath)
    })
  }
  for (const artifactId of parsed.artifactIds) {
    deliverables.push({ name: artifactId, artifactId })
  }
  const durationMs =
    del.settledAt !== null
      ? Math.max(0, del.settledAt - del.createdAt)
      : del.status === 'assigned' ||
          del.status === 'in_progress' ||
          (del.status === 'rejected' && del.settledAt === null)
        ? Math.max(0, now - del.createdAt)
        : null
  const botName = botNameById.get(del.assigneeBotId) ?? del.assigneeBotId
  return {
    id: `del:${del.delegationId}`,
    kind: 'delegation',
    title: cleanUnifiedText(del.title, scrub) || 'Delegated task',
    botId: del.assigneeBotId,
    botName: cleanUnifiedText(botName, scrub),
    occurredAt: del.createdAt,
    durationMs,
    outcome: mapDelegationOutcome(del),
    summary: cleanUnifiedText(del.summary, scrub),
    needsText:
      del.status === 'escalated' || del.status === 'stalled'
        ? cleanUnifiedText(del.lastError ?? del.summary, scrub)
        : del.status === 'submitted' && del.issuerBotId === null
          ? cleanUnifiedText(del.summary, scrub)
          : null,
    errorText: cleanUnifiedText(del.lastError, scrub),
    cost: { status: 'unknown', reason: 'unmeasured' },
    deliverables,
    openTarget: {
      kind: 'delegation',
      delegationId: del.delegationId,
      botId: del.assigneeBotId,
      sessionId: del.assigneeSessionId
    }
  }
}

export function mapEventDispatchToUnified(input: {
  dispatch: ZtcEventDispatchWithContext
  rule: ZtcEventRule | undefined
  botNameById: ReadonlyMap<string, string>
  scrub: TextScrubber
}): UnifiedRunItem {
  const { dispatch: dsp, rule, botNameById, scrub } = input
  const meta = dsp.metadata ?? {}
  const metaBotId = typeof meta.botId === 'string' && meta.botId ? meta.botId : null
  const metaSessionId =
    typeof meta.sessionId === 'string' && meta.sessionId ? meta.sessionId : undefined
  const route = rule?.routes.find((r) => r.id === dsp.routeId)
  const routeBotId =
    route?.action.kind === 'wake_bot' && !route.action.botId.startsWith('$')
      ? route.action.botId
      : null
  const botId = metaBotId ?? routeBotId ?? dsp.eventActorBotId ?? null
  const botName = botId ? (botNameById.get(botId) ?? botId) : null
  const asyncPending = meta.asyncPending === true
  const outcome: UnifiedRunOutcome = asyncPending
    ? 'running'
    : dsp.status === 'ok'
      ? 'done'
      : dsp.status === 'failed'
        ? 'failed'
        : 'nothing_to_do'
  const durationMs =
    dsp.finishedAt >= dsp.startedAt && !asyncPending ? dsp.finishedAt - dsp.startedAt : null
  return {
    id: `evt:${dsp.dispatchId}`,
    kind: 'event',
    title: cleanUnifiedText(dsp.ruleName || dsp.routeName || dsp.eventType, scrub) || 'Event trigger',
    ...(dsp.routeName && dsp.routeName !== dsp.ruleName
      ? { sourceName: cleanUnifiedText(dsp.routeName, scrub) ?? undefined }
      : {}),
    botId,
    botName: botName ? cleanUnifiedText(botName, scrub) : null,
    occurredAt: dsp.startedAt,
    durationMs,
    outcome,
    summary: cleanUnifiedText(dsp.summary, scrub),
    needsText: null,
    errorText: cleanUnifiedText(dsp.error, scrub),
    cost: { status: 'unknown', reason: 'unmeasured' },
    deliverables: [],
    openTarget: {
      kind: 'event_dispatch',
      correlationId: dsp.correlationId,
      ruleId: dsp.ruleId,
      eventId: dsp.eventId,
      dispatchId: dsp.dispatchId,
      ...(botId ? { botId } : {}),
      ...(metaSessionId ? { sessionId: metaSessionId } : {})
    }
  }
}
