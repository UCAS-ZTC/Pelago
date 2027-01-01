// Source-to-unified mappers for delegations (`pelago-org`) and event-rule dispatches (`ztc-events`).
import type {
  UnifiedRunDeliverable,
  UnifiedRunItem,
  UnifiedRunOutcome,
  UnifiedRunWaitingFor
} from '../../../shared/automations/unified-run-history'
import {
  formatEventDispatchErrorWithTranslate,
  formatEventDispatchSummaryWithTranslate,
  formatSystemNoteWithTranslate,
  type UnifiedRunTranslate
} from '../../../shared/automations/unified-run-reason-format'
import { englishTranslate } from '../../../shared/i18n/english-translate'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { isDelegationOpen } from '../../../shared/ztc-bots/pelago-delegation-in-progress'
import { delegationReportCorrection } from '../../../shared/ztc-bots/pelago-delegation-correction'
import {
  delegationAsksOwner,
  delegationNeedsOwner,
  isTaskInTrouble,
  isTroubleOpen
} from '../../../shared/ztc-bots/pelago-owner-attention'
import type { ZtcEventRule } from '../../../shared/ztc-events/ztc-event-types'
import { parseDelegationDeliverables } from '../../bots/pelago-org/pelago-delegation-deliverables'
import type { ZtcEventDispatchWithContext } from '../../bots/ztc-events/ztc-events-dispatch-keyset'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { wakeMessageOf } from './unified-run-wake-outcomes'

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

function mapDelegationOutcomeAndWait(
  del: PelagoDelegationRecord,
  botNameById: ReadonlyMap<string, string>,
  scrub: TextScrubber,
  now: number,
  isToResume: boolean
): { outcome: UnifiedRunOutcome; waitingFor?: UnifiedRunWaitingFor } {
  const issuerName = del.issuerBotId
    ? (cleanUnifiedText(botNameById.get(del.issuerBotId) ?? del.issuerBotId, scrub) ?? del.issuerBotId)
    : null
  if (isToResume && isDelegationOpen(del)) {
    const botId = del.assigneeBotId
    // Nobody works on it, so it counts neither as in progress nor as an end.
    return {
      outcome: 'unspecified',
      waitingFor: { kind: 'resume', botId, botName: cleanUnifiedText(botNameById.get(botId) ?? botId, scrub) ?? botId }
    }
  }
  switch (del.status) {
    case 'accepted':
      return { outcome: 'done' }
    case 'assigned':
    case 'in_progress':
      return { outcome: 'running' }
    case 'rejected':
      return { outcome: del.settledAt === null ? 'running' : 'failed' }
    case 'submitted':
    case 'escalated':
    case 'stalled':
      // Home asks the same question, so a task waits for the owner here exactly when it does there.
      if (delegationAsksOwner(del, now)) {
        return { outcome: 'needs_owner' }
      }
      if (isTaskInTrouble(del) && !isTroubleOpen(del)) {
        return { outcome: 'failed' }
      }
      if (del.issuerBotId === null || delegationNeedsOwner(del, now)) {
        return { outcome: 'nothing_to_do' }
      }
      return {
        outcome: 'running',
        waitingFor: {
          kind: del.status === 'submitted' ? 'review' : 'handle',
          botId: del.issuerBotId,
          botName: issuerName!
        }
      }
    case 'failed':
      return { outcome: 'failed' }
    case 'canceled':
      return { outcome: 'stopped' }
  }
}

