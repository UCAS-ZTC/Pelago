// Pure merger & honest counter for the Home "Yesterday to Today" results card.
import type { Translate } from '@/i18n/use-translate'
import type {
  BriefingRecentStandaloneArtifact,
  UnifiedRunItem,
  UnifiedRunRangeSummary
} from '../../../../shared/automations/unified-run-history'
import { formatBriefingLocalDayKey } from '../../../../shared/ztc-bots/pelago-briefing-dates'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import { PELAGO_DIGEST_CARD_IDS } from '../../../../shared/ztc-bots/pelago-operating-digest'
import type { PelagoVerifiedArtifactSummary } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  ZTC_CARD_SHARED_OWNER_ID,
  type ZtcCardRecord
} from '../../../../shared/ztc-cards/ztc-card-types'
import {
  buildFallbackArtifactRows,
  buildServerStandaloneArtifactRows
} from './pelago-briefing-recent-results-artifacts'
import {
  formatRecentResultTime,
  looksLikeDailyBriefingRun,
  normalizeFilePathKey,
  pickPrimaryDeliverable,
  recentRunOutcome,
  type BriefingRecentResultRow
} from './pelago-briefing-recent-results-helpers'
import { joinRepeatedRuns } from './pelago-briefing-repeated-runs'

export {
  formatRecentResultTime,
  type BriefingRecentDeliverable,
  type BriefingRecentResultRow
} from './pelago-briefing-recent-results-helpers'

