import type {
  AgentJournalItemBody,
  AgentJournalMessageItem,
  AgentJournalProducerLinkage
} from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type { PelagoMessageRoutingMeta } from '../../../../shared/agent-session/journal/pelago-message-attribution'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { sliceAtCodeUnitLimit } from '../../../../shared/text/surrogate-safe-text-slice'
import type { SqlAgentSessionJournal } from '../../agent-session-journal/journal-sql-store'
import type { JournalTimelineItemResolution } from '../../agent-session-journal/writing/journal-timeline-resolution'
import type { StructuredAgentSessionAttachContext } from '../acquisition/structured-agent-session-attach-context'
import type { DeferredStructuredAgentSessionEventSink } from './structured-agent-session-event-sink'
import {
  extractHandoffRoutingMeta,
  readRememberedExecutedModel,
  readRememberedTurnRouting
} from './pelago-turn-routing-cache'

export {
  clearSessionTurnRouting,
  rememberPendingLateHandoffPayload,
  rememberSessionExecutedModel,
  rememberSessionTurnRouting,
  settleHandoverAttributionAndDivider,
  takePendingLateHandoffPayload
} from './pelago-turn-routing-cache'

/** Fixed headroom added to `reservedBytes` for assistant message attribution; added JSON UTF-8 bytes never exceed `MAX_ADDED_UTF8_BYTES`. */
export const PELAGO_ATTRIBUTION_BYTE_BUDGET = 2048
const MAX_ADDED_UTF8_BYTES = 1850
const MAX_MODEL_LENGTH = 512
const MAX_EFFORT_LENGTH = 64

export type StampMessageBodyFn = (
  body: AgentJournalItemBody,
  linkage?: AgentJournalProducerLinkage
) => AgentJournalItemBody

function sanitizeToken(raw: string | undefined, maxLen: number): string | undefined {
  if (typeof raw !== 'string') {
    return undefined
  }
  const cleaned = raw.replace(/\p{Cc}/gu, '').trim()
  if (!cleaned) {
    return undefined
  }
  return cleaned.length <= maxLen ? cleaned : sliceAtCodeUnitLimit(cleaned, maxLen)
}

function clampToUtf8Bytes(value: string, maxBytes: number): string | undefined {
  if (maxBytes <= 0) {
    return undefined
  }
  if (Buffer.byteLength(value, 'utf8') <= maxBytes) {
    return value
  }
  let limit = Math.min(value.length, maxBytes)
  while (limit > 0) {
    const candidate = sliceAtCodeUnitLimit(value, limit).trim()
    if (candidate && Buffer.byteLength(candidate, 'utf8') <= maxBytes) {
      return candidate
    }
    limit = Math.floor(limit * 0.75)
  }
  return undefined
}

/** True when producer linkage identifies a child/subagent row rather than the root session agent. */
export function isSubagentProducerLinkage(
  linkage: AgentJournalProducerLinkage | undefined
): boolean {
  return Boolean(
    linkage &&
    (linkage.agentId !== undefined ||
      linkage.parentAgentId !== undefined ||
      linkage.producerKind !== undefined)
  )
}

function buildRoutingMeta(record: AgentSessionRecord): PelagoMessageRoutingMeta | undefined {
  const effort = record.options
    ? sanitizeToken(
        record.options.effort ?? record.options.reasoningEffort ?? record.options.thoughtLevel,
        MAX_EFFORT_LENGTH
      )
    : undefined
  const handoff =
    record.providerHandoff?.toProvider === record.provider
      ? extractHandoffRoutingMeta(record.providerHandoff)
      : undefined
  const fence = record.lease?.runtimeFence ?? 0
  const route = handoff ?? readRememberedTurnRouting(record.sessionId, fence, record.provider)
  if (!effort && !route) {
    return undefined
  }
  return { ...(effort ? { effort } : {}), ...route }
}

function fitAttributionWithinBudget(
  provider: string,
  model: string | undefined,
  routing: PelagoMessageRoutingMeta | undefined
): { provider: string; model?: string; pelagoRouting?: PelagoMessageRoutingMeta } {
  const safeProvider = clampToUtf8Bytes(provider, 128) ?? 'agent'
  let safeModel = model
  let safeRouting = routing ? { ...routing } : undefined
  const measure = () =>
    Buffer.byteLength(
      JSON.stringify({
        provider: safeProvider,
        ...(safeModel ? { model: safeModel } : {}),
        ...(safeRouting ? { pelagoRouting: safeRouting } : {})
      }),
      'utf8'
    )
  if (measure() > MAX_ADDED_UTF8_BYTES && safeRouting?.reason) {
    const { reason: _drop, ...rest } = safeRouting
    const baseBytes = Buffer.byteLength(
      JSON.stringify({
        provider: safeProvider,
        ...(safeModel ? { model: safeModel } : {}),
        pelagoRouting: rest
      }),
      'utf8'
    )
    const shrunk = clampToUtf8Bytes(safeRouting.reason, MAX_ADDED_UTF8_BYTES - baseBytes - 64)
    safeRouting = shrunk
      ? { ...rest, reason: shrunk }
      : Object.keys(rest).length > 0
        ? rest
        : undefined
  }
  if (measure() > MAX_ADDED_UTF8_BYTES && safeModel) {
    safeModel = clampToUtf8Bytes(safeModel, 384)
  }
  if (measure() > MAX_ADDED_UTF8_BYTES) {
    safeRouting = undefined
  }
  return {
    provider: safeProvider,
    ...(safeModel ? { model: safeModel } : {}),
    ...(safeRouting ? { pelagoRouting: safeRouting } : {})
  }
}

