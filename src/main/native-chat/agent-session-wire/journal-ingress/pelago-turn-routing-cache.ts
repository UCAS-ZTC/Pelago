// Bounded `(sessionId, fence)` caches tracking turn routing metadata, executed model ids,
// and admitted late-dispatch handoff payloads until streaming replies / acceptance receipts land.
import type { PelagoMessageRoutingMeta } from '../../../../shared/agent-session/journal/pelago-message-attribution'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionProviderHandoff } from '../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch'
import { normalizePelagoRoutingReason } from '../../../../shared/agent-session/lifecycle/provider-switch/pelago-provider-handle-pool'
import { redactSecretLike } from '../../../../shared/crash-reporting/crash-report-redaction'
import { sliceAtCodeUnitLimit } from '../../../../shared/text/surrogate-safe-text-slice'
import type { AgentSessionJournal } from '../../agent-session-journal/journal-store'
import {
  enrichHarnessSwitchDividerWithPayload,
  type EnrichedHandoffResult
} from '../operations/pelago-provider-handoff-enrichment'

const MAX_REMEMBERED_SESSIONS = 1024
const MAX_MODEL_LENGTH = 512

type RememberedRouting = {
  provider: string
  meta: Omit<PelagoMessageRoutingMeta, 'effort'>
  /** Pre-seeded founding turn routing (e.g. parallel subrun) kept across initial admission. */
  stickyForTurn?: boolean
}

const activeTurnRouting = new Map<string, RememberedRouting>()
const activeExecutedModel = new Map<string, string>()
const pendingLateHandoffs = new Map<string, EnrichedHandoffResult>()

export function sessionFenceKey(sessionId: string, fence: number): string {
  return `${sessionId}:${fence}`
}

function lruSet<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key)
  if (map.size >= MAX_REMEMBERED_SESSIONS) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) {
      map.delete(oldest)
    }
  }
  map.set(key, value)
}

function deleteSessionPrefix<V>(map: Map<string, V>, sessionId: string): void {
  const prefix = `${sessionId}:`
  for (const key of map.keys()) {
    if (key.startsWith(prefix)) {
      map.delete(key)
    }
  }
}

export type TurnRoutingHint = Pick<
  AgentSessionProviderHandoff,
  'tier' | 'routingSource' | 'routingReason'
> & {
  taskKind?: string
  escalatedFromTier?: PelagoMessageRoutingMeta['escalatedFromTier']
}

export function extractHandoffRoutingMeta(
  handoff: TurnRoutingHint | undefined
): Omit<PelagoMessageRoutingMeta, 'effort'> | undefined {
  if (!handoff) {
    return undefined
  }
  const tier = handoff.tier
  const source = handoff.routingSource
  const taskKind =
    typeof handoff.taskKind === 'string' && handoff.taskKind.trim().length > 0
      ? sliceAtCodeUnitLimit(handoff.taskKind.trim(), 48)
      : undefined
  const escalatedFromTier = handoff.escalatedFromTier
  const reason = handoff.routingReason
    ? normalizePelagoRoutingReason(redactSecretLike(handoff.routingReason))
    : undefined
  if (!tier && !source && !taskKind && !escalatedFromTier && !reason) {
    return undefined
  }
  return {
    ...(tier ? { tier } : {}),
    ...(source ? { source } : {}),
    ...(taskKind ? { taskKind } : {}),
    ...(escalatedFromTier ? { escalatedFromTier } : {}),
    ...(reason ? { reason } : {})
  }
}

/** Retains the turn's switch/routing metadata keyed by `(sessionId, fence)` after `providerHandoff` clears. */
export function rememberSessionTurnRouting(
  sessionId: string,
  provider: string,
  handoff: TurnRoutingHint | undefined,
  fence = 0,
  options?: { stickyForTurn?: boolean; keepOtherFences?: boolean }
): void {
  const meta = extractHandoffRoutingMeta(handoff)
  const key = sessionFenceKey(sessionId, fence)
  if (!meta) {
    activeTurnRouting.delete(key)
    return
  }
  if (!options?.keepOtherFences) {
    deleteSessionPrefix(activeTurnRouting, sessionId)
  }
  lruSet(activeTurnRouting, key, {
    provider,
    meta,
    ...(options?.stickyForTurn ? { stickyForTurn: true } : {})
  })
}

export function readRememberedTurnRouting(
  sessionId: string,
  fence: number,
  provider: string
): Omit<PelagoMessageRoutingMeta, 'effort'> | undefined {
  const remembered = activeTurnRouting.get(sessionFenceKey(sessionId, fence))
  return remembered?.provider === provider ? remembered.meta : undefined
}

/** Pre-seeds fences `[1, 2]` for freshly created sessions (founding fence 1 -> acquired turn fence 2). */
export function rememberFoundingSessionTurnRouting(
  sessionId: string,
  provider: string,
  handoff: TurnRoutingHint | undefined
): void {
  for (const fence of [1, 2]) {
    rememberSessionTurnRouting(sessionId, provider, handoff, fence, {
      stickyForTurn: true,
      keepOtherFences: true
    })
  }
}

