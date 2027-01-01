// The period a sum of model costs is about. "This week" starts on Monday at midnight where the owner is, as on Home.
import { buildTwoWeekLocalDayRanges } from './pelago-briefing-dates'
import type { PelagoModelFinopsSummary } from './pelago-model-finops-types'

export type FinopsPeriod = 'week' | 7 | 30

export const FINOPS_PERIODS: readonly FinopsPeriod[] = ['week', 7, 30]

export function startOfLocalWeekMs(now: number, timeZone?: string): number {
  return buildTwoWeekLocalDayRanges(now, timeZone).days[7]!.startMs
}

/** What the host really added up: an older one does not know weeks and answers with the last 7 days. */
export function finopsPeriodOf(
  summary: Pick<PelagoModelFinopsSummary, 'sinceMs' | 'windowDays'> | null
): FinopsPeriod {
  return !summary || summary.sinceMs !== undefined ? 'week' : summary.windowDays === 30 ? 30 : 7
}
