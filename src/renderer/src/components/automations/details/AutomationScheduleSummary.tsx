// Renders a human-readable automation schedule with an inline expand toggle when > 4 times.
import React, { useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { formatUiAutomationScheduleSummary } from './automation-schedule-label'

export function AutomationScheduleSummary({
  rrule,
  fallbackLabel,
  className,
  wrap = false
}: {
  rrule: string
  /** Pre-formatted override (e.g. bot event-only or combined schedule + event wording). */
  fallbackLabel?: string
  className?: string
  /** When true (detail cards), allow multi-line wrapping instead of single-line truncation. */
  wrap?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const [expanded, setExpanded] = useState(false)
  const info = formatUiAutomationScheduleSummary(rrule, t, intlLocale)
  const label = fallbackLabel ?? info.label

  if (!info.expandable) {
    return (
      <span className={cn('min-w-0', wrap ? 'block break-words' : 'truncate', className)} title={label}>
        {label}
      </span>
    )
  }

  const extraLabelSuffix =
    fallbackLabel && fallbackLabel !== info.label
      ? fallbackLabel.startsWith(info.label)
        ? fallbackLabel.slice(info.label.length).replace(/^\s*[·,;:]\s*/, '').trim()
        : fallbackLabel
      : ''

  return (
    <span className={cn('flex min-w-0 flex-col gap-1', className)}>
      <span className={cn('inline-flex min-w-0 items-center gap-1.5', wrap && 'flex-wrap')}>
        <span
          className={cn('min-w-0', wrap ? 'break-words' : 'truncate')}
          title={[...info.expandedClauses, ...(extraLabelSuffix ? [extraLabelSuffix] : [])].join('; ')}
        >
          {label}
        </span>
        <button
          type="button"
          data-testid="automation-schedule-expand-toggle"
          className="inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 text-[11px] font-medium text-primary hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={(event) => {
            event.stopPropagation()
            setExpanded((prev) => !prev)
          }}
        >
          {expanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
          <span>
            {expanded
              ? t('automations.multiSchedule.hideAllTimes', 'Hide')
              : t('automations.multiSchedule.showAllTimes', 'Show all')}
          </span>
        </button>
      </span>
      {expanded ? (
        <span
          data-testid="automation-schedule-expanded-list"
          className="flex flex-col gap-0.5 rounded border border-border/50 bg-muted/40 px-2 py-1 text-xs text-muted-foreground"
          onClick={(event) => event.stopPropagation()}
        >
          {info.expandedClauses.map((clause, index) => (
            <span key={`${index}:${clause}`} className="break-words">
              {clause}
            </span>
          ))}
          {extraLabelSuffix ? (
            <span className="break-words">{extraLabelSuffix}</span>
          ) : null}
        </span>
      ) : null}
    </span>
  )
}
