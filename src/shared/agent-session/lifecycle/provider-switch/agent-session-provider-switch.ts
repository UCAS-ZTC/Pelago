import type { AgentSessionAccountHome } from '../accounts/agent-session-account-home'
import { isAgentSessionAccountHome } from '../accounts/agent-session-account-home'
import {
  decodePersistedAgentSessionProviderHandleChain,
  type PersistedAgentSessionProviderHandleLink,
  type StructuredAgentId
} from '../provider-handles/agent-session-provider-handle'
import { isStructuredAgentId } from '../provider-handles/agent-session-provider-handle-encoding'
import {
  isAgentSessionProviderContextBoundary,
  type AgentSessionProviderContextBoundary
} from '../../conversation-context/agent-session-provider-context'
import {
  isValidModelFabricSelection,
  modelFabricSelectionsEqual,
  type ModelFabricSelectionRef
} from '../../../model-fabric/model-fabric-identifiers'
import {
  isAgentSessionProviderHandlePool,
  isPelagoHandoffMode,
  isPelagoRoutingSource,
  isPelagoRoutingTier,
  type AgentSessionPooledProviderHandle,
  type PelagoHandoffMode,
  type PelagoRoutingSource,
  type PelagoRoutingTier
} from './pelago-provider-handle-pool'

export type {
  AgentSessionPooledProviderHandle,
  PelagoHandoffMode,
  PelagoRoutingSource,
  PelagoRoutingTier
}

export const AGENT_SESSION_HARNESS_SWITCHED_PRESENTATION = 'harness-switched' as const

const MAX_OPTION_KEY_OR_VALUE = 512
const MAX_OPTIONS_COUNT = 32
const MAX_DIVIDER_ID_LENGTH = 256
const MAX_ROUTING_REASON_LENGTH = 320
const MAX_HANDOFF_PREVIEW_LENGTH = 3000
const MAX_HANDOFF_MODIFIED_FILES = 40

/** A harness switch requested while the current harness still owes work. Applied as soon as the
 *  running turn settles, before the next or queued turn starts. */
export type AgentSessionPendingProviderSwitch = {
  provider: StructuredAgentId
  accountHome: AgentSessionAccountHome
  options?: Record<string, string>
  modelFabric?: ModelFabricSelectionRef | null
  permissionMode?: string
  fromProvider: StructuredAgentId
  requestedAt: number
  resumePooledHandle?: boolean
  replaceOptions?: boolean
  routingSource?: PelagoRoutingSource
  routingReason?: string
  tier?: PelagoRoutingTier
}

export type AgentSessionJournalPosition = {
  epoch: string
  sequence: number
}

/** Records that this chat switched harnesses with prior history, so the next ordinary turn carries
 *  budgeted conversation context into the new harness until accepted. */
export type AgentSessionProviderHandoff = {
  fromProvider: StructuredAgentId
  toProvider: StructuredAgentId
  switchedAt: number
  /** Deterministic clientMessageId of the inline divider written for this switch, reused if the
   *  user switches again before sending so no duplicate dividers pile up. */
  dividerItemId?: string
  /** Original provider's handle chain held until the target accepts a turn, so switching back
   *  before sending restores the native session without losing context or colliding. */
  previousHandleChain?: PersistedAgentSessionProviderHandleLink[]
  previousContextBoundary?: AgentSessionProviderContextBoundary
  /** Account home associated with `previousHandleChain`; prevents restoring onto a different account. */
  previousAccountHome?: AgentSessionAccountHome
  /** Operation ID of the `providerContextBoundary` minted by this switch; mismatch proves a newer `/clear`. */
  switchBoundaryOperationId?: string
  /** Handoff strategy: `delta` injects only turns after `deltaAfterSequence` over a warm handle. */
  mode?: PelagoHandoffMode
  fromModel?: string
  deltaAfterSequence?: number
  deltaFromHandleLinkId?: string
  routingSource?: PelagoRoutingSource
  routingReason?: string
  tier?: PelagoRoutingTier
  contextRequired: true
}

/** Public wire summary of a pending harness switch; omits host accountHome paths. */
export type AgentSessionPendingProviderSwitchSummary = {
  agent: StructuredAgentId
  model?: string
  effort?: string
  fastMode?: string
  serviceTier?: string
  modelFabric?: ModelFabricSelectionRef | null
}

/** Structured metadata on an inline harness-switched status row in the journal and transcript. */
export type AgentSessionHarnessSwitchRow = {
  fromAgent: StructuredAgentId
  fromModel?: string
  toAgent: StructuredAgentId
  toModel?: string
  routingSource?: PelagoRoutingSource
  routingReason?: string
  tier?: PelagoRoutingTier
  handoffMode?: PelagoHandoffMode
  handoffMessageCount?: number
  handoffChars?: number
  handoffPreview?: string
  handoffModifiedFiles?: string[]
}

