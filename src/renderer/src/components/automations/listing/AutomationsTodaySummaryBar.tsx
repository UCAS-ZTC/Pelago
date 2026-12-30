// One-line "Today" summary strip at the top of the Automations list (total, outcomes, failures, spend).
import React from 'react'
import { CalendarCheck2 } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { AutomationTodaySummary } from '../../../../../shared/automations/history/automation-run-outcome'
import { formatAutomationCost } from '../runs/automation-usage-model'

export function mergeAutomationTodaySummaries(
  summaries: readonly AutomationTodaySummary[]
): AutomationTodaySummary | null {
  if (summaries.length === 0) {
    return null
  }
  let total = 0
  let achieved = 0
  let nothingToDo = 0
  let needsOwner = 0
  let notSaid = 0
  let failed = 0
  let costSum = 0
  let hasCost = false
  for (const s of summaries) {
    total += s.total
    achieved += s.achieved
    nothingToDo += s.nothingToDo
    needsOwner += s.needsOwner
    notSaid += s.notSaid
    failed += s.failed
    if (typeof s.totalCostUsd === 'number') {
      costSum += s.totalCostUsd
      hasCost = true
    }
  }
  return {
    dayKey: summaries[0]!.dayKey,
    total,
    achieved,
    nothingToDo,
    needsOwner,
    notSaid,
    failed,
    totalCostUsd: hasCost ? Math.round(costSum * 10_000) / 10_000 : null
  }
}

export function AutomationsTodaySummaryBar({
  summary,
  className
}: {
  summary: AutomationTodaySummary | null
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!summary || summary.total === 0) {
    return null
  }
  return (
    <div
      data-automations-today-summary=""
      className={cn(
        'my-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg border border-border/60 bg-muted/25 px-3 py-1.5 text-xs text-muted-foreground',
        className
      )}
    >
      <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
        <CalendarCheck2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        {t('automations.todaySummary.heading', 'Today')}
      </span>
      <span className="tabular-nums text-foreground">
        {t('automations.todaySummary.total', '{{count}} runs', {
          count: summary.total,
          defaultValue_one: '{{count}} run'
        })}
      </span>
      <span aria-hidden="true">·</span>
      <span className="tabular-nums text-status-success">
        {t('automations.todaySummary.achieved', '{{count}} employee says done', {
          count: summary.achieved
        })}
      </span>
      <span aria-hidden="true">·</span>
      <span className="tabular-nums">
        {t('automations.todaySummary.nothingToDo', '{{count}} nothing to do', {
          count: summary.nothingToDo
        })}
      </span>
      <span aria-hidden="true">·</span>
      <span className={cn('tabular-nums', summary.needsOwner > 0 && 'font-medium text-status-warning-text')}>
        {t('automations.todaySummary.needsOwner', '{{count}} needs you', {
          count: summary.needsOwner
        })}
      </span>
      <span aria-hidden="true">·</span>
      <span className={cn('tabular-nums', summary.failed > 0 && 'font-medium text-destructive')}>
        {t('automations.todaySummary.failed', '{{count}} failed', {
          count: summary.failed
        })}
      </span>
      {summary.notSaid > 0 ? (
        <>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">
            {t('automations.todaySummary.notSaid', '{{count}} not reported', {
              count: summary.notSaid
            })}
          </span>
        </>
      ) : null}
      {summary.totalCostUsd !== null ? (
        <>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums text-foreground">
            {t('automations.todaySummary.cost', 'Cost {{cost}}', {
              cost: formatAutomationCost(summary.totalCostUsd, t)
            })}
          </span>
        </>
      ) : null}
    </div>
  )
}
