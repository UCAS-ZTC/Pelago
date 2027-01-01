// Shared types, local-time formatter, and deliverable/dedup helpers for Home "Yesterday to Today".
import type { Translate } from '@/i18n/use-translate'
import { basenameOfFilePath } from '@/lib/safe-deliverable-file-open'
import type {
  UnifiedRunDeliverable,
  UnifiedRunItem
} from '../../../../shared/automations/unified-run-history'
import { formatBriefingLocalDayKey } from '../../../../shared/ztc-bots/pelago-briefing-dates'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoVerifiedArtifactSummary } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'
import {
  deliverableFilesOf,
  parseDelegationUiDeliverables
} from '../pelago-org/pelago-delegation-deliverables-parser'

export type BriefingRecentDeliverable = {
  name: string
  path?: string
  artifactId?: string
  /** Total distinct files produced in this task or conversation turn (>= 1). */
  fileCount?: number
}

export type BriefingRecentResultRow = {
  /** So many runs of this schedule in a row went well; they stand as one. */
  fineRuns?: number
  id: string
  source: 'unified_run' | 'artifact' | 'daily_briefing' | 'delegation_fallback'
  title: string
  who: string
  occurredAt: number
  timeText: string
  /** `review`: handed in, waiting for the owner to accept it. */
  outcome: 'done' | 'failed' | 'review'
  deliverable: BriefingRecentDeliverable | null
  unifiedRun?: UnifiedRunItem
  artifact?: PelagoVerifiedArtifactSummary
  briefingCard?: ZtcCardRecord
  delegation?: PelagoDelegationRecord
}

export function normalizeFilePathKey(filePath: string): string {
  return filePath.trim().replace(/\\/g, '/').toLowerCase()
}

function formatClockHHmm(epochMs: number, timeZone?: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      ...(timeZone ? { timeZone } : {})
    }).formatToParts(new Date(epochMs))
    const hh = parts.find((p) => p.type === 'hour')?.value ?? '00'
    const mm = parts.find((p) => p.type === 'minute')?.value ?? '00'
    return `${hh === '24' ? '00' : hh}:${mm}`
  } catch {
    const d = new Date(epochMs)
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }
}

export function formatRecentResultTime({
  occurredAt,
  todayDayKey,
  yesterdayDayKey,
  timeZone,
  t
}: {
  occurredAt: number
  todayDayKey: string
  yesterdayDayKey: string
  timeZone?: string
  t: Translate
}): string {
  const dayKey = formatBriefingLocalDayKey(occurredAt, timeZone)
  const hhmm = formatClockHHmm(occurredAt, timeZone)
  if (dayKey === todayDayKey) {
    return t('pelago.briefing.results.timeToday', 'Today {{time}}', { time: hhmm })
  }
  if (dayKey === yesterdayDayKey) {
    return t('pelago.briefing.results.timeYesterday', 'Yesterday {{time}}', { time: hhmm })
  }
  return `${dayKey.slice(5)} ${hhmm}`
}

export function pickPrimaryDeliverable(
  deliverables: readonly UnifiedRunDeliverable[],
  linkedDelegation: PelagoDelegationRecord | undefined
): BriefingRecentDeliverable | null {
  const usable = deliverables.filter((item) => Boolean(item.path || item.artifactId))
  if (usable.length > 0) {
    const first = usable[0]!
    const distinctKeys = new Set(
      usable.map((d) =>
        d.path ? normalizeFilePathKey(d.path) : `art:${d.artifactId ?? d.name}`
      )
    )
    return {
      name: first.name || (first.path ? basenameOfFilePath(first.path) : ''),
      ...(first.path ? { path: first.path } : {}),
      ...(first.artifactId ? { artifactId: first.artifactId } : {}),
      ...(distinctKeys.size > 1 ? { fileCount: distinctKeys.size } : {})
    }
  }
  if (linkedDelegation) {
    const parsed = parseDelegationUiDeliverables(linkedDelegation.resultJson)
    const files = deliverableFilesOf(parsed)
    if (files.length > 0) {
      const filePath = files[0]!
      const distinctFiles = new Set(files.map(normalizeFilePathKey))
      return {
        name: basenameOfFilePath(filePath),
        path: filePath,
        ...(parsed.artifactIds[0] ? { artifactId: parsed.artifactIds[0] } : {}),
        ...(distinctFiles.size > 1 ? { fileCount: distinctFiles.size } : {})
      }
    }
    if (parsed.artifactIds.length > 0) {
      return {
        name: linkedDelegation.title,
        artifactId: parsed.artifactIds[0],
        ...(parsed.artifactIds.length > 1 ? { fileCount: parsed.artifactIds.length } : {})
      }
    }
  }
  return null
}

/** Null for runs that are no news on Home. */
export function recentRunOutcome(run: UnifiedRunItem): BriefingRecentResultRow['outcome'] | null {
  if (run.outcome === 'done' || run.outcome === 'failed') {
    return run.outcome
  }
  return run.outcome === 'needs_owner' && run.kind === 'delegation' ? 'review' : null
}

export function looksLikeDailyBriefingRun(
  run: UnifiedRunItem,
  briefingCard: ZtcCardRecord | null
): boolean {
  if (!briefingCard || run.kind !== 'scheduled') {
    return false
  }
  const nearCard = Math.abs(run.occurredAt - briefingCard.updatedAt) <= 3 * 60_000
  if (!nearCard) {
    return false
  }
  const titleNorm = `${run.title} ${run.sourceName ?? ''}`.toLowerCase()
  const cardNorm = briefingCard.title.toLowerCase()
  return (
    titleNorm.includes(cardNorm) ||
    titleNorm.includes('daily briefing') ||
    titleNorm.includes('daily digest') ||
    titleNorm.includes('\u6bcf\u65e5\u7b80\u62a5') ||
    titleNorm.includes('\u6bcf\u65e5\u7c21\u5831')
  )
}