export type AgentSessionProviderSwitchFields = {
  /** Staged target harness while the current harness finishes a running turn. */
  pendingProviderSwitch?: AgentSessionPendingProviderSwitch
  /** Pending conversation context handoff after switching harnesses with prior history. */
  providerHandoff?: AgentSessionProviderHandoff
  /** LRU-4 pool of prior provider native handles for cache-preserving Tier 1 Delta Resume. */
  providerHandlePool?: AgentSessionPooledProviderHandle[]
  /** Journal cursor at the most recent provider switch commit; cards queued earlier drop stale options. */
  providerSwitchedAt?: AgentSessionJournalPosition
  /** Runtime fence stamped at the most recent provider switch commit; rejects stale pre-switch options. */
  providerSwitchedAtFence?: number
}

export type AgentSessionSwitchProviderResult = {
  agent: StructuredAgentId
  applied: 'immediate' | 'pending' | 'unchanged'
  options: Record<string, string>
}

function isProviderSwitchObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export function isAgentSessionOptions(value: unknown): value is Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const entries = Object.entries(value)
  return (
    entries.length <= MAX_OPTIONS_COUNT &&
    entries.every(
      ([k, v]) =>
        typeof k === 'string' &&
        k.length > 0 &&
        k.length <= MAX_OPTION_KEY_OR_VALUE &&
        typeof v === 'string' &&
        v.length > 0 &&
        v.length <= MAX_OPTION_KEY_OR_VALUE
    )
  )
}

const isOptionalText = (value: unknown, max: number): boolean =>
  value === undefined || (typeof value === 'string' && value.length > 0 && value.length <= max)

const isOptionalRouting = (obj: Record<string, unknown>): boolean =>
  (obj.routingSource === undefined || isPelagoRoutingSource(obj.routingSource)) &&
  isOptionalText(obj.routingReason, MAX_ROUTING_REASON_LENGTH) &&
  (obj.tier === undefined || isPelagoRoutingTier(obj.tier))

export function isAgentSessionPendingProviderSwitch(
  pending: unknown
): pending is AgentSessionPendingProviderSwitch {
  if (!isProviderSwitchObject(pending)) {
    return false
  }
  return (
    isStructuredAgentId(pending.provider) &&
    isAgentSessionAccountHome(pending.accountHome) &&
    isStructuredAgentId(pending.fromProvider) &&
    Number.isSafeInteger(pending.requestedAt) &&
    (pending.options === undefined || isAgentSessionOptions(pending.options)) &&
    (pending.modelFabric === undefined ||
      pending.modelFabric === null ||
      isValidModelFabricSelection(pending.modelFabric)) &&
    isOptionalText(pending.permissionMode, MAX_OPTION_KEY_OR_VALUE) &&
    (pending.resumePooledHandle === undefined || typeof pending.resumePooledHandle === 'boolean') &&
    (pending.replaceOptions === undefined || typeof pending.replaceOptions === 'boolean') &&
    isOptionalRouting(pending)
  )
}

export function isAgentSessionJournalPosition(
  position: unknown
): position is AgentSessionJournalPosition {
  if (!isProviderSwitchObject(position)) {
    return false
  }
  return (
    typeof position.epoch === 'string' &&
    position.epoch.length > 0 &&
    position.epoch.length <= MAX_DIVIDER_ID_LENGTH &&
    typeof position.sequence === 'number' &&
    Number.isSafeInteger(position.sequence) &&
    position.sequence >= 0
  )
}

/** True when a queued card was created before the most recent committed harness switch. */
export function queuedCardOptionsSupersededByProviderSwitch(
  queuedAt: AgentSessionJournalPosition | null | undefined,
  providerSwitchedAt: AgentSessionJournalPosition | undefined
): boolean {
  if (!providerSwitchedAt) {
    return false
  }
  if (!queuedAt) {
    return true
  }
  return (
    queuedAt.epoch !== providerSwitchedAt.epoch || queuedAt.sequence < providerSwitchedAt.sequence
  )
}

