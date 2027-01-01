// Display helpers and cells for Unified Run History (outcomes, waiting-on-manager labels, reasons, duration, cost, deliverables).
import React from 'react'
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Clock,
  FlaskConical,
  HelpCircle,
  Loader2,
  MinusCircle,
  Paperclip,
  SkipForward,
  XCircle
} from 'lucide-react'
import { formatLocalizedDelegationNote } from '@/components/pelago-org/pelago-delegation-localized-messages'
import { formatLocalizedPipelineRunError } from '@/components/pelago-pipelines/pelago-pipeline-localized-messages'
import { dispatchErrorWords, dispatchSummaryWords } from '@/components/ztc-events/ztc-event-dispatch-words'
import { Badge } from '@/components/ui/badge'
import { formatUiNarrowDuration } from '@/i18n/relative-time-format'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type {
  UnifiedRunCost,
  UnifiedRunDeliverable,
  UnifiedRunItem,
  UnifiedRunKind,
  UnifiedRunOutcome,
  UnifiedRunWaitingFor
} from '../../../../../shared/automations/unified-run-history'
import { formatPipelinePausedReasonWithTranslate } from '../../../../../shared/automations/unified-run-reason-format'
import { automationRunErrorText } from './automation-run-error-copy'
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
      return t('automations.unifiedRuns.kind.delegation', 'Assigned')
  }
}

export function unifiedRunOutcomeLabel(
  outcome: UnifiedRunOutcome,
  t: Translate,
  waitingFor?: UnifiedRunWaitingFor,
  isAnswered = false
): string {
  if (isAnswered) {
    return t('automations.unifiedRuns.outcome.answered', 'Answered')
  }
  if (waitingFor?.kind === 'resume') {
    return t('pelago.org.delegation.waiting.resume', 'Waiting to resume')
  }
  if (waitingFor) {
    return waitingFor.kind === 'review'
      ? t('automations.unifiedRuns.outcome.waitingReview', 'Waiting on {{name}} to review', {
          name: waitingFor.botName
        })
      : t('automations.unifiedRuns.outcome.waitingHandle', 'Waiting on {{name}}', {
          name: waitingFor.botName
        })
  }
  switch (outcome) {
    case 'done':
      return t('automations.unifiedRuns.outcome.done', 'Done')
    case 'nothing_to_do':
      return t('automations.unifiedRuns.outcome.nothingToDo', 'Nothing to do')
    case 'needs_owner':
      return t('automations.unifiedRuns.outcome.needsOwner', 'Needs your action')
    case 'failed':
      return t('automations.unifiedRuns.outcome.failed', 'Failed')
    case 'running':
      return t('automations.unifiedRuns.outcome.running', 'In progress')
    case 'stopped':
      return t('automations.unifiedRuns.outcome.stopped', 'Stopped')
    case 'skipped':
      return t('automations.unifiedRuns.outcome.skipped', 'Did not run')
    case 'unspecified':
      return t('automations.unifiedRuns.outcome.unspecified', 'Not reported')
    case 'trial':
      return t('automations.unifiedRuns.outcome.trial', 'Trial run')
  }
}

/** Localizes a row's reason/summary using the existing UI formatters so no internal codes leak. */
export function formatUnifiedRunSubtext(item: UnifiedRunItem, t: Translate): string | null {
  if (item.openTarget.kind === 'automation_run') {
    if (item.needsText) {
      return formatLocalizedDelegationNote(t, item.needsText)
    }
    if (item.errorText || item.errorCode) {
      return automationRunErrorText({
        error: item.errorText ?? null,
        errorCode: item.errorCode,
        errorParams: item.errorParams
      })
    }
    return item.summary ? formatLocalizedDelegationNote(t, item.summary) : null
  }
  if (item.openTarget.kind === 'pipeline_run') {
    if (item.needsText) {
      return formatPipelinePausedReasonWithTranslate(t, item.needsText)
    }
    if (item.errorText) {
      return formatLocalizedPipelineRunError(t, item.errorText)
    }
    return item.summary ?? null
  }
  if (item.openTarget.kind === 'delegation') {
    const raw = item.needsText || item.errorText || item.summary
    return raw ? formatLocalizedDelegationNote(t, raw) : null
  }
  if (item.errorText) {
    return dispatchErrorWords(item.errorText, t)
  }
  if (item.summary) {
    return dispatchSummaryWords(item.summary, t)
  }
  return item.needsText ?? null
}

/** At most two units, in the owner's language: "4m 15s", "4\u5206\u949f 15\u79d2". */
export function formatUnifiedRunDuration(
  durationMs: number | null,
  t: Translate,
  intlLocale: string
): string {
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs < 0) {
    return t('automations.unifiedRuns.durationUnknown', '\u2014')
  }
  const seconds = Math.round(durationMs / 1_000)
  if (seconds < 1) {
    return `<${formatUiNarrowDuration(1, 'second', intlLocale)}`
  }
  const minutes = Math.floor(seconds / 60)
  const parts: [number, 'hour' | 'minute' | 'second'][] =
    minutes < 60
      ? [
          [minutes, 'minute'],
          [seconds % 60, 'second']
        ]
      : [
          [Math.floor(minutes / 60), 'hour'],
          [minutes % 60, 'minute']
        ]
  return parts
    .filter(([value]) => value > 0)
    .map(([value, unit]) => formatUiNarrowDuration(value, unit, intlLocale))
    .join(' ')
}

export function UnifiedRunKindBadge({ kind }: { kind: UnifiedRunKind }): React.JSX.Element {
  const t = useTranslate()
  return <Badge variant="referenceLabel">{unifiedRunKindLabel(kind, t)}</Badge>
}

export function UnifiedRunOutcomeCell({
  outcome,
  waitingFor,
  isAnswered,
  title
}: {
  outcome: UnifiedRunOutcome
  waitingFor?: UnifiedRunWaitingFor
  isAnswered?: boolean
  title?: string
}): React.JSX.Element {
  const t = useTranslate()
  const label = unifiedRunOutcomeLabel(outcome, t, waitingFor, isAnswered)

  const icon = waitingFor ? (
    <Clock className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
  ) : isAnswered ? (
    <CheckCircle2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
  ) : outcome === 'done' ? (
    <CheckCircle2 className="size-3.5 shrink-0 text-status-success" aria-hidden />
  ) : outcome === 'nothing_to_do' ? (
    <MinusCircle className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
  ) : outcome === 'needs_owner' ? (
    <AlertCircle className="size-3.5 shrink-0 text-status-warning-text" aria-hidden />
  ) : outcome === 'failed' ? (
    <XCircle className="size-3.5 shrink-0 text-destructive" aria-hidden />
  ) : outcome === 'running' ? (
    <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" aria-hidden />
  ) : outcome === 'stopped' ? (
    <Ban className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
  ) : outcome === 'skipped' ? (
    <SkipForward className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
  ) : outcome === 'trial' ? (
    <FlaskConical className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
  ) : (
    <HelpCircle className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
  )

  const toneClass = waitingFor
    ? waitingFor.kind === 'resume'
      ? 'text-status-warning-text font-medium'
      : 'text-muted-foreground'
    : outcome === 'done'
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
      data-unified-run-outcome={waitingFor ? `waiting_${waitingFor.kind}` : outcome}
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