/** Binds an attached child's event sink to the host journal with host-side assistant attribution stamping. */
export function bindAttachedSessionEventSink(
  eventSink: DeferredStructuredAgentSessionEventSink,
  context: StructuredAgentSessionAttachContext,
  sessionId: string,
  journal: SqlAgentSessionJournal,
  fence: number
): void {
  eventSink.bind({
    journal,
    fence,
    publish: (activity) => context.subscribers.publish(sessionId, journal, activity),
    publishPromptSuggestion: (s) => context.subscribers.promptSuggestions.publish(sessionId, s),
    publishContextUsage: (u) => context.subscribers.contextUsage.publish(sessionId, u),
    liveTextReaders: () => context.subscribers.liveTextReaders(sessionId),
    publishLiveText: (read) => {
      if (context.sessions.get(sessionId)?.journal === journal) {
        context.subscribers.publishLiveText(sessionId, journal, fence, read)
      }
    },
    observeSettledTurns: (l) => context.sessions.observeSettledTurns(sessionId, journal, l),
    stampMessageBody: (body, linkage) =>
      stampAssistantMessageAttribution(body, context.deps.store.getRecord(sessionId), linkage)
  })
}

/** True when a timeline resolution carries an unstamped root assistant message needing byte headroom. */
export function resolutionNeedsAttributionBudget(
  resolution: JournalTimelineItemResolution,
  linkage?: AgentJournalProducerLinkage
): boolean {
  if (isSubagentProducerLinkage(linkage)) {
    return false
  }
  if (
    resolution.kind === 'text-snapshot' ||
    resolution.kind === 'guarded-item' ||
    resolution.kind === 'literal' ||
    resolution.kind === 'literal-if-absent'
  ) {
    return (
      resolution.body.kind === 'message' &&
      resolution.body.role === 'assistant' &&
      resolution.body.provider === undefined
    )
  }
  return false
}

/** Stamps assistant message bodies inside `tryAppendTransition` / `resolved-item` steps (ACP, JSONL-RPC, Pi). */
export function stampTimelineResolution(
  resolution: JournalTimelineItemResolution,
  stamp: StampMessageBodyFn | undefined,
  linkage?: AgentJournalProducerLinkage
): JournalTimelineItemResolution {
  if (!stamp || !resolutionNeedsAttributionBudget(resolution, linkage)) {
    return resolution
  }
  if (resolution.kind === 'text-snapshot') {
    return { ...resolution, body: stamp(resolution.body, linkage) as AgentJournalMessageItem }
  }
  if (
    resolution.kind === 'guarded-item' ||
    resolution.kind === 'literal' ||
    resolution.kind === 'literal-if-absent'
  ) {
    return { ...resolution, body: stamp(resolution.body, linkage) }
  }
  return resolution
}

/**
 * Stamps `provider`, `model`, and optional `pelagoRouting` onto host-observed root assistant messages,
 * guaranteed to fit within `PELAGO_ATTRIBUTION_BYTE_BUDGET` UTF-8 bytes.
 */
export function stampAssistantMessageAttribution(
  body: AgentJournalItemBody,
  record: AgentSessionRecord | null | undefined,
  linkage?: AgentJournalProducerLinkage
): AgentJournalItemBody {
  if (
    !record ||
    body.kind !== 'message' ||
    body.role !== 'assistant' ||
    body.provider !== undefined ||
    isSubagentProducerLinkage(linkage)
  ) {
    return body
  }
  const provider = sanitizeToken(record.provider, 128)
  if (!provider) {
    return body
  }
  const fence = record.lease?.runtimeFence ?? 0
  const executedModel = readRememberedExecutedModel(record.sessionId, fence)
  const model =
    body.model ?? executedModel ?? sanitizeToken(record.options?.model, MAX_MODEL_LENGTH)
  const pelagoRouting = body.pelagoRouting ?? buildRoutingMeta(record)
  return { ...body, ...fitAttributionWithinBudget(provider, model, pelagoRouting) }
}