/** Seeds `[fence, fence + 1]` for cold/at-rest sends whose runtimeFence increments on session acquisition. */
export function rememberColdSendTurnRouting(
  sessionId: string,
  provider: string,
  handoff: TurnRoutingHint | undefined,
  currentFence: number
): void {
  const base = Math.max(0, Math.floor(currentFence))
  for (const fence of [base, base + 1]) {
    rememberSessionTurnRouting(sessionId, provider, handoff, fence, {
      stickyForTurn: true,
      keepOtherFences: true
    })
  }
}

/** Reads the highest-fence live routing metadata remembered for `(sessionId, provider)`. */
export function readLatestRememberedTurnRouting(
  sessionId: string,
  provider: string
): Omit<PelagoMessageRoutingMeta, 'effort'> | undefined {
  const prefix = `${sessionId}:`
  let bestFence = -1
  let bestMeta: Omit<PelagoMessageRoutingMeta, 'effort'> | undefined
  for (const [key, entry] of activeTurnRouting) {
    if (!key.startsWith(prefix) || entry.provider !== provider) {
      continue
    }
    const fenceNum = Number(key.slice(prefix.length))
    if (Number.isFinite(fenceNum) && fenceNum >= bestFence) {
      bestFence = fenceNum
      bestMeta = entry.meta
    }
  }
  return bestMeta
}

/** Records the provider's actual executed/reported model for `(sessionId, fence)`. */
export function rememberSessionExecutedModel(
  sessionId: string,
  fence: number,
  model: string | undefined
): void {
  if (typeof model !== 'string') {
    return
  }
  const cleaned = model.replace(/\p{Cc}/gu, '').trim()
  if (!cleaned) {
    return
  }
  const bounded =
    cleaned.length <= MAX_MODEL_LENGTH ? cleaned : sliceAtCodeUnitLimit(cleaned, MAX_MODEL_LENGTH)
  deleteSessionPrefix(activeExecutedModel, sessionId)
  lruSet(activeExecutedModel, sessionFenceKey(sessionId, fence), bounded)
}

export function readRememberedExecutedModel(sessionId: string, fence: number): string | undefined {
  return activeExecutedModel.get(sessionFenceKey(sessionId, fence))
}

export function rememberPendingLateHandoffPayload(
  sessionId: string,
  clientMessageId: string,
  payload: EnrichedHandoffResult
): void {
  lruSet(pendingLateHandoffs, `${sessionId}:${clientMessageId}`, payload)
}

export function takePendingLateHandoffPayload(
  sessionId: string,
  clientMessageId: string
): EnrichedHandoffResult | undefined {
  const key = `${sessionId}:${clientMessageId}`
  const found = pendingLateHandoffs.get(key)
  pendingLateHandoffs.delete(key)
  return found
}

/** Clears cached switch/routing provenance (and optionally executed model) for a session/fence. */
export function clearSessionTurnRouting(sessionId: string, fence?: number): void {
  if (fence === undefined) {
    deleteSessionPrefix(activeTurnRouting, sessionId)
    deleteSessionPrefix(activeExecutedModel, sessionId)
    return
  }
  activeTurnRouting.delete(sessionFenceKey(sessionId, fence))
}

export function clearSessionExecutedModel(sessionId: string): void {
  deleteSessionPrefix(activeExecutedModel, sessionId)
}

/** Settles attribution tracking, late-dispatch caching, and switch divider enrichment after handover. */
export async function settleHandoverAttributionAndDivider(args: {
  state: 'accepted' | 'admitted'
  sessionId: string
  clientMessageId: string
  fence: number
  ranModel?: string
  providerHandoffPending: boolean
  providerHandoffPayload: EnrichedHandoffResult | null
  journal: AgentSessionJournal
  record?: AgentSessionRecord | null
  clearProviderHandoff?: () => Promise<void>
}): Promise<void> {
  if (args.ranModel) {
    rememberSessionExecutedModel(args.sessionId, args.fence, args.ranModel)
  }
  const handoff = args.record?.providerHandoff
  if (args.providerHandoffPending && args.record && handoff) {
    rememberSessionTurnRouting(args.sessionId, args.record.provider, handoff, args.fence)
    if (args.state === 'admitted' && args.providerHandoffPayload) {
      rememberPendingLateHandoffPayload(
        args.sessionId,
        args.clientMessageId,
        args.providerHandoffPayload
      )
    }
  } else if (!args.providerHandoffPending) {
    const existing = activeTurnRouting.get(sessionFenceKey(args.sessionId, args.fence))
    // Preserve sticky pre-seeded subrun routing through its founding admission; drop after one turn.
    if (existing?.stickyForTurn) {
      activeTurnRouting.set(sessionFenceKey(args.sessionId, args.fence), {
        provider: existing.provider,
        meta: existing.meta
      })
    } else {
      clearSessionTurnRouting(args.sessionId, args.fence)
    }
  }
  if (args.state === 'accepted' && args.providerHandoffPending) {
    if (args.providerHandoffPayload && args.record && handoff?.dividerItemId) {
      await enrichHarnessSwitchDividerWithPayload(args.journal, {
        handoff,
        toProvider: args.record.provider,
        toModel: args.record.modelFabric
          ? `${args.record.modelFabric.providerId}/${args.record.modelFabric.modelId}`
          : args.record.options?.model,
        payload: args.providerHandoffPayload,
        fence: args.record.lease.runtimeFence
      }).catch(() => undefined)
    }
    await args.clearProviderHandoff?.()
  }
}
