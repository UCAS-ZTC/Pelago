// Pure spend totals, Mon-Sun comparison chart series, and daily breakdown model for Home Spend & Anomalies.
import type { Translate } from '@/i18n/use-translate'
import type { UnifiedRunFailingSchedule } from '../../../../shared/automations/unified-run-history'
import type {
  PelagoModelDailySpendBucket,
  PelagoModelFinopsDailySummary,
  PelagoModelFinopsSummary
} from '../../../../shared/ztc-bots/pelago-model-finops-types'
import type { ZtcChartSeries } from '../../../../shared/ztc-cards/ztc-card-types'
import {
  buildBriefingSpendAnomalies,
  roundSpendUsd,
  spendBucketUsd,
  type BriefingSpendAnomaly
} from './pelago-briefing-spend-anomalies'

export {
  BRIEFING_MAX_ANOMALIES,
  BRIEFING_SPEND_SPIKE_MIN_DIFF_USD,
  BRIEFING_SPEND_SPIKE_RATIO,
  BRIEFING_SPEND_SPIKE_ZERO_BASE_MIN_USD,
  buildBriefingSpendAnomalies,
  type BriefingSpendAnomaly
} from './pelago-briefing-spend-anomalies'

export type BriefingDailyBreakdownRow = {
  dayKey: string
  dayLabel: string
  isToday: boolean
  isFuture: boolean
  lastWeekUsd: number
  lastWeekSubscriptionOnly: boolean
  thisWeekUsd: number | null
  thisWeekSubscriptionOnly: boolean
  thisWeekUnmeteredCalls: number
  thisWeekUnpricedCalls: number
  thisWeekCalls: number
}

export type BriefingSpendViewModel = {
  mode: 'daily' | 'legacy_fallback'
  hasAnyUsage: boolean
  /** True when the entire displayed period only has subscription calls and zero priced/local-free USD spend. */
  subscriptionOnly: boolean
  /** True when Today specifically only had subscription calls (zero metered, estimated, or local-free calls). */
  todaySubscriptionOnly: boolean
  todayUsd: number
  thisWeekUsd: number
  lastWeekSameElapsedUsd: number
  deltaUsd: number
  thisWeekUnmeteredCalls: number
  thisWeekUnpricedCalls: number
  thisWeekEstimatedUsd: number
  thisWeekMeasuredUsd: number
  thisWeekTotalCalls: number
  allEstimated: boolean
  todayLabel: string
  chartSeries: ZtcChartSeries[]
  dailyRows: BriefingDailyBreakdownRow[]
  anomalies: BriefingSpendAnomaly[]
}

const WEEKDAY_KEYS = [
  ['pelago.briefing.spend.day.mon', 'Mon'],
  ['pelago.briefing.spend.day.tue', 'Tue'],
  ['pelago.briefing.spend.day.wed', 'Wed'],
  ['pelago.briefing.spend.day.thu', 'Thu'],
  ['pelago.briefing.spend.day.fri', 'Fri'],
  ['pelago.briefing.spend.day.sat', 'Sat'],
  ['pelago.briefing.spend.day.sun', 'Sun']
] as const

/** True when a day had subscription usage and zero metered/estimated/local-free usage, so it renders "—" instead of $0.00. */
export function isSubscriptionOnlySpendBucket(
  bucket: PelagoModelDailySpendBucket | undefined
): boolean {
  if (!bucket || bucket.unmeteredCalls <= 0) {
    return false
  }
  return (
    spendBucketUsd(bucket) === 0 &&
    bucket.measuredCalls === 0 &&
    bucket.estimatedCalls === 0 &&
    bucket.localFreeCalls === 0
  )
}

