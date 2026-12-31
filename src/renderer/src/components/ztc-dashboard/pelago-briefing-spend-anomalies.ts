// Pure grounded anomaly rules for the Home "Spend & Anomalies" card (max 2 items, never guesses task attribution).
import type { Translate } from '@/i18n/use-translate'
import type { UnifiedRunFailingSchedule } from '../../../../shared/automations/unified-run-history'
import type {
  PelagoBotBudgetStatus,
  PelagoModelDailySpendBucket
} from '../../../../shared/ztc-bots/pelago-model-finops-types'
import { formatFinopsUsd } from '../pelago-org/use-pelago-finops-preview'

/**
 * Threshold for flagging a daily spend spike (yesterday vs day before yesterday):
 * - Yesterday must cost at least $2.00 more than day-before-yesterday, AND
 * - If day-before-yesterday had spend (> $0), yesterday must be at least 1.5x higher;
 *   if day-before-yesterday was $0, yesterday must be at least $5.00.
 */
export const BRIEFING_SPEND_SPIKE_MIN_DIFF_USD = 2
export const BRIEFING_SPEND_SPIKE_RATIO = 1.5
export const BRIEFING_SPEND_SPIKE_ZERO_BASE_MIN_USD = 5
export const BRIEFING_MAX_ANOMALIES = 2

export type BriefingSpendAnomaly =
  | {
      id: string
      kind: 'failing_schedule'
      severity: 'danger'
      title: string
      meta: string
      actionLabel: string
      automationId: string
      runId: string
    }
  | {
      id: string
      kind: 'budget_alert'
      severity: 'danger' | 'warn'
      title: string
      meta: string
      actionLabel: string
    }
  | {
      id: string
      kind: 'spend_spike'
      severity: 'accent'
      title: string
      meta: string
      actionLabel: string
      diffUsd: number
    }

export function spendBucketUsd(bucket: PelagoModelDailySpendBucket | undefined): number {
  if (!bucket) {
    return 0
  }
  return Math.max(0, bucket.measuredCostUsd + bucket.estimatedCostUsd)
}

export function roundSpendUsd(value: number): number {
  return Math.round(value * 10_000) / 10_000
}

function buildBudgetAnomaly(
  alerts: readonly PelagoBotBudgetStatus[],
  t: Translate
): BriefingSpendAnomaly | null {
  const sorted = [...alerts].sort((a, b) => {
    const rank = (lvl: PelagoBotBudgetStatus['level']) => (lvl === 'hard_locked' ? 0 : 1)
    return rank(a.level) - rank(b.level) || b.dailyUsd - a.dailyUsd
  })
  const top = sorted[0]
  if (!top) {
    return null
  }
  const reached = top.level === 'hard_locked' || top.hardLocked
  const scopeName = top.botName || top.botId
  const pct =
    top.dailyHardUsd && top.dailyHardUsd > 0
      ? Math.round((top.dailyUsd / top.dailyHardUsd) * 100)
      : top.weeklyHardUsd && top.weeklyHardUsd > 0
        ? Math.round((top.weeklyUsd / top.weeklyHardUsd) * 100)
        : null
  return {
    id: `budget:${top.botId}:${top.level}`,
    kind: 'budget_alert',
    severity: reached ? 'danger' : 'warn',
    title: reached
      ? t('pelago.briefing.spend.anomaly.budgetReached', '{{name}} reached its budget limit', {
          name: scopeName
        })
      : t('pelago.briefing.spend.anomaly.budgetNear', '{{name}} is close to its budget limit', {
          name: scopeName
        }),
    meta:
      pct !== null
        ? t('pelago.briefing.spend.anomaly.budgetUsedPct', '{{pct}}% of budget used', { pct })
        : t(
            'pelago.briefing.spend.anomaly.budgetCheck',
            'Review budget settings in Model Routing Center'
          ),
    actionLabel: t('pelago.briefing.spend.anomaly.openModels', 'Model Routing Center')
  }
}

export function buildBriefingSpendAnomalies({
  days,
  todayWeekdayIndex,
  failingSchedules,
  budgetAlerts,
  t
}: {
  days: readonly PelagoModelDailySpendBucket[]
  todayWeekdayIndex: number
  failingSchedules: readonly UnifiedRunFailingSchedule[]
  budgetAlerts: readonly PelagoBotBudgetStatus[]
  t: Translate
}): BriefingSpendAnomaly[] {
  const out: BriefingSpendAnomaly[] = []

  const topFailing = failingSchedules[0]
  if (topFailing && topFailing.consecutiveFailures >= 2) {
    out.push({
      id: `fail-schedule:${topFailing.automationId}`,
      kind: 'failing_schedule',
      severity: 'danger',
      title: t(
        'pelago.briefing.spend.anomaly.scheduleFailed',
        '{{name}} failed {{count}} times in a row',
        { name: topFailing.automationName, count: topFailing.consecutiveFailures }
      ),
      meta: topFailing.botName
        ? t('pelago.briefing.spend.anomaly.scheduleMetaWithBot', 'Scheduled task · {{bot}}', {
            bot: topFailing.botName
          })
        : t('pelago.briefing.spend.anomaly.scheduleMeta', 'Scheduled task'),
      actionLabel: t('pelago.briefing.spend.anomaly.viewTask', 'View task'),
      automationId: topFailing.automationId,
      runId: topFailing.latestRunId
    })
  }

  const budgetAnomaly = buildBudgetAnomaly(budgetAlerts, t)
  if (budgetAnomaly && out.length < BRIEFING_MAX_ANOMALIES) {
    out.push(budgetAnomaly)
  }

  // Yesterday vs day before yesterday across the 14-day Mon-Sun window (works on Mondays too).
  const todayIdx = 7 + todayWeekdayIndex
  if (out.length < BRIEFING_MAX_ANOMALIES && days.length >= 14 && todayIdx >= 2) {
    const yesterdayUsd = spendBucketUsd(days[todayIdx - 1])
    const dayBeforeUsd = spendBucketUsd(days[todayIdx - 2])
    const diffUsd = roundSpendUsd(yesterdayUsd - dayBeforeUsd)
    const isSpike =
      diffUsd >= BRIEFING_SPEND_SPIKE_MIN_DIFF_USD &&
      (dayBeforeUsd > 0
        ? yesterdayUsd >= dayBeforeUsd * BRIEFING_SPEND_SPIKE_RATIO
        : yesterdayUsd >= BRIEFING_SPEND_SPIKE_ZERO_BASE_MIN_USD)
    if (isSpike) {
      out.push({
        id: `spend-spike:${days[todayIdx - 1]?.dayKey ?? 'yesterday'}`,
        kind: 'spend_spike',
        severity: 'accent',
        title: t(
          'pelago.briefing.spend.anomaly.spendSpike',
          'Yesterday cost {{diff}} more than the day before',
          { diff: formatFinopsUsd(diffUsd) }
        ),
        meta: t(
          'pelago.briefing.spend.anomaly.spendSpikeHonest',
          'Daily totals only — cannot tell which task caused it.'
        ),
        actionLabel: t('pelago.briefing.spend.anomaly.yesterdayTasks', 'Yesterday’s tasks'),
        diffUsd
      })
    }
  }

  return out.slice(0, BRIEFING_MAX_ANOMALIES)
}
