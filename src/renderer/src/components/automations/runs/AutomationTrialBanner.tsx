// Reusable trial review banner with "Looks good, start on schedule" and "Edit" buttons,
// shown in Run Details, Automation Detail, and Chat Result Reminders.
import React from 'react'
import { Check, Pencil, PlayCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'

export function AutomationTrialBanner({
  trialKind,
  status,
  isAccepting = false,
  accepted = false,
  compact = false,
  onAccept,
  onEdit
}: {
  trialKind: 'new' | 'edit'
  status: 'running' | 'ready'
  isAccepting?: boolean
  accepted?: boolean
  compact?: boolean
  onAccept: () => void
  onEdit: () => void
}): React.JSX.Element {
  const t = useTranslate()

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
          size={compact ? 'xs' : 'sm'}
          data-testid="automation-trial-accept-btn"
          disabled={isAccepting}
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
          size={compact ? 'xs' : 'sm'}
          data-testid="automation-trial-edit-btn"
          disabled={isAccepting}
          onClick={onEdit}
        >
          <Pencil className="size-3.5" />
          {t('automations.trial.editButton', 'Edit')}
        </Button>
      </div>
    </div>
  )
}