export function buildBriefingSpendViewModel({
  dailyData,
  fallbackSummary,
  todayWeekdayIndex,
  failingSchedules,
  t
}: {
  dailyData: PelagoModelFinopsDailySummary | null
  fallbackSummary: PelagoModelFinopsSummary | null
  todayWeekdayIndex: number
  failingSchedules: readonly UnifiedRunFailingSchedule[]
  t: Translate
}): BriefingSpendViewModel {
  const todayWord = t('pelago.briefing.spend.today', 'Today')
  const dayLabels = WEEKDAY_KEYS.map(([key, fallback], idx) =>
    idx === todayWeekdayIndex ? todayWord : t(key, fallback)
  )

  if (dailyData && dailyData.days.length >= 14) {
    const days = dailyData.days
    const todayBucket = days[7 + todayWeekdayIndex]
    const todayUsd = roundSpendUsd(spendBucketUsd(todayBucket))
    const todaySubscriptionOnly = isSubscriptionOnlySpendBucket(todayBucket)

    let thisWeekUsd = 0
    let lastWeekSameElapsedUsd = 0
    let thisWeekUnmeteredCalls = 0
    let thisWeekUnpricedCalls = 0
    let thisWeekEstimatedUsd = 0
    let thisWeekMeasuredUsd = 0
    let thisWeekTotalCalls = 0
    let lastWeekTotalCalls = 0

    for (let i = 0; i < 7; i += 1) {
      lastWeekTotalCalls += days[i]?.totalCalls ?? 0
    }
    for (let i = 0; i <= todayWeekdayIndex; i += 1) {
      const lastB = days[i]
      const thisB = days[7 + i]
      lastWeekSameElapsedUsd += spendBucketUsd(lastB)
      if (thisB) {
        thisWeekUsd += spendBucketUsd(thisB)
        thisWeekUnmeteredCalls += thisB.unmeteredCalls
        thisWeekUnpricedCalls += thisB.unpricedCalls
        thisWeekEstimatedUsd += thisB.estimatedCostUsd
        thisWeekMeasuredUsd += thisB.measuredCostUsd
        thisWeekTotalCalls += thisB.totalCalls
      }
    }

    thisWeekUsd = roundSpendUsd(thisWeekUsd)
    lastWeekSameElapsedUsd = roundSpendUsd(lastWeekSameElapsedUsd)
    const deltaUsd = roundSpendUsd(thisWeekUsd - lastWeekSameElapsedUsd)
    const hasAnyUsage = thisWeekTotalCalls > 0 || lastWeekTotalCalls > 0
    const nonSubCallsThisWeek = Math.max(0, thisWeekTotalCalls - thisWeekUnmeteredCalls)
    const subscriptionOnly =
      thisWeekUnmeteredCalls > 0 && nonSubCallsThisWeek === 0 && lastWeekSameElapsedUsd === 0

    const lastWeekSeriesName = t('pelago.briefing.spend.lastWeek', 'Last week')
    const thisWeekSeriesName = t('pelago.briefing.spend.thisWeek', 'This week')

    const lastPoints = dayLabels.map((label, idx) => ({
      x: label,
      y: roundSpendUsd(spendBucketUsd(days[idx])),
      label: `${label} · ${lastWeekSeriesName}`
    }))
    const thisPoints = dayLabels.slice(0, todayWeekdayIndex + 1).map((label, idx) => ({
      x: label,
      y: roundSpendUsd(spendBucketUsd(days[7 + idx])),
      label: `${label} · ${thisWeekSeriesName}`
    }))

    const chartSeries: ZtcChartSeries[] = [
      { id: 'last-week', name: lastWeekSeriesName, points: lastPoints },
      { id: 'this-week', name: thisWeekSeriesName, points: thisPoints }
    ]

    const dailyRows: BriefingDailyBreakdownRow[] = dayLabels.map((label, idx) => {
      const isFuture = idx > todayWeekdayIndex
      const lastB = days[idx]
      const thisB = days[7 + idx]
      return {
        dayKey: thisB?.dayKey ?? '',
        dayLabel: label,
        isToday: idx === todayWeekdayIndex,
        isFuture,
        lastWeekUsd: roundSpendUsd(spendBucketUsd(lastB)),
        lastWeekSubscriptionOnly: isSubscriptionOnlySpendBucket(lastB),
        thisWeekUsd: isFuture ? null : roundSpendUsd(spendBucketUsd(thisB)),
        thisWeekSubscriptionOnly: isFuture ? false : isSubscriptionOnlySpendBucket(thisB),
        thisWeekUnmeteredCalls: isFuture ? 0 : (thisB?.unmeteredCalls ?? 0),
        thisWeekUnpricedCalls: isFuture ? 0 : (thisB?.unpricedCalls ?? 0),
        thisWeekCalls: isFuture ? 0 : (thisB?.totalCalls ?? 0)
      }
    })

    return {
      mode: 'daily',
      hasAnyUsage,
      subscriptionOnly,
      todaySubscriptionOnly,
      todayUsd,
      thisWeekUsd,
      lastWeekSameElapsedUsd,
      deltaUsd,
      thisWeekUnmeteredCalls,
      thisWeekUnpricedCalls,
      thisWeekEstimatedUsd: roundSpendUsd(thisWeekEstimatedUsd),
      thisWeekMeasuredUsd: roundSpendUsd(thisWeekMeasuredUsd),
      thisWeekTotalCalls,
      allEstimated: thisWeekEstimatedUsd > 0 && thisWeekMeasuredUsd === 0,
      todayLabel: todayWord,
      chartSeries,
      dailyRows,
      anomalies: buildBriefingSpendAnomalies({
        days,
        todayWeekdayIndex,
        failingSchedules,
        budgetAlerts: dailyData.budgetAlerts,
        t
      })
    }
  }

  // Graceful fallback on older hosts that only expose 7-day rolling `pelago.models.finopsSummary`.
  const measured = fallbackSummary?.measuredCostUsd ?? 0
  const estimated = fallbackSummary?.estimatedCostUsd ?? 0
  const totalUsd = roundSpendUsd(measured + estimated)
  const unmetered = fallbackSummary?.unmeteredCalls ?? 0
  const totalCalls = fallbackSummary?.totalCalls ?? 0
  const nonSubCalls = Math.max(0, totalCalls - unmetered)
  const subOnly = unmetered > 0 && nonSubCalls === 0

  return {
    mode: 'legacy_fallback',
    hasAnyUsage: totalCalls > 0,
    subscriptionOnly: subOnly,
    todaySubscriptionOnly: subOnly,
    todayUsd: 0,
    thisWeekUsd: totalUsd,
    lastWeekSameElapsedUsd: 0,
    deltaUsd: 0,
    thisWeekUnmeteredCalls: unmetered,
    thisWeekUnpricedCalls: 0,
    thisWeekEstimatedUsd: roundSpendUsd(estimated),
    thisWeekMeasuredUsd: roundSpendUsd(measured),
    thisWeekTotalCalls: totalCalls,
    allEstimated: estimated > 0 && measured === 0,
    todayLabel: todayWord,
    chartSeries: [],
    dailyRows: [],
    anomalies: buildBriefingSpendAnomalies({
      days: [],
      todayWeekdayIndex,
      failingSchedules,
      budgetAlerts: fallbackSummary?.budgetAlerts ?? [],
      t
    })
  }
}
