// Pure merger & deduplicator for the Home "Yesterday to Today" results card.
import type { Translate } from '@/i18n/use-translate'
import { basenameOfFilePath } from '@/lib/safe-deliverable-file-open'
import type {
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
  formatRecentResultTime,
  looksLikeDailyBriefingRun,
  normalizeFilePathKey,
  pickPrimaryDeliverable,
  type BriefingRecentDeliverable,
  type BriefingRecentResultRow
} from './pelago-briefing-recent-results-helpers'

export {
  formatRecentResultTime,
  type BriefingRecentDeliverable,
  type BriefingRecentResultRow
} from './pelago-briefing-recent-results-helpers'

export function buildBriefingRecentResults({
  unifiedRuns,
  artifacts,
  cards,
  delegations = [],
  useDelegationFallback = false,
  rangeSummary,
  yesterdayStartMs,
  todayStartMs,
  nowMs,
  botNameById,
  chiefName,
  timeZone,
  t
}: {
  unifiedRuns: readonly UnifiedRunItem[]
  artifacts: readonly PelagoVerifiedArtifactSummary[]
  cards: readonly ZtcCardRecord[]
  delegations?: readonly PelagoDelegationRecord[]
  /** Enabled only on older hosts where `automation.unifiedRuns.list` does not exist. */
  useDelegationFallback?: boolean
  rangeSummary: UnifiedRunRangeSummary | null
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
  const seenArtifactIds = new Set<string>()
  const seenPaths = new Set<string>()
  const rows: BriefingRecentResultRow[] = []
  let briefingDeduplicatedFromRun = false
  let fallbackDone = 0
  let fallbackFailed = 0

  for (const run of unifiedRuns) {
    if ((run.outcome !== 'done' && run.outcome !== 'failed') || !inRange(run.occurredAt)) {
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
      outcome: run.outcome,
      deliverable,
      unifiedRun: run,
      ...(linkedDelegation ? { delegation: linkedDelegation } : {})
    })
    if (run.outcome === 'done') {
      fallbackDone += 1
    } else {
      fallbackFailed += 1
    }
  }

  if (useDelegationFallback) {
    for (const del of delegations) {
      const outcome: 'done' | 'failed' | null =
        del.status === 'accepted'
          ? 'done'
          : del.status === 'failed' || del.status === 'escalated'
            ? 'failed'
            : null
      const ts = del.settledAt ?? del.updatedAt
      if (!outcome || !inRange(ts) || seenDelegationIds.has(del.delegationId)) {
        continue
      }
      seenDelegationIds.add(del.delegationId)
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

  for (const artifact of artifacts) {
    const ts = artifact.updatedAt || artifact.createdAt
    if (!inRange(ts) || seenArtifactIds.has(artifact.artifactId)) {
      continue
    }
    if (artifact.taskId && seenDelegationIds.has(artifact.taskId)) {
      continue
    }
    const normalizedLabels = artifact.sourceLabels.map(normalizeFilePathKey)
    if (normalizedLabels.some((lbl) => seenPaths.has(lbl))) {
      continue
    }
    seenArtifactIds.add(artifact.artifactId)
    for (const lbl of normalizedLabels) {
      if (lbl) {
        seenPaths.add(lbl)
      }
    }
    const primaryLabel = artifact.sourceLabels[0]
    const looksLikePath = Boolean(primaryLabel && (primaryLabel.includes('/') || primaryLabel.includes('\\')))
    const deliverable: BriefingRecentDeliverable = {
      name: primaryLabel ? (looksLikePath ? basenameOfFilePath(primaryLabel) : primaryLabel) : artifact.title,
      ...(looksLikePath && primaryLabel ? { path: primaryLabel } : {}),
      artifactId: artifact.artifactId
    }
    const who =
      (artifact.producerBotId ? botNameById.get(artifact.producerBotId) : null) ||
      artifact.producerBotId ||
      t('pelago.briefing.results.systemActor', 'Pelago')
    rows.push({
      id: `artifact:${artifact.artifactId}`,
      source: 'artifact',
      title: artifact.title,
      who,
      occurredAt: ts,
      timeText: formatTime(ts),
      outcome: 'done',
      deliverable,
      artifact
    })
    extraDone += 1
  }

  rows.sort((a, b) => b.occurredAt - a.occurredAt || a.id.localeCompare(b.id))
  const baseDone = rangeSummary ? rangeSummary.done : fallbackDone
  const baseFailed = rangeSummary ? rangeSummary.failed : fallbackFailed
  return {
    rows,
    doneCount: baseDone + extraDone,
    failedCount: baseFailed,
    truncated: Boolean(rangeSummary?.truncated)
  }
}
