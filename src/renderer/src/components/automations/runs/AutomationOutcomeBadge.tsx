// Honest employee-reported run outcome badge (icon + label, semantic tokens only, legible light & dark).
import React from 'react'
import { AlertCircle, CheckCircle2, HelpCircle, MinusCircle } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { AutomationRunOutcome } from '../../../../../shared/automations/history/automation-run-outcome'

export function automationOutcomeLabel(
  outcome: AutomationRunOutcome,
  t: Translate = translate
): string {
  switch (outcome) {
    case 'achieved':
      return t('automations.outcome.achieved', 'Done (employee report)')
    case 'nothing_to_do':
      return t('automations.outcome.nothingToDo', 'Nothing to do')
    case 'needs_owner':
      return t('automations.outcome.needsOwner', 'Needs your action')
    case 'not_said':
      return t('automations.outcome.notSaid', 'Not reported')
    case 'answered':
      return t('automations.unifiedRuns.outcome.answered', 'Answered')
  }
}

export function AutomationOutcomeBadge({
  outcome,
  pill = false,
  compact = false,
  title,
  className
}: {
  outcome: AutomationRunOutcome
  pill?: boolean
  compact?: boolean
  title?: string
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const label = automationOutcomeLabel(outcome, t)
  const Icon =
    outcome === 'achieved' || outcome === 'answered'
      ? CheckCircle2
      : outcome === 'nothing_to_do'
        ? MinusCircle
        : outcome === 'needs_owner'
          ? AlertCircle
          : HelpCircle

  const toneClass =
    outcome === 'achieved'
      ? 'text-status-success'
      : outcome === 'needs_owner'
        ? 'text-status-warning-text'
        : 'text-muted-foreground'

  const pillSurfaceClass =
    outcome === 'achieved'
      ? 'border border-border/60 bg-muted/60 text-foreground'
      : outcome === 'needs_owner'
        ? 'border border-border/70 bg-muted/80 text-status-warning-text'
        : 'border border-border/60 bg-muted/50 text-muted-foreground'

  return (
    <span
      data-automation-outcome={outcome}
      title={title ?? label}
      className={cn(
        'inline-flex min-w-0 shrink-0 items-center gap-1 whitespace-nowrap',
        compact ? 'text-2xs' : 'text-xs',
        pill ? cn('rounded-full px-2 py-0.5 font-medium', pillSurfaceClass) : toneClass,
        className
      )}
    >
      <Icon
        aria-hidden="true"
        className={cn('shrink-0', compact ? 'size-3' : 'size-3.5', toneClass)}
      />
      <span className="min-w-0 truncate">{label}</span>
    </span>
  )
}
