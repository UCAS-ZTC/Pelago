// Renders trial acceptance actions and earlier-missed catch-up notices on Run Details.
import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { Automation } from '../../../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../../../shared/automations/history/automation-run'
import { AutomationTrialBanner } from './AutomationTrialBanner'

export function AutomationRunTrialNotices({
  automation,
  run,
  isAcceptingTrial,
  onAcceptTrial,
  onEditTrial
}: {
  automation: Automation | null
  run: AutomationRun
  isAcceptingTrial?: boolean
  onAcceptTrial?: () => void
  onEditTrial?: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const showTrialBanner =
    run.trial === true && automation?.trial && onAcceptTrial && onEditTrial
  const earlierMissed = run.earlierMissedCount ?? 0
  if (!showTrialBanner && earlierMissed <= 0) {
    return null
  }
  return (
    <>
      {showTrialBanner ? (
        <AutomationTrialBanner
          trialKind={automation.trial!.kind}
          status={automation.trial!.status}
          isAccepting={isAcceptingTrial}
          onAccept={onAcceptTrial}
          onEdit={onEditTrial}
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
