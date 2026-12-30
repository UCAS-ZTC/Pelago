import React from 'react'
import { cn } from '@/lib/class-names'
import {
  formatAutomationLastRunCell,
  type AutomationLastRunSnapshot
} from './automation-list-last-run'
import { formatAutomationPastTime } from '../automation-page-parts'
import { AutomationOutcomeBadge, automationOutcomeLabel } from '../runs/AutomationOutcomeBadge'
import {
  formatAutomationCost,
  formatOwnLoginCostNotice,
  formatOwnLoginCostShort
} from '../runs/automation-usage-model'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'

export function AutomationListLastRunCell({
  snapshot,
  now
}: {
  snapshot: AutomationLastRunSnapshot
  now: number
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const cell = formatAutomationLastRunCell(snapshot, now, t, intlLocale)
  const failed = cell.tone === 'failed'
  const costText =
    typeof snapshot.costUsd === 'number'
      ? formatAutomationCost(snapshot.costUsd, t)
      : snapshot.costUnavailableReason === 'engine_own_login'
        ? formatOwnLoginCostShort(t)
        : null
  const costTitle =
    snapshot.costUnavailableReason === 'engine_own_login' ? formatOwnLoginCostNotice(t) : undefined

  if (snapshot.outcome && !failed) {
    const relative =
      snapshot.at != null ? formatAutomationPastTime(snapshot.at, now, t, intlLocale) : ''
    const titleParts = [
      automationOutcomeLabel(snapshot.outcome, t),
      snapshot.outcomeSummary,
      cell.title,
      costTitle ?? costText
    ].filter(Boolean)
    return (
      <span
        className="inline-flex min-w-0 items-center gap-1.5 truncate text-muted-foreground"
        title={titleParts.join(' · ')}
      >
        <AutomationOutcomeBadge outcome={snapshot.outcome} compact />
        {relative ? <span className="truncate text-2xs">{relative}</span> : null}
        {costText ? (
          <span className="shrink-0 tabular-nums text-2xs text-muted-foreground" title={costTitle}>
            · {costText}
          </span>
        ) : null}
      </span>
    )
  }

  return (
    <span
      className={cn(
        'inline-flex min-w-0 items-center gap-1.5 truncate',
        failed ? 'text-destructive' : 'text-muted-foreground'
      )}
      title={[cell.title, costTitle ?? costText].filter(Boolean).join(' · ')}
    >
      {cell.tone !== 'never' ? (
        <span
          className={cn(
            'size-1.5 shrink-0 rounded-full',
            failed ? 'bg-destructive' : 'bg-muted-foreground/70'
          )}
          aria-hidden="true"
        />
      ) : null}
      <span className="truncate">{cell.text}</span>
      {costText ? (
        <span className="shrink-0 tabular-nums text-2xs text-muted-foreground" title={costTitle}>
          · {costText}
        </span>
      ) : null}
    </span>
  )
}
