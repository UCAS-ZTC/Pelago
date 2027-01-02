// "Approval rules" in Policies & Knowledge: how employees ask for approval, who approves, and what was allowed for good.
import { useEffect, useState } from 'react'
import { AlertCircle, Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import type { PelagoOrgRpcTarget, PelagoOrgStateSnapshot } from '../pelago-org-client'
import {
  consumePelagoOrgStandingNavigation,
  usePendingPelagoOrgStandingNavigation
} from '../pelago-org-rail-navigation'
import { PelagoApprovalMethodPanel } from './PelagoApprovalMethodPanel'
import { PelagoPermissionRecords } from './PelagoPermissionRecords'

export function PelagoApprovalRulesPage({
  hostId,
  target,
  bots,
  state,
  error,
  offline = false,
  refreshSignal = 0,
  onRefresh
}: {
  hostId: string
  target: PelagoOrgRpcTarget
  bots: readonly Bot[]
  /** Null until the host has answered; the rules are never guessed. */
  state: PelagoOrgStateSnapshot | null
  error: string | null
  offline?: boolean
  refreshSignal?: number
  onRefresh: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const pending = usePendingPelagoOrgStandingNavigation()
  const [onlyBotId, setOnlyBotId] = useState<string | null>(null)
  const [revealNonce, setRevealNonce] = useState(0)

  useEffect(() => {
    if (!pending) {
      return
    }
    setOnlyBotId(pending.botId ?? null)
    setRevealNonce(pending.nonce)
    consumePelagoOrgStandingNavigation(pending.nonce)
  }, [pending])

  useEffect(() => {
    if (refreshSignal > 0) {
      void onRefresh()
    }
  }, [onRefresh, refreshSignal])

  const isKnown = state !== null
  return (
    <div data-pelago-approval-rules="" className="mx-auto flex w-full max-w-[71.25rem] flex-col gap-5">
      {error && !offline ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/5 px-4 py-3 text-xs text-destructive"
        >
          <span className="flex min-w-0 items-start gap-2">
            <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">
              {t('pelago.approvalRules.loadFailed', 'The approval rules could not be read.')} {error}
            </span>
          </span>
          <Button type="button" size="xs" variant="outline" onClick={() => void onRefresh()}>
            <RefreshCw className="size-3" aria-hidden />
            <span>{t('ztc.commandCenter.retry', 'Retry')}</span>
          </Button>
        </div>
      ) : null}
      {state ? (
        <PelagoApprovalMethodPanel
          hostId={hostId}
          target={target}
          policy={state.governancePolicy}
          timeoutMinutes={state.defaultDelegationTimeoutMinutes}
          disabled={offline}
          onSaved={onRefresh}
        />
      ) : offline ? (
        <p className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">
          {t(
            'pelago.approvalRules.offline',
            'The computer these employees work on is not connected, so the approval rules cannot be read.'
          )}
        </p>
      ) : error ? null : (
        <div className="flex items-center gap-2 rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
          <span>{t('pelago.approvalRules.loading', 'Reading the approval rules…')}</span>
        </div>
      )}
      <PelagoPermissionRecords
        target={target}
        bots={bots}
        offline={offline}
        isWithoutEffect={state?.governancePolicy === 'approval'}
        onlyBotId={onlyBotId}
        revealNonce={isKnown || error || offline ? revealNonce : 0}
        refreshSignal={refreshSignal}
        onShowAll={() => setOnlyBotId(null)}
        onChanged={onRefresh}
      />
    </div>
  )
}