export function mapDelegationToUnified(input: {
  delegation: PelagoDelegationRecord
  botNameById: ReadonlyMap<string, string>
  now: number
  scrub: TextScrubber
  translate?: UnifiedRunTranslate
  /** Cut off by the end of the app and not resumed. */
  isToResume?: boolean
}): UnifiedRunItem {
  const { delegation: del, botNameById, now, scrub } = input
  const t = input.translate ?? englishTranslate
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
  const { outcome, waitingFor } = mapDelegationOutcomeAndWait(del, botNameById, scrub, now, input.isToResume === true)
  const localizedSummary = cleanUnifiedText(formatSystemNoteWithTranslate(t, del.summary), scrub)
  const localizedError = cleanUnifiedText(formatSystemNoteWithTranslate(t, del.lastError), scrub)
  return {
    id: `del:${del.delegationId}`,
    kind: 'delegation',
    title: cleanUnifiedText(del.title, scrub) || 'Delegated task',
    botId: del.assigneeBotId,
    botName: cleanUnifiedText(botName, scrub),
    occurredAt: del.createdAt,
    durationMs,
    outcome,
    ...(waitingFor ? { waitingFor } : {}),
    ...(del.status === 'submitted' && delegationReportCorrection(del) ? { isCorrectedReport: true } : {}),
    summary: localizedSummary,
    needsText:
      outcome === 'needs_owner'
        ? del.status === 'submitted'
          ? localizedSummary
          : (localizedError ?? localizedSummary)
        : null,
    errorText: localizedError,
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

/**
 * Dispatches of older versions did not note their message, so their own turn cannot be found. A chat opened by the
 * trigger is at least about nothing else.
 */
function outcomeOfOpenedChat(
  sessionId: string | undefined,
  startedAt: number
): UnifiedRunOutcome {
  if (!sessionId) {
    return 'unspecified'
  }
  const host = getStructuredAgentSessionHost()
  if (!host) {
    return 'unspecified'
  }
  try {
    const liveStatus = host.readStatusSummary?.(sessionId)
    const liveState = liveStatus?.status
    if (liveState === 'working') {
      return 'running'
    }
    if (liveState === 'attention') {
      return 'needs_owner'
    }
    const record = host.deps?.store?.getRecord?.(sessionId)
    if (!record) {
      return 'unspecified'
    }
    const turn = record.lastTurn
    if (turn) {
      if (turn.state === 'open') {
        return 'running'
      }
      if (turn.state === 'settled' && turn.at >= startedAt - 1_000) {
        switch (turn.outcome) {
          case 'success':
            return 'done'
          case 'failure':
          case 'interruption':
            return 'failed'
          case 'cancellation':
            return 'stopped'
          default:
            return 'unspecified'
        }
      }
    }
    if (record.lease?.claimStatus === 'live' || record.lease?.claimStatus === 'reserved') {
      return 'running'
    }
  } catch {
    return 'unspecified'
  }
  return 'unspecified'
}

export function mapEventDispatchToUnified(input: {
  dispatch: ZtcEventDispatchWithContext
  rule: ZtcEventRule | undefined
  botNameById: ReadonlyMap<string, string>
  scrub: TextScrubber
  translate?: UnifiedRunTranslate
  /** From `readWakeOutcomes`, by dispatch id. */
  wakeOutcomes?: ReadonlyMap<string, UnifiedRunOutcome>
}): UnifiedRunItem {
  const { dispatch: dsp, rule, botNameById, scrub } = input
  const t = input.translate ?? englishTranslate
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
  const rawStatus = dsp.status as string
  const outcome: UnifiedRunOutcome = asyncPending
    ? 'running'
    : rawStatus === 'failed'
      ? 'failed'
      : rawStatus === 'canceled'
        ? 'stopped'
        : rawStatus === 'skipped'
          ? 'skipped'
          : dsp.actionKind === 'wake_bot'
            ? (input.wakeOutcomes?.get(dsp.dispatchId) ??
              (meta.target === 'new_chat' && !wakeMessageOf(dsp)
                ? outcomeOfOpenedChat(metaSessionId, dsp.startedAt)
                : 'unspecified'))
            : 'done'
  const durationMs =
    dsp.finishedAt >= dsp.startedAt && !asyncPending && outcome !== 'running'
      ? dsp.finishedAt - dsp.startedAt
      : null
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
    summary: cleanUnifiedText(formatEventDispatchSummaryWithTranslate(t, dsp.summary), scrub),
    needsText: null,
    errorText: cleanUnifiedText(formatEventDispatchErrorWithTranslate(t, dsp.error), scrub),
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