export function isAgentSessionProviderHandoff(
  handoff: unknown
): handoff is AgentSessionProviderHandoff {
  if (!isProviderSwitchObject(handoff)) {
    return false
  }
  return (
    isStructuredAgentId(handoff.fromProvider) &&
    isStructuredAgentId(handoff.toProvider) &&
    Number.isSafeInteger(handoff.switchedAt) &&
    handoff.contextRequired === true &&
    isOptionalText(handoff.dividerItemId, MAX_DIVIDER_ID_LENGTH) &&
    (handoff.previousHandleChain === undefined ||
      decodePersistedAgentSessionProviderHandleChain(handoff.previousHandleChain) !== null) &&
    (handoff.previousContextBoundary === undefined ||
      isAgentSessionProviderContextBoundary(handoff.previousContextBoundary)) &&
    (handoff.previousAccountHome === undefined ||
      isAgentSessionAccountHome(handoff.previousAccountHome)) &&
    isOptionalText(handoff.switchBoundaryOperationId, MAX_DIVIDER_ID_LENGTH) &&
    (handoff.mode === undefined || isPelagoHandoffMode(handoff.mode)) &&
    isOptionalText(handoff.fromModel, MAX_OPTION_KEY_OR_VALUE) &&
    (handoff.deltaAfterSequence === undefined ||
      (typeof handoff.deltaAfterSequence === 'number' &&
        Number.isSafeInteger(handoff.deltaAfterSequence) &&
        handoff.deltaAfterSequence >= 0)) &&
    isOptionalText(handoff.deltaFromHandleLinkId, MAX_DIVIDER_ID_LENGTH) &&
    isOptionalRouting(handoff)
  )
}

export function pendingProviderSwitchSummary(
  pending: AgentSessionPendingProviderSwitch | undefined
): AgentSessionPendingProviderSwitchSummary | undefined {
  if (!pending) {
    return undefined
  }
  return {
    agent: pending.provider,
    ...(pending.options?.model ? { model: pending.options.model } : {}),
    ...(pending.options?.effort ? { effort: pending.options.effort } : {}),
    ...(pending.options?.fastMode ? { fastMode: pending.options.fastMode } : {}),
    ...(pending.options?.serviceTier ? { serviceTier: pending.options.serviceTier } : {}),
    ...(pending.modelFabric !== undefined ? { modelFabric: pending.modelFabric } : {})
  }
}

export function agentSessionPendingProviderSwitchEqual(
  a: AgentSessionPendingProviderSwitchSummary | undefined,
  b: AgentSessionPendingProviderSwitchSummary | undefined
): boolean {
  if (a === b) {
    return true
  }
  if (!a || !b) {
    return false
  }
  return (
    a.agent === b.agent &&
    a.model === b.model &&
    a.effort === b.effort &&
    a.fastMode === b.fastMode &&
    a.serviceTier === b.serviceTier &&
    modelFabricSelectionsEqual(a.modelFabric, b.modelFabric)
  )
}

export function hasValidOptionalProviderSwitchFields(record: {
  pendingProviderSwitch?: unknown
  providerHandoff?: unknown
  providerHandlePool?: unknown
  providerSwitchedAt?: unknown
  providerSwitchedAtFence?: unknown
}): boolean {
  return (
    (record.pendingProviderSwitch === undefined ||
      isAgentSessionPendingProviderSwitch(record.pendingProviderSwitch)) &&
    (record.providerHandoff === undefined ||
      isAgentSessionProviderHandoff(record.providerHandoff)) &&
    (record.providerHandlePool === undefined ||
      isAgentSessionProviderHandlePool(record.providerHandlePool)) &&
    (record.providerSwitchedAt === undefined ||
      isAgentSessionJournalPosition(record.providerSwitchedAt)) &&
    (record.providerSwitchedAtFence === undefined ||
      (typeof record.providerSwitchedAtFence === 'number' &&
        Number.isSafeInteger(record.providerSwitchedAtFence) &&
        record.providerSwitchedAtFence > 0))
  )
}

const isOptionalCount = (v: unknown): boolean =>
  v === undefined || (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0)

export function isAgentSessionHarnessSwitchRow(row: unknown): row is AgentSessionHarnessSwitchRow {
  if (!isProviderSwitchObject(row)) {
    return false
  }
  return (
    isStructuredAgentId(row.fromAgent) &&
    isOptionalText(row.fromModel, MAX_OPTION_KEY_OR_VALUE) &&
    isStructuredAgentId(row.toAgent) &&
    isOptionalText(row.toModel, MAX_OPTION_KEY_OR_VALUE) &&
    isOptionalRouting(row) &&
    (row.handoffMode === undefined || isPelagoHandoffMode(row.handoffMode)) &&
    isOptionalCount(row.handoffMessageCount) &&
    isOptionalCount(row.handoffChars) &&
    isOptionalText(row.handoffPreview, MAX_HANDOFF_PREVIEW_LENGTH) &&
    (row.handoffModifiedFiles === undefined ||
      (Array.isArray(row.handoffModifiedFiles) &&
        row.handoffModifiedFiles.length <= MAX_HANDOFF_MODIFIED_FILES &&
        row.handoffModifiedFiles.every(
          (f) => typeof f === 'string' && f.length > 0 && f.length <= 240
        )))
  )
}
