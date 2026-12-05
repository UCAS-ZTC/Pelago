// Top-level Pelago Team Organization & Governance panel inside the Command Center.
import { useMemo } from 'react'
import { AlertCircle, Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import { PelagoDelegationsCard } from './PelagoDelegationsCard'
import { PelagoGovernancePolicyCard } from './PelagoGovernancePolicyCard'
import { PelagoOrgTreeCard } from './PelagoOrgTreeCard'
import { PelagoProposalsAndAuditCard } from './PelagoProposalsAndAuditCard'
import type { PelagoOrgRpcTarget, PelagoOrgStateSnapshot } from './pelago-org-client'

export function PelagoOrgPanel({
  target,
  bots,
  state,
  loading,
  error,
  onRefresh
}: {
  target: PelagoOrgRpcTarget
  bots: readonly Bot[]
  state: PelagoOrgStateSnapshot | null
  loading: boolean
  error: string | null
  onRefresh: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const botNameById = useMemo(() => new Map(bots.map((bot) => [bot.id, bot.name])), [bots])

  if (loading && !state) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-lg border border-border bg-muted/20 py-10 text-xs text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        <span>{t('ztc.org.loading', 'Loading organization hierarchy…')}</span>
      </div>
    )
  }

  if (error && !state) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-xs text-destructive">
        <div className="flex items-center gap-2">
          <AlertCircle className="size-4 shrink-0" />
          <span>{error}</span>
        </div>
        <Button size="xs" variant="outline" onClick={() => void onRefresh()}>
          <RefreshCw className="size-3" />
          <span>{t('ztc.commandCenter.retry', 'Retry')}</span>
        </Button>
      </div>
    )
  }

  const resolvedPolicy = state?.governancePolicy ?? 'balanced'

  return (
    <div className="flex flex-col gap-4">
      {error ? (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
          <div className="flex items-center gap-2">
            <AlertCircle className="size-4 shrink-0" />
            <span>{error}</span>
          </div>
          <Button size="xs" variant="outline" onClick={() => void onRefresh()}>
            <RefreshCw className="size-3" />
            <span>{t('ztc.commandCenter.retry', 'Retry')}</span>
          </Button>
        </div>
      ) : null}

      <PelagoGovernancePolicyCard
        target={target}
        policy={resolvedPolicy}
        timeoutMinutes={state?.defaultDelegationTimeoutMinutes ?? 15}
        chiefGroupTriage={state?.chiefGroupTriage ?? true}
        onSaved={onRefresh}
      />

      <PelagoOrgTreeCard
        target={target}
        bots={bots}
        tree={state?.tree ?? []}
        departments={state?.departments}
        orgTerminology={state?.orgTerminology}
        policy={resolvedPolicy}
        onChanged={onRefresh}
      />

      <PelagoProposalsAndAuditCard
        target={target}
        proposals={state?.pendingProposals ?? []}
        audits={state?.recentAudits ?? []}
        onChanged={onRefresh}
      />

      <PelagoDelegationsCard
        target={target}
        delegations={state?.delegations ?? []}
        botNameById={botNameById}
        onChanged={onRefresh}
      />
    </div>
  )
}
