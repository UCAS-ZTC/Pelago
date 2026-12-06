// Top-level Pelago Company Org & Governance panel: Pyramid Org Chart first, compact governance/terminology bar above.
import { useMemo, useState } from 'react'
import {
  AlertCircle,
  Building2,
  GitBranch,
  Loader2,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHostOffline } from '@/lib/bot-host-views'
import type { Bot } from '../../../../shared/bot-types'
import {
  LOCAL_EXECUTION_HOST_ID,
  normalizeExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { PelagoGovernancePolicyCard } from './PelagoGovernancePolicyCard'
import { PelagoOrgChartCanvas } from './PelagoOrgChartCanvas'
import { PelagoOrgOpsDock } from './PelagoOrgOpsDock'
import { PelagoOrgTerminologyDialog } from './PelagoOrgTerminologyDialog'
import { PelagoOrgTreeCard } from './PelagoOrgTreeCard'
import type { PelagoOrgRpcTarget, PelagoOrgStateSnapshot } from './pelago-org-client'
import { usePelagoOrgTerminology } from './pelago-org-display'
import { ACTIVE_DELEGATION_STATUSES } from './pelago-org-pyramid-metrics'

export function PelagoOrgPanel({
  hostId,
  target,
  refreshSeq = 0,
  bots,
  state,
  loading,
  error,
  onRefresh
}: {
  hostId: string
  target: PelagoOrgRpcTarget
  refreshSeq?: number
  bots: readonly Bot[]
  state: PelagoOrgStateSnapshot | null
  loading: boolean
  error: string | null
  onRefresh: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const hostOffline = useBotHostOffline(normalizeExecutionHostId(hostId) ?? LOCAL_EXECUTION_HOST_ID)
  const terms = usePelagoOrgTerminology(state?.orgTerminology, hostId)
  const botNameById = useMemo(() => new Map(bots.map((bot) => [bot.id, bot.name])), [bots])
  const [viewMode, setViewMode] = useState<'pyramid' | 'list'>('pyramid')
  const [zoom, setZoom] = useState(1)
  const [autoFit, setAutoFit] = useState(true)
  const [collapsedDeptIds, setCollapsedDeptIds] = useState<Set<string>>(() => new Set())
  const [policyExpanded, setPolicyExpanded] = useState(false)
  const [termsOpen, setTermsOpen] = useState(false)
  const [auditOpenOverride, setAuditOpenOverride] = useState<boolean | null>(null)
  const [delegationsOpenOverride, setDelegationsOpenOverride] = useState<boolean | null>(null)
  const [efficiencyOpen, setEfficiencyOpen] = useState(false)
  const [finopsOpen, setFinopsOpen] = useState(false)

  if (loading && !state) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-lg border border-border bg-muted/20 py-10 text-xs text-muted-foreground">
        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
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
  const timeoutMinutes = state?.defaultDelegationTimeoutMinutes ?? 15
  const chiefGroupTriage = state?.chiefGroupTriage ?? true
  const pendingProposals = state?.pendingProposals ?? []
  const recentAudits = state?.recentAudits ?? []
  const delegations = state?.delegations ?? []
  const departments = state?.departments ?? []
  const activeDelegations = delegations.filter((d) =>
    ACTIVE_DELEGATION_STATUSES.has(d.status)
  ).length
  const showAudit = auditOpenOverride ?? pendingProposals.length > 0
  const showDelegations = delegationsOpenOverride ?? activeDelegations > 0

  const policyBadgeText =
    resolvedPolicy === 'autonomous'
      ? t('ztc.org.policy.shortAutonomous', 'Mode B · Autonomous')
      : resolvedPolicy === 'approval'
        ? t('ztc.org.policy.shortApproval', 'Mode C · Approval First')
        : t('ztc.org.policy.shortBalanced', 'Mode A · Balanced')

  return (
    <div className="flex flex-col gap-3">
      {error ? (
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
      ) : null}

      {/* Sleek compact governance & terminology bar so the Pyramid Org Chart owns the first screen */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/80 bg-card/80 px-3 py-2 text-2xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex items-center gap-1.5 font-medium text-foreground">
            <ShieldCheck className="size-3.5 text-primary" />
            <span>{policyBadgeText}</span>
          </span>
          <span className="text-muted-foreground">·</span>
          <span className="text-muted-foreground tabular-nums">
            {t('ztc.org.strip.timeout', 'Watchdog {{min}}m', { min: timeoutMinutes })}
          </span>
          <span className="text-muted-foreground">·</span>
          <span className="text-muted-foreground">
            {chiefGroupTriage
              ? t('ztc.org.strip.triageOn', 'Leader triage on')
              : t('ztc.org.strip.triageOff', 'All-member replies')}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <Button size="xs" variant="outline" onClick={() => setTermsOpen(true)}>
            <Building2 className="size-3" />
            <span>
              {t('ztc.org.terms.btnLabel', 'Terminology ({{chief}})', { chief: terms.chiefLabel })}
            </span>
          </Button>
          <Button
            size="xs"
            variant={policyExpanded ? 'secondary' : 'outline'}
            aria-expanded={policyExpanded}
            onClick={() => setPolicyExpanded((v) => !v)}
          >
            <SlidersHorizontal className="size-3" />
            <span>{t('ztc.org.strip.governanceBtn', 'Governance')}</span>
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={loading}
            aria-label={t('ztc.commandCenter.refresh', 'Refresh dashboard')}
            onClick={() => void onRefresh()}
          >
            <RefreshCw className={loading ? 'size-3 animate-spin' : 'size-3'} aria-hidden />
          </Button>
        </div>
      </div>

      {policyExpanded ? (
        <PelagoGovernancePolicyCard
          hostId={hostId}
          target={target}
          policy={resolvedPolicy}
          timeoutMinutes={timeoutMinutes}
          chiefGroupTriage={chiefGroupTriage}
          onSaved={onRefresh}
        />
      ) : null}

      {viewMode === 'pyramid' ? (
        <PelagoOrgChartCanvas
          hostId={hostId}
          target={target}
          bots={bots}
          tree={state?.tree ?? []}
          departments={departments}
          delegations={delegations}
          policy={resolvedPolicy}
          terms={terms}
          rawTerminology={state?.orgTerminology}
          viewMode={viewMode}
          zoom={zoom}
          autoFit={autoFit}
          collapsedDeptIds={collapsedDeptIds}
          onZoomChange={setZoom}
          onAutoFitChange={setAutoFit}
          onCollapsedDeptIdsChange={setCollapsedDeptIds}
          onViewModeChange={setViewMode}
          onChanged={onRefresh}
        />
      ) : (
        <div className="flex flex-col gap-2">
          <div className="flex justify-end">
            <Button size="xs" variant="outline" onClick={() => setViewMode('pyramid')}>
              <GitBranch className="size-3" />
              <span>{t('ztc.org.pyramid.backToGraph', 'Back to Org Chart')}</span>
            </Button>
          </div>
          <PelagoOrgTreeCard
            target={target}
            bots={bots}
            tree={state?.tree ?? []}
            departments={departments}
            orgTerminology={state?.orgTerminology}
            policy={resolvedPolicy}
            onChanged={onRefresh}
          />
        </div>
      )}

      <PelagoOrgOpsDock
        hostId={hostId}
        target={target}
        hostOffline={hostOffline}
        refreshSeq={refreshSeq}
        bots={bots}
        botNameById={botNameById}
        departments={departments}
        pendingProposals={pendingProposals}
        recentAudits={recentAudits}
        delegations={delegations}
        activeDelegations={activeDelegations}
        showAudit={showAudit}
        showDelegations={showDelegations}
        efficiencyOpen={efficiencyOpen}
        finopsOpen={finopsOpen}
        onToggleAudit={() => setAuditOpenOverride(!showAudit)}
        onToggleDelegations={() => setDelegationsOpenOverride(!showDelegations)}
        onToggleEfficiency={() => setEfficiencyOpen((v) => !v)}
        onToggleFinops={() => setFinopsOpen((v) => !v)}
        onRefresh={onRefresh}
      />

      <PelagoOrgTerminologyDialog
        open={termsOpen}
        hostId={hostId}
        target={target}
        initial={state?.orgTerminology}
        onClose={() => setTermsOpen(false)}
        onSaved={onRefresh}
      />
    </div>
  )
}
