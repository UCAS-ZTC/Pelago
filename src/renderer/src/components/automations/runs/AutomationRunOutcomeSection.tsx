// Displays employee-reported outcome summary, active-today owner action banner, deliverable chips, and own-login cost notice on Run Details.
import React, { useState } from 'react'
import { AlertCircle, CheckCircle2, Info } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { PelagoDeliverableFileChip } from '@/components/pelago-org/PelagoDeliverableFileChip'
import { PelagoClaimsMarkNote } from '@/components/pelago-org/PelagoClaimsMarkNote'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { AutomationRun } from '../../../../../shared/automations/history/automation-run'
import { parseClaimsMark } from '../../../../../shared/ztc-bots/pelago-claims-mark'
import { formatOwnLoginCostNotice } from './automation-usage-model'

const LOCAL_TARGET: RuntimeClientTarget = { kind: 'local' }

export function AutomationRunOutcomeSection({
  run,
  canOpenLocalFile = true,
  hostTarget = LOCAL_TARGET,
  isNeedsOwnerActiveToday = false
}: {
  run: AutomationRun
  canOpenLocalFile?: boolean
  /** Host that owns this automation run; defaults to local desktop runtime. */
  hostTarget?: RuntimeClientTarget
  /** True ONLY when this run's `needs_owner` pause is still active today (never for old/resolved runs). */
  isNeedsOwnerActiveToday?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const [resolving, setResolving] = useState(false)
  const [resolved, setResolved] = useState(false)

  const rawNeeds = run.outcomeNeeds?.trim() ?? ''
  const isAnswered = run.outcome === 'answered'
  const hasNeeds = (run.outcome === 'needs_owner' || isAnswered) && Boolean(rawNeeds)
  const needsDisplay = hasNeeds
    ? run.outcomeFromExternalTrigger
      ? t(
          'automations.outcome.externalRelayedNeeds',
          'Employee relayed from external content: {{needs}}',
          { needs: rawNeeds }
        )
      : rawNeeds
    : ''
  const showActiveBanner = hasNeeds && !isAnswered && isNeedsOwnerActiveToday
  const showHistoricalNeeds = hasNeeds && !showActiveBanner
  const hasSummary = Boolean(run.outcomeSummary?.trim())
  const hasDeliverables = Boolean(run.deliverables && run.deliverables.length > 0)
  const isOwnLoginCost = run.usage?.unavailableReason === 'engine_own_login'

  const claimsMark = parseClaimsMark(run.claimsMark)

  if (!hasNeeds && !hasSummary && !hasDeliverables && !isOwnLoginCost && !claimsMark) {
    return null
  }

  const handleResume = async (): Promise<void> => {
    setResolving(true)
    try {
      await callRuntimeRpc(hostTarget, 'automation.needsOwner.resolve', {
        automationId: run.automationId
      })
      setResolved(true)
      toast.success(
        t('automations.needsOwner.resumedToast', 'Resumed scheduled runs for this task.')
      )
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : t('automations.needsOwner.resumeFailed', 'Could not resume this scheduled task.')
      )
    }
    setResolving(false)
  }

  return (
    <div className="flex flex-col gap-2.5">
      <PelagoClaimsMarkNote mark={claimsMark} />
      {showActiveBanner ? (
        <div
          role="alert"
          data-automation-run-needs-owner=""
          className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-sm"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <AlertCircle
              className="mt-0.5 size-4 shrink-0 text-status-warning-text"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <div className="font-medium text-foreground">
                {t('automations.outcome.needsOwnerBannerTitle', 'Needs your action today')}
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">{needsDisplay}</p>
            </div>
          </div>
          {!resolved ? (
            <Button
              type="button"
              size="xs"
              variant="default"
              disabled={resolving}
              onClick={() => void handleResume()}
            >
              <CheckCircle2 className="size-3.5" aria-hidden="true" />
              {t('automations.needsOwner.resumeAction', 'Handled, continue')}
            </Button>
          ) : (
            <span className="text-xs text-status-success">
              {t('automations.needsOwner.resumedLabel', 'Resumed')}
            </span>
          )}
        </div>
      ) : null}

      {hasSummary || showHistoricalNeeds || hasDeliverables ? (
        <div className="rounded-lg border border-border/60 bg-card/50 px-3.5 py-2.5 text-sm">
          {hasSummary ? (
            <p className="text-foreground" data-automation-run-outcome-summary="">
              {run.outcomeSummary}
            </p>
          ) : null}
          {showHistoricalNeeds ? (
            <p
              className={hasSummary ? 'mt-1 text-xs text-muted-foreground' : 'text-xs text-muted-foreground'}
              data-automation-run-needs-history=""
            >
              {needsDisplay}
            </p>
          ) : null}
          {hasDeliverables ? (
            <div
              className="mt-2 flex flex-wrap items-center gap-1.5"
              data-automation-run-deliverables=""
            >
              {run.deliverables!.map((item) => (
                <PelagoDeliverableFileChip
                  key={`${item.path}:${item.name}`}
                  filePath={item.path}
                  canOpenLocalFile={canOpenLocalFile}
                  variant="row"
                />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {isOwnLoginCost ? (
        <div
          data-automation-run-own-login-cost=""
          className="flex items-start gap-2 rounded-md border border-border/60 bg-muted/25 px-3 py-2 text-xs text-muted-foreground"
        >
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>{formatOwnLoginCostNotice(t)}</span>
        </div>
      ) : null}
    </div>
  )
}
