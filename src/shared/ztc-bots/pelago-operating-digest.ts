// Zero-token pure operating digest aggregator (24h morning briefing / 7d weekly review) from real host snapshots.
import { sliceAtCodeUnitLimit } from '../text/surrogate-safe-text-slice'
import type { ZtcCardBlock, ZtcCardStatus } from '../ztc-cards/ztc-card-types'
import type { ZtcEventEnvelope, ZtcEventRule } from '../ztc-events/ztc-event-types'
import {
  PELAGO_ACTIVE_DELEGATION_STATUSES,
  type PelagoDelegationRecord
} from './pelago-delegation-contract'
import type { PelagoModelFinopsSummary } from './pelago-model-finops-types'
import {
  DEFAULT_PELAGO_DIGEST_LABELS,
  buildDigestCardBlocks,
  clipNonEmpty,
  formatDigestFinopsCostLine,
  formatDigestSummaryMarkdown,
  formatDigestUtcStamp,
  type PelagoDigestLabels
} from './pelago-operating-digest-format'

export type { PelagoDigestLabels } from './pelago-operating-digest-format'

export type PelagoDigestPeriod = 'daily' | 'weekly'

export const PELAGO_DIGEST_CARD_IDS: Record<PelagoDigestPeriod, string> = {
  daily: 'pelago-digest-daily',
  weekly: 'pelago-digest-weekly'
}

export const PELAGO_DIGEST_WINDOW_MS: Record<PelagoDigestPeriod, number> = {
  daily: 24 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000
}

export function isPelagoDigestCardId(cardId: string): PelagoDigestPeriod | null {
  if (cardId === PELAGO_DIGEST_CARD_IDS.daily) {
    return 'daily'
  }
  if (cardId === PELAGO_DIGEST_CARD_IDS.weekly) {
    return 'weekly'
  }
  return null
}

export type PelagoDigestBotSnapshot = {
  id: string
  name: string
  paused: boolean
}

export type PelagoOperatingDigestInput = {
  period: PelagoDigestPeriod
  now: number
  pinned?: boolean
  /** Omit `span` on regeneration so user-customized card width (`1 | 2 | 'full'`) is preserved. */
  preserveSpan?: boolean
  /** Set true when the host event log query hit its page cap (e.g. 200 rows) inside the window. */
  eventsTruncated?: boolean
  eventFetchLimit?: number
  bots: readonly PelagoDigestBotSnapshot[]
  delegations: readonly Pick<
    PelagoDelegationRecord,
    'delegationId' | 'status' | 'createdAt' | 'updatedAt' | 'settledAt'
  >[]
  pendingProposalCount: number
  events: readonly Pick<
    ZtcEventEnvelope,
    'eventId' | 'type' | 'occurredAt' | 'subject' | 'result'
  >[]
  rules: readonly Pick<ZtcEventRule, 'enabled' | 'circuitBroken'>[]
  finops?: PelagoModelFinopsSummary | null
  aiNarrative?: string | null
  modeTag?: 'ai-briefing' | 'zero-token'
  subtitleModeLabel?: string | null
  fallbackNote?: string | null
  labels?: Partial<PelagoDigestLabels>
}

export type PelagoOperatingDigestStats = {
  windowStart: number
  windowEnd: number
  totalBots: number
  activeBots: number
  pausedBots: number
  completedDelegations: number
  failedDelegations: number
  activeDelegations: number
  stalledDelegations: number
  pendingProposals: number
  totalEvents: number
  failureEvents: number
  activeRules: number
  circuitBrokenRules: number
  finopsCalls: number
  finopsMeasuredUsd: number
  finopsEstimatedUsd: number
  finopsQuotaUnits: number
  finopsFailovers: number
}

export type PelagoDigestUpsertPayload = {
  cardId: string
  shared: true
  title: string
  subtitle: string
  status: ZtcCardStatus
  span?: 2
  tags: string[]
  pinned?: boolean
  blocks: ZtcCardBlock[]
}

export type PelagoOperatingDigestResult = {
  hasActivity: boolean
  stats: PelagoOperatingDigestStats
  cardPayload: PelagoDigestUpsertPayload
  summaryText: string
}

const ACTIVE_SET = new Set<string>(PELAGO_ACTIVE_DELEGATION_STATUSES)
const FAILURE_EVENT_TYPES = new Set<string>([
  'delegation.escalated',
  'delegation.stalled',
  'delegation.rejected'
])

function isFailureEvent(event: Pick<ZtcEventEnvelope, 'type' | 'result'>): boolean {
  if (event.type.endsWith('.failed') || FAILURE_EVENT_TYPES.has(event.type)) {
    return true
  }
  if (event.result.ok === false) {
    return true
  }
  return typeof event.result.error === 'string' && event.result.error.trim().length > 0
}

function inWindow(ts: number | null | undefined, start: number, end: number): boolean {
  return typeof ts === 'number' && Number.isFinite(ts) && ts >= start && ts <= end
}

