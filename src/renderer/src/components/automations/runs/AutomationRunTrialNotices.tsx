// Renders trial review/retry/discard actions and earlier-missed catch-up notices on Run Details.
import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { Automation } from '../../../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../../../shared/automations/history/automation-run'
import { AutomationTrialBanner } from './AutomationTrialBanner'

export function AutomationRunTrialNotices({
  automation,
  run,
  isAcceptingTrial,
  isRetryingTrial,
  isDiscardingTrial,
  onAcceptTrial,
  onEditTrial,
  onRetryTrial,
  onDiscardTrial
}: {
  automation: Automation | null
  run: AutomationRun
  isAcceptingTrial?: boolean
  isRetryingTrial?: boolean
  isDiscardingTrial?: boolean
  onAcceptTrial?: () => void
  onEditTrial?: () => void
  onRetryTrial?: () => void
  onDiscardTrial?: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const trial = automation?.trial
  const isCurrentTrialRun = !trial?.lastTrialRunId || trial.lastTrialRunId === run.id
  const showTrialBanner = Boolean(
    run.trial === true && trial && isCurrentTrialRun && onAcceptTrial && onEditTrial
  )
  const earlierMissed = run.earlierMissedCount ?? 0
  if (!showTrialBanner && earlierMissed <= 0) {
    return null
  }
  return (
    <>
      {showTrialBanner && trial ? (
        <AutomationTrialBanner
          trialKind={trial.kind}
          status={trial.status}
          failureKind={trial.failureKind}
          failureReason={trial.failureReason}
          isAccepting={isAcceptingTrial}
          isRetrying={isRetryingTrial}
          isDiscarding={isDiscardingTrial}
          onAccept={onAcceptTrial!}
          onEdit={onEditTrial!}
          onRetry={onRetryTrial}
          onDiscard={onDiscardTrial}
        />
      ) : null}
      {earlierMissed > 0 ? (
        <div
          data-testid="automation-run-earlier-missed"
          className="rounded-md border border-border/50 bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
        >
          {t(
            'automations.missed.earlierAlsoMissed',
            'Also missed {{count}} earlier scheduled time while offline.',
            { count: earlierMissed }
          )}
        </div>
      ) : null}
    </>
  )
}