export function buildBriefingRecentResults({
  unifiedRuns,
  standaloneArtifacts = null,
  serverCounts = null,
  artifacts = [],
  cards,
  delegations = [],
  useDelegationFallback = false,
  rangeSummary = null,
  hasSourceError = false,
  artifactsHitLimit = false,
  yesterdayStartMs,
  todayStartMs,
  nowMs,
  botNameById,
  chiefName,
  timeZone,
  t
}: {
  unifiedRuns: readonly UnifiedRunItem[]
  standaloneArtifacts?: readonly BriefingRecentStandaloneArtifact[] | null
  serverCounts?: { doneCount: number; failedCount: number; countsExact: boolean } | null
  artifacts?: readonly PelagoVerifiedArtifactSummary[]
  cards: readonly ZtcCardRecord[]
  delegations?: readonly PelagoDelegationRecord[]
  useDelegationFallback?: boolean
  rangeSummary?: UnifiedRunRangeSummary | null
  hasSourceError?: boolean
  artifactsHitLimit?: boolean
  yesterdayStartMs: number
  todayStartMs: number
  nowMs: number
  botNameById: ReadonlyMap<string, string>
  chiefName?: string | null
  timeZone?: string
  t: Translate
}): {
  rows: BriefingRecentResultRow[]
  doneCount: number
  failedCount: number
  countsExact: boolean
  truncated: boolean
} {
  const todayDayKey = formatBriefingLocalDayKey(todayStartMs, timeZone)
  const yesterdayDayKey = formatBriefingLocalDayKey(yesterdayStartMs, timeZone)
  const inRange = (ts: number): boolean =>
    Number.isFinite(ts) && ts >= yesterdayStartMs && ts <= nowMs + 60_000
  const formatTime = (occurredAt: number) =>
    formatRecentResultTime({ occurredAt, todayDayKey, yesterdayDayKey, timeZone, t })

  const delegationById = new Map(delegations.map((d) => [d.delegationId, d]))
  const dailyBriefingCard =
    cards.find(
      (c) =>
        c.cardId === PELAGO_DIGEST_CARD_IDS.daily &&
        c.ownerBotId === ZTC_CARD_SHARED_OWNER_ID &&
        inRange(c.updatedAt)
    ) ?? null

  const seenRunIds = new Set<string>()
  const seenDelegationIds = new Set<string>()
  const seenSessionIds = new Set<string>()
  const seenArtifactIds = new Set<string>()
  const seenPaths = new Set<string>()
  const rows: BriefingRecentResultRow[] = []
  let briefingDeduplicatedFromRun = false
  let fallbackDone = 0
  let fallbackFailed = 0

  for (const run of unifiedRuns) {
    const outcome = recentRunOutcome(run)
    if (!outcome || !inRange(run.occurredAt)) {
      continue
    }
    if (seenRunIds.has(run.id)) {
      continue
    }
    if (run.outcome === 'done' && looksLikeDailyBriefingRun(run, dailyBriefingCard)) {
      briefingDeduplicatedFromRun = true
      seenRunIds.add(run.id)
      continue
    }
    seenRunIds.add(run.id)
    const linkedDelegation =
      run.openTarget.kind === 'delegation'
        ? delegationById.get(run.openTarget.delegationId)
        : undefined
    if (run.openTarget.kind === 'delegation') {
      seenDelegationIds.add(run.openTarget.delegationId)
      if (run.openTarget.sessionId) {
        seenSessionIds.add(run.openTarget.sessionId)
      }
    } else if (run.openTarget.kind === 'automation_run' && run.openTarget.chatSessionId) {
      seenSessionIds.add(run.openTarget.chatSessionId)
    } else if (run.openTarget.kind === 'event_dispatch' && run.openTarget.sessionId) {
      seenSessionIds.add(run.openTarget.sessionId)
    }
    const deliverable = pickPrimaryDeliverable(run.deliverables, linkedDelegation)
    for (const d of run.deliverables) {
      if (d.artifactId) {
        seenArtifactIds.add(d.artifactId)
      }
      if (d.path) {
        seenPaths.add(normalizeFilePathKey(d.path))
      }
    }
    if (deliverable?.artifactId) {
      seenArtifactIds.add(deliverable.artifactId)
    }
    if (deliverable?.path) {
      seenPaths.add(normalizeFilePathKey(deliverable.path))
    }
    const who =
      run.botName ||
      (run.botId ? botNameById.get(run.botId) : null) ||
      t('pelago.briefing.results.systemActor', 'Pelago')
    rows.push({
      id: `run:${run.id}`,
      source: 'unified_run',
      title: run.title,
      who,
      occurredAt: run.occurredAt,
      timeText: formatTime(run.occurredAt),
      outcome,
      deliverable,
      unifiedRun: run,
      ...(linkedDelegation ? { delegation: linkedDelegation } : {})
    })
    if (outcome === 'done') {
      fallbackDone += 1
    } else if (outcome === 'failed') {
      fallbackFailed += 1
    }
  }

  if (useDelegationFallback) {
    for (const del of delegations) {
      const outcome: 'done' | 'failed' | null =
        del.status === 'accepted'
          ? 'done'
          : del.status === 'failed' || (del.status === 'rejected' && del.settledAt !== null)
            ? 'failed'
            : null
      const ts = del.settledAt ?? del.updatedAt
      if (!outcome || !inRange(ts) || seenDelegationIds.has(del.delegationId)) {
        continue
      }
      seenDelegationIds.add(del.delegationId)
      if (del.assigneeSessionId) {
        seenSessionIds.add(del.assigneeSessionId)
      }
      const deliverable = pickPrimaryDeliverable([], del)
      if (deliverable?.artifactId) {
        seenArtifactIds.add(deliverable.artifactId)
      }
      if (deliverable?.path) {
        seenPaths.add(normalizeFilePathKey(deliverable.path))
      }
      rows.push({
        id: `del:${del.delegationId}`,
        source: 'delegation_fallback',
        title: del.title,
        who: botNameById.get(del.assigneeBotId) ?? del.assigneeBotId,
        occurredAt: ts,
        timeText: formatTime(ts),
        outcome,
        deliverable,
        delegation: del
      })
      if (outcome === 'done') {
        fallbackDone += 1
      } else {
        fallbackFailed += 1
      }
    }
  }

  let extraDone = 0
  if (dailyBriefingCard) {
    rows.push({
      id: `briefing:${dailyBriefingCard.cardId}`,
      source: 'daily_briefing',
      title: dailyBriefingCard.title,
      who: chiefName || t('pelago.briefing.results.systemActor', 'Pelago'),
      occurredAt: dailyBriefingCard.updatedAt,
      timeText: formatTime(dailyBriefingCard.updatedAt),
      outcome: 'done',
      deliverable: null,
      briefingCard: dailyBriefingCard
    })
    if (!briefingDeduplicatedFromRun) {
      extraDone += 1
    }
  }

  let fallbackStandaloneGroupCount = 0
  if (standaloneArtifacts !== null) {
    rows.push(
      ...buildServerStandaloneArtifactRows({
        standaloneArtifacts,
        seenArtifactIds,
        inRange,
        formatTime,
        botNameById,
        t
      })
    )
  } else {
    const built = buildFallbackArtifactRows({
      artifacts,
      seenArtifactIds,
      seenDelegationIds,
      seenSessionIds,
      seenPaths,
      inRange,
      formatTime,
      botNameById,
      t
    })
    rows.push(...built.rows)
    fallbackStandaloneGroupCount = built.groupCount
    extraDone += built.groupCount
  }

  // What waits for the owner's word stays in sight, however much was finished since.
  const waits = (row: BriefingRecentResultRow): number => Number(row.outcome === 'review')
  rows.sort(
    (a, b) => waits(b) - waits(a) || b.occurredAt - a.occurredAt || a.id.localeCompare(b.id)
  )

  if (serverCounts) {
    return {
      rows: joinRepeatedRuns(rows),
      doneCount: serverCounts.doneCount + extraDone,
      failedCount: serverCounts.failedCount,
      countsExact: serverCounts.countsExact && !hasSourceError,
      truncated: !serverCounts.countsExact
    }
  }

  const baseDone = rangeSummary ? rangeSummary.done : fallbackDone
  const baseFailed = rangeSummary ? rangeSummary.failed : fallbackFailed
  const hasUncoveredRuns =
    rangeSummary !== null &&
    rangeSummary.done + rangeSummary.failed > unifiedRuns.length &&
    fallbackStandaloneGroupCount > 0
  const countsExact =
    !hasSourceError &&
    !useDelegationFallback &&
    !artifactsHitLimit &&
    !rangeSummary?.truncated &&
    !hasUncoveredRuns

  return {
    rows: joinRepeatedRuns(rows),
    doneCount: baseDone + extraDone,
    failedCount: baseFailed,
    countsExact,
    truncated: Boolean(rangeSummary?.truncated || artifactsHitLimit || hasUncoveredRuns)
  }
}