export function buildPelagoOperatingDigest(
  input: PelagoOperatingDigestInput
): PelagoOperatingDigestResult {
  const labels: PelagoDigestLabels = {
    ...DEFAULT_PELAGO_DIGEST_LABELS,
    ...input.labels,
    tierLabel: { ...DEFAULT_PELAGO_DIGEST_LABELS.tierLabel, ...input.labels?.tierLabel }
  }
  const now = Number.isFinite(input.now) ? Math.floor(input.now) : Date.now()
  const windowStart = now - PELAGO_DIGEST_WINDOW_MS[input.period]

  const totalBots = input.bots.length
  const pausedBots = input.bots.filter((bot) => bot.paused).length
  const activeBots = totalBots - pausedBots

  let completedDelegations = 0
  let failedDelegations = 0
  let activeDelegations = 0
  let stalledDelegations = 0
  for (const delegation of input.delegations) {
    if (ACTIVE_SET.has(delegation.status) || delegation.status === 'submitted') {
      activeDelegations += 1
    } else if (delegation.status === 'stalled') {
      stalledDelegations += 1
      activeDelegations += 1
    } else if (
      delegation.status === 'accepted' &&
      inWindow(delegation.settledAt ?? delegation.updatedAt, windowStart, now)
    ) {
      completedDelegations += 1
    } else if (
      (delegation.status === 'failed' || delegation.status === 'escalated') &&
      inWindow(delegation.settledAt ?? delegation.updatedAt, windowStart, now)
    ) {
      failedDelegations += 1
    }
  }

  const windowEvents = input.events.filter((event) => inWindow(event.occurredAt, windowStart, now))
  const failureList = windowEvents
    .filter(isFailureEvent)
    .toSorted((a, b) =>
      b.occurredAt !== a.occurredAt
        ? b.occurredAt - a.occurredAt
        : a.eventId < b.eventId
          ? -1
          : a.eventId > b.eventId
            ? 1
            : 0
    )

  const activeRules = input.rules.filter((rule) => rule.enabled && !rule.circuitBroken).length
  const circuitBrokenRules = input.rules.filter((rule) => rule.circuitBroken).length
  const pendingProposals = Math.max(0, Math.floor(input.pendingProposalCount))
  const finops = input.finops ?? null
  const finopsCalls = finops?.totalCalls ?? 0
  const costLine = finops && finopsCalls > 0 ? formatDigestFinopsCostLine(finops, labels) : ''

  const stats: PelagoOperatingDigestStats = {
    windowStart,
    windowEnd: now,
    totalBots,
    activeBots,
    pausedBots,
    completedDelegations,
    failedDelegations,
    activeDelegations,
    stalledDelegations,
    pendingProposals,
    totalEvents: windowEvents.length,
    failureEvents: failureList.length,
    activeRules,
    circuitBrokenRules,
    finopsCalls,
    finopsMeasuredUsd: finops?.measuredCostUsd ?? 0,
    finopsEstimatedUsd: finops?.estimatedCostUsd ?? 0,
    finopsQuotaUnits: finops?.totalQuotaUnits ?? 0,
    finopsFailovers: finops?.failoverCalls ?? 0
  }

  const hasActivity =
    completedDelegations > 0 ||
    failedDelegations > 0 ||
    activeDelegations > 0 ||
    pendingProposals > 0 ||
    windowEvents.length > 0 ||
    finopsCalls > 0

  const status: ZtcCardStatus = !hasActivity
    ? 'neutral'
    : circuitBrokenRules > 0 || failedDelegations > 0
      ? 'error'
      : pendingProposals > 0 || stalledDelegations > 0 || failureList.length > 0
        ? 'warn'
        : 'ok'

  const windowLabel = input.period === 'daily' ? labels.dailyWindow : labels.weeklyWindow
  const fallbackTitle =
    input.period === 'daily'
      ? DEFAULT_PELAGO_DIGEST_LABELS.dailyTitle
      : DEFAULT_PELAGO_DIGEST_LABELS.weeklyTitle
  const title = clipNonEmpty(
    input.period === 'daily' ? labels.dailyTitle : labels.weeklyTitle,
    160,
    fallbackTitle
  )
  const subtitlePrefix = input.subtitleModeLabel?.trim() || labels.subtitlePrefix
  const subtitle = sliceAtCodeUnitLimit(
    `${windowLabel} · ${subtitlePrefix} ${formatDigestUtcStamp(now)}`,
    240
  )

  const eventFetchLimit = input.eventFetchLimit ?? 200
  const eventsTruncated = Boolean(input.eventsTruncated && windowEvents.length >= eventFetchLimit)
  const sharedSummaryParams = {
    hasActivity,
    eventsTruncated,
    eventFetchLimit,
    activeBots,
    totalBots,
    pausedBots,
    completedDelegations,
    failedDelegations,
    activeDelegations,
    stalledDelegations,
    pendingProposals,
    totalEvents: windowEvents.length,
    failures: failureList,
    totalRules: input.rules.length,
    activeRules,
    circuitBrokenRules,
    finops,
    costLine,
    aiNarrative: input.aiNarrative ?? null,
    fallbackNote: input.fallbackNote ?? null,
    labels
  }
  const blocks = buildDigestCardBlocks(sharedSummaryParams)
  const tags = input.modeTag ? ['digest', input.period, input.modeTag] : ['digest', input.period]

  return {
    hasActivity,
    stats,
    cardPayload: {
      cardId: PELAGO_DIGEST_CARD_IDS[input.period],
      shared: true,
      title,
      subtitle,
      status,
      ...(input.preserveSpan ? {} : { span: 2 as const }),
      tags,
      ...(input.pinned !== undefined ? { pinned: input.pinned } : {}),
      blocks
    },
    summaryText: formatDigestSummaryMarkdown({
      ...sharedSummaryParams,
      title,
      windowLabel
    })
  }
}
