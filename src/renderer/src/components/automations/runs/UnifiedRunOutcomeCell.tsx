// Display helpers and cells for Unified Run History (7 outcomes, kind labels, duration, cost, deliverables).
import React from 'react'
import {
  AlertCircle,
  CheckCircle2,
  FlaskConical,
  HelpCircle,
  Loader2,
  MinusCircle,
  Paperclip,
  XCircle
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type {
  UnifiedRunCost,
  UnifiedRunDeliverable,
  UnifiedRunKind,
  UnifiedRunOutcome
} from '../../../../../shared/automations/unified-run-history'
import { formatAutomationCost } from './automation-usage-model'

export function unifiedRunKindLabel(kind: UnifiedRunKind, t: Translate): string {
  switch (kind) {
    case 'scheduled':
      return t('automations.unifiedRuns.kind.scheduled', 'Scheduled')
    case 'event':
      return t('automations.unifiedRuns.kind.event', 'Event')
    case 'workflow':
      return t('automations.unifiedRuns.kind.workflow', 'Workflow')
    case 'delegation':
      return t('automations.unifiedRuns.kind.delegation', 'Delegated')
  }
}

export function unifiedRunOutcomeLabel(outcome: UnifiedRunOutcome, t: Translate): string {
  switch (outcome) {
    case 'done':
      return t('automations.unifiedRuns.outcome.done', 'Done')
    case 'nothing_to_do':
      return t('automations.unifiedRuns.outcome.nothingToDo', 'Nothing to do')
    case 'needs_owner':
      return t('automations.unifiedRuns.outcome.needsOwner', 'Needs you')
    case 'failed':
      return t('automations.unifiedRuns.outcome.failed', 'Failed')
    case 'running':
      return t('automations.unifiedRuns.outcome.running', 'Running')
    case 'unspecified':
      return t('automations.unifiedRuns.outcome.unspecified', 'Not reported')
    case 'trial':
      return t('automations.unifiedRuns.outcome.trial', 'Trial run')
  }
}

export function formatUnifiedRunDuration(durationMs: number | null, t: Translate): string {
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs < 0) {
    return t('automations.unifiedRuns.durationUnknown', '—')
  }
  const totalSec = Math.round(durationMs / 1_000)
  if (totalSec < 1) {
    return '<1s'
  }
  if (totalSec < 60) {
    return `${totalSec}s`
  }
  const min = Math.floor(totalSec / 60)
  const sec = totalSec % 60
  if (min < 60) {
    return sec > 0 ? `${min}m ${sec}s` : `${min}m`
  }
  const hr = Math.floor(min / 60)
  const remMin = min % 60
  return remMin > 0 ? `${hr}h ${remMin}m` : `${hr}h`
}

export function UnifiedRunKindBadge({ kind }: { kind: UnifiedRunKind }): React.JSX.Element {
  const t = useTranslate()
  return <Badge variant="referenceLabel">{unifiedRunKindLabel(kind, t)}</Badge>
}

export function UnifiedRunOutcomeCell({
  outcome,
  title
}: {
  outcome: UnifiedRunOutcome
  title?: string
}): React.JSX.Element {
  const t = useTranslate()
  const label = unifiedRunOutcomeLabel(outcome, t)

  const icon =
    outcome === 'done' ? (
      <CheckCircle2 className="size-3.5 shrink-0 text-status-success" aria-hidden />
    ) : outcome === 'nothing_to_do' ? (
      <MinusCircle className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
    ) : outcome === 'needs_owner' ? (
      <AlertCircle className="size-3.5 shrink-0 text-status-warning-text" aria-hidden />
    ) : outcome === 'failed' ? (
      <XCircle className="size-3.5 shrink-0 text-destructive" aria-hidden />
    ) : outcome === 'running' ? (
      <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" aria-hidden />
    ) : outcome === 'trial' ? (
      <FlaskConical className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
    ) : (
      <HelpCircle className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
    )

  const toneClass =
    outcome === 'done'
      ? 'text-status-success'
      : outcome === 'needs_owner'
        ? 'text-status-warning-text font-medium'
        : outcome === 'failed'
          ? 'text-destructive font-medium'
          : outcome === 'running'
            ? 'text-primary font-medium'
            : 'text-muted-foreground'

  return (
    <span
      data-unified-run-outcome={outcome}
      title={title ?? label}
      className={cn('inline-flex min-w-0 items-center gap-1.5 text-xs whitespace-nowrap', toneClass)}
    >
      {icon}
      <span className="min-w-0 truncate">{label}</span>
    </span>
  )
}

export function UnifiedRunCostCell({ cost }: { cost: UnifiedRunCost }): React.JSX.Element {
  const t = useTranslate()
  if (cost.status === 'known') {
    return (
      <div className="text-right text-xs text-foreground tabular-nums">
        {formatAutomationCost(cost.usd, t)}
      </div>
    )
  }
  return (
    <div
      data-unified-run-cost="unknown"
      className="text-right text-xs text-muted-foreground"
      title={cost.reason}
    >
      {t('automations.unifiedRuns.costUnknown', 'Unknown')}
    </div>
  )
}

export function UnifiedRunDeliverablesCell({
  deliverables
}: {
  deliverables: readonly UnifiedRunDeliverable[]
}): React.JSX.Element {
  const t = useTranslate()
  if (deliverables.length === 0) {
    return <div className="text-xs text-muted-foreground">—</div>
  }
  const first = deliverables[0]
  const extra = deliverables.length - 1
  const allNames = deliverables.map((d) => d.name).join(', ')
  return (
    <div
      data-unified-run-deliverables={deliverables.length}
      className="flex min-w-0 items-center gap-1 text-xs text-foreground"
      title={allNames}
    >
      <Paperclip className="size-3 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 truncate">{first.name}</span>
      {extra > 0 ? (
        <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
          {t('automations.unifiedRuns.moreDeliverables', '+{{count}}', { count: extra })}
        </span>
      ) : null}
    </div>
  )
}
