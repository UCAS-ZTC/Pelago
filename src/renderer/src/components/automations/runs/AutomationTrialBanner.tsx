// Reusable trial review banner for running, ready, and failed trials across Run Details,
// Automation Detail, and Chat Result Reminders.
import React from 'react'
import { Check, Pencil, PlayCircle, RotateCcw, TriangleAlert, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { automationRunErrorText } from './automation-run-error-copy'
import type { AutomationTrialFailureKind } from '../../../../../shared/automations/automation-definition'

function trialFailureFallback(kind: AutomationTrialFailureKind | undefined, t: Translate): string {
  switch (kind) {
    case 'timeout':
      return t(
        'automations.trial.failedReason.timeout',
        'The trial timed out before finishing.'
      )
    case 'cost_cap':
      return t(
        'automations.trial.failedReason.cost_cap',
        'The trial stopped because it reached its limit.'
      )
    case 'stopped':
      return t(
        'automations.trial.failedReason.stopped',
        'The trial was stopped before finishing.'
      )
    case 'empty_reply':
      return t(
        'automations.trial.failedReason.empty_reply',
        'The trial finished with an empty reply.'
      )
    case 'interrupted':
      return t(
        'automations.trial.failedReason.interrupted',
        'The app closed before the trial could finish.'
      )
    default:
      return t(
        'automations.trial.failedReason.failed',
        'The trial run failed before finishing.'
      )
  }
}

export function AutomationTrialBanner({
  trialKind,
  status,
  failureKind,
  failureReason,
  isAccepting = false,
  isRetrying = false,
  isDiscarding = false,
  accepted = false,
  discarded = false,
  compact = false,
  onAccept,
  onEdit,
  onRetry,
  onDiscard
}: {
  trialKind: 'new' | 'edit'
  status: 'running' | 'ready' | 'failed'
  failureKind?: AutomationTrialFailureKind
  failureReason?: string | null
  isAccepting?: boolean
  isRetrying?: boolean
  isDiscarding?: boolean
  accepted?: boolean
  discarded?: boolean
  compact?: boolean
  onAccept: () => void
  onEdit: () => void
  onRetry?: () => void
  onDiscard?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const busy = isAccepting || isRetrying || isDiscarding
  const btnSize = compact ? 'xs' : 'sm'

  if (accepted) {
    return (
      <div
        data-testid="automation-trial-accepted-banner"
        className={cn(
          'flex items-center gap-2 rounded-md border border-border/60 bg-muted/30 text-foreground',
          compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-2 text-sm'
        )}
      >
        <Check className="size-3.5 shrink-0 text-status-success" />
        <span>{t('automations.trial.acceptedBadge', 'Enabled on schedule')}</span>
      </div>
    )
  }

  if (discarded) {
    return (
      <div
        data-testid="automation-trial-discarded-banner"
        className={cn(
          'flex items-center gap-2 rounded-md border border-border/60 bg-muted/30 text-muted-foreground',
          compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-2 text-sm'
        )}
      >
        <X className="size-3.5 shrink-0" />
        <span>
          {trialKind === 'edit'
            ? t('automations.trial.discardedEditToast', 'Kept the current settings.')
            : t(
                'automations.trial.discardedNewToast',
                'Kept paused. You can enable it anytime.'
              )}
        </span>
      </div>
    )
  }

  if (status === 'running') {
    return (
      <div
        data-testid="automation-trial-running-banner"
        className={cn(
          'flex items-center gap-2 rounded-md border border-border/60 bg-muted/30 text-muted-foreground',
          compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-2.5 text-sm'
        )}
      >
        <PlayCircle className="size-3.5 shrink-0 text-primary" />
        <span>
          {trialKind === 'edit'
            ? t(
                'automations.trial.editRunningNote',
                'Trying your new edits once. The current schedule keeps running until you switch over.'
              )
            : t(
                'automations.trial.runningNote',
                "Trial run in progress. It won't start on schedule until you approve it."
              )}
        </span>
      </div>
    )
  }

  if (status === 'failed') {
    // The host's own reason is in English: a known kind is said in the owner's language, and only a failure of no
    // known kind shows what the run reported.
    const ownWords = trialFailureFallback(failureKind, t)
    const reported =
      failureKind === undefined || failureKind === 'failed'
        ? automationRunErrorText({ error: failureReason?.trim() || null })
        : null
    const reasonText = reported ? `${ownWords} ${reported}` : ownWords
    return (
      <div
        data-testid="automation-trial-failed-banner"
        className={cn(
          'flex flex-col gap-2 rounded-md border border-border bg-muted/40',
          compact ? 'px-2.5 py-2 text-xs' : 'px-3.5 py-2.5 text-sm'
        )}
      >
        <div className="flex items-start gap-2">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-status-warning-text" />
          <div className="min-w-0">
            <div className="font-medium text-foreground">
              {trialKind === 'edit'
                ? t('automations.trial.failedEditTitle', 'Trial of your edits did not succeed')
                : t('automations.trial.failedNewTitle', 'Trial did not succeed')}
            </div>
            <div
              data-testid="automation-trial-failed-reason"
              className="mt-0.5 text-xs text-muted-foreground"
            >
              {reasonText}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onRetry ? (
            <Button
              type="button"
              size={btnSize}
              data-testid="automation-trial-retry-btn"
              disabled={busy}
              onClick={onRetry}
            >
              <RotateCcw className="size-3.5" />
              {t('automations.trial.tryAgainButton', 'Try again')}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size={btnSize}
            data-testid="automation-trial-edit-btn"
            disabled={busy}
            onClick={onEdit}
          >
            <Pencil className="size-3.5" />
            {t('automations.trial.editButton', 'Edit')}
          </Button>
          <Button
            type="button"
            variant="outline"
            size={btnSize}
            data-testid="automation-trial-accept-btn"
            disabled={busy}
            onClick={onAccept}
          >
            {trialKind === 'edit'
              ? t('automations.trial.enableAnywayEdit', 'Switch to new version anyway')
              : t('automations.trial.enableAnywayNew', 'Enable on schedule anyway')}
          </Button>
          {onDiscard ? (
            <Button
              type="button"
              variant="ghost"
              size={btnSize}
              data-testid="automation-trial-discard-btn"
              disabled={busy}
              onClick={onDiscard}
            >
              {trialKind === 'edit'
                ? t('automations.trial.discardEdit', 'Keep current version')
                : t('automations.trial.discardNew', "Don't enable yet")}
            </Button>
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <div
      data-testid="automation-trial-ready-banner"
      className={cn(
        'flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/40',
        compact ? 'px-2.5 py-2 text-xs' : 'px-3.5 py-2.5 text-sm'
      )}
    >
      <span className="min-w-0 font-medium text-foreground">
        {trialKind === 'edit'
          ? t(
              'automations.trial.readyEditTitle',
              'Trial of your edits finished — switch to the new settings?'
            )
          : t('automations.trial.readyNewTitle', 'Trial finished — ready to start on schedule?')}
      </span>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <Button
          type="button"
          size={btnSize}
          data-testid="automation-trial-accept-btn"
          disabled={busy}
          onClick={onAccept}
        >
          <Check className="size-3.5" />
          {trialKind === 'edit'
            ? t('automations.trial.acceptEdit', 'Looks good, switch to new version')
            : t('automations.trial.acceptNew', 'Looks good, start on schedule')}
        </Button>
        <Button
          type="button"
          variant="outline"
          size={btnSize}
          data-testid="automation-trial-edit-btn"
          disabled={busy}
          onClick={onEdit}
        >
          <Pencil className="size-3.5" />
          {t('automations.trial.editButton', 'Edit')}
        </Button>
        {onDiscard ? (
          <Button
            type="button"
            variant="ghost"
            size={btnSize}
            data-testid="automation-trial-discard-btn"
            disabled={busy}
            onClick={onDiscard}
          >
            {trialKind === 'edit'
              ? t('automations.trial.discardEdit', 'Keep current version')
              : t('automations.trial.discardNew', "Don't enable yet")}
          </Button>
        ) : null}
      </div>
    </div>
  )
}
