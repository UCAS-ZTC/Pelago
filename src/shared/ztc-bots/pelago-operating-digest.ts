// Builds the daily and weekly briefing from what the host recorded, without a model.
import { sliceAtCodeUnitLimit } from '../text/surrogate-safe-text-slice'
import type { ZtcCardBlock, ZtcCardStatus } from '../ztc-cards/ztc-card-types'
import type { PelagoDelegationRecord } from './pelago-delegation-contract'
import { countDelegationsInProgress } from './pelago-delegation-in-progress'
import type { PelagoModelFinopsSummary } from './pelago-model-finops-types'
import {
  buildDigestCardBlocks,
  clipNonEmpty,
  formatDigestSummaryMarkdown
} from './pelago-operating-digest-format'
import {
  collectDigestProblems,
  isDigestFailure,
  type PelagoDigestEvent,
  type PelagoDigestProblem,
  type PelagoDigestRule
} from './pelago-operating-digest-problems'
import {
  DEFAULT_PELAGO_DIGEST_LABELS,
  formatDigestTime,
  type PelagoDigestLabels
} from './pelago-operating-digest-words'
import { delegationAsksOwner, isTroubleOpen } from './pelago-owner-attention'

export type { PelagoDigestProblem } from './pelago-operating-digest-problems'
export type { PelagoDigestLabels } from './pelago-operating-digest-words'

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

/** Counted in the whole table; the tasks handed to the briefing are only the newest ones. */
export type PelagoDigestOpenCounts = {
  inProgress: number
  stalled: number
  waitingForOwner: number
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
  delegations: readonly (Pick<
    PelagoDelegationRecord,
    'delegationId' | 'status' | 'createdAt' | 'updatedAt' | 'settledAt'
  > &
    Partial<Pick<PelagoDelegationRecord, 'title' | 'summary' | 'issuerBotId'>>)[]
  pendingProposalCount: number
  /** Absent: counted among the tasks handed in here. */
  openCounts?: PelagoDigestOpenCounts | null
  events: readonly PelagoDigestEvent[]
  rules: readonly PelagoDigestRule[]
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
  /** Everything that needs the owner, as Home counts it. */
  waitingForOwner: number
  totalEvents: number
  failureEvents: number
  /** Different things that went wrong, each counted once however often it failed. */
  problems: number
  /** Older events of the period were not looked at. */
  problemsMayBeMore: boolean
  activeRules: number
  circuitBrokenRules: number
  finopsCalls: number
  finopsMeasuredUsd: number
  finopsEstimatedUsd: number
  finopsQuotaUnits: number
  finopsFailovers: number
  finopsUnmeteredCalls: number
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
  problems: readonly PelagoDigestProblem[]
  cardPayload: PelagoDigestUpsertPayload
  summaryText: string
}

function inWindow(ts: number | null | undefined, start: number, end: number): boolean {
  return typeof ts === 'number' && Number.isFinite(ts) && ts >= start && ts <= end
}

export function buildPelagoOperatingDigest(
  input: PelagoOperatingDigestInput
): PelagoOperatingDigestResult {
  const labels: PelagoDigestLabels = {
    ...DEFAULT_PELAGO_DIGEST_LABELS,
    ...input.labels
  }
  const now = Number.isFinite(input.now) ? Math.floor(input.now) : Date.now()
  const windowStart = now - PELAGO_DIGEST_WINDOW_MS[input.period]

  const totalBots = input.bots.length
  const pausedBots = input.bots.filter((bot) => bot.paused).length
  const activeBots = totalBots - pausedBots

  let completedDelegations = 0
  let failedDelegations = 0
  for (const delegation of input.delegations) {
    if (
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

  const { openCounts } = input
  const activeDelegations = openCounts?.inProgress ?? countDelegationsInProgress(input.delegations)
  const stalledDelegations =
    openCounts?.stalled ?? input.delegations.filter((task) => task.status === 'stalled' && isTroubleOpen(task)).length

  const windowEvents = input.events.filter((event) => inWindow(event.occurredAt, windowStart, now))
  const problems = collectDigestProblems({
    events: windowEvents,
    rules: input.rules,
    bots: input.bots,
    delegations: input.delegations,
    labels
  })
  const eventFetchLimit = input.eventFetchLimit ?? 200

  const activeRules = input.rules.filter((rule) => rule.enabled && !rule.circuitBroken).length
  const circuitBrokenRules = input.rules.filter((rule) => rule.circuitBroken).length
  const waitingForOwner =
    openCounts?.waitingForOwner ??
    Math.max(0, Math.floor(input.pendingProposalCount)) +
      input.delegations.filter((task) => delegationAsksOwner(task, now)).length
  const finops = input.finops ?? null
  const finopsCalls = finops?.totalCalls ?? 0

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
    waitingForOwner,
    totalEvents: windowEvents.length,
    failureEvents: windowEvents.filter(isDigestFailure).length,
    problems: problems.length,
    problemsMayBeMore: Boolean(input.eventsTruncated && windowEvents.length >= eventFetchLimit),
    activeRules,
    circuitBrokenRules,
    finopsCalls,
    finopsMeasuredUsd: finops?.measuredCostUsd ?? 0,
    finopsEstimatedUsd: finops?.estimatedCostUsd ?? 0,
    finopsQuotaUnits: finops?.totalQuotaUnits ?? 0,
    finopsFailovers: finops?.failoverCalls ?? 0,
    finopsUnmeteredCalls: finops?.unmeteredCalls ?? 0
  }

  const hasActivity =
    completedDelegations > 0 ||
    failedDelegations > 0 ||
    activeDelegations > 0 ||
    stalledDelegations > 0 ||
    waitingForOwner > 0 ||
    windowEvents.length > 0 ||
    problems.length > 0 ||
    finopsCalls > 0

  const status: ZtcCardStatus = !hasActivity
    ? 'neutral'
    : circuitBrokenRules > 0 || failedDelegations > 0
      ? 'error'
      : waitingForOwner > 0 || stalledDelegations > 0 || problems.length > 0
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
  const writtenBy = input.subtitleModeLabel?.trim() || labels.countsOnly
  const subtitle = sliceAtCodeUnitLimit(
    `${windowLabel} \u00b7 ${writtenBy} \u00b7 ${formatDigestTime(now, labels)}`,
    240
  )

  const sharedSummaryParams = {
    hasActivity,
    eventFetchLimit,
    stats,
    problems,
    aiNarrative: input.aiNarrative ?? null,
    fallbackNote: input.fallbackNote ?? null,
    labels
  }
  const blocks = buildDigestCardBlocks(sharedSummaryParams)
  const tags = input.modeTag ? ['digest', input.period, input.modeTag] : ['digest', input.period]

  return {
    hasActivity,
    stats,
    problems,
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
