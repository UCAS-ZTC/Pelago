// Responsive 3-column bottom Ops Dock for the Team & Pyramid Org War Room (Approvals, Delegations, FinOps).
import { useMemo } from 'react'
import { BarChart3, ChevronDown, ChevronRight, Coins, History, ListChecks } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { finopsPeriodOf } from '../../../../shared/ztc-bots/pelago-finops-period'
import type { PelagoModelFinopsSummary } from '../../../../shared/ztc-bots/pelago-model-finops-types'
import { PelagoDelegationsCard } from './PelagoDelegationsCard'
import { PelagoDepartmentEfficiencyCard } from './PelagoDepartmentEfficiencyCard'
import { PelagoManagerApprovals } from './PelagoManagerApprovals'
import { PelagoModelFinopsCard } from './PelagoModelFinopsCard'
import { PelagoOrgNeedsActionSection } from './PelagoOrgNeedsActionSection'
import { PelagoProposalsAndAuditCard } from './PelagoProposalsAndAuditCard'
import { finopsPeriodLabel } from './pelago-finops-period-label'
import type { PelagoOrgRpcTarget, PelagoOrgStateSnapshot } from './pelago-org-client'
import {
  formatHonestFinopsSavings,
  formatTransparentFinopsHeadline
} from './pelago-finops-display'
import {
  computeFinopsTierShares,
  computeNormalizedBarWidths,
  FINOPS_TIER_FILL,
  usePelagoFinopsPreview
} from './use-pelago-finops-preview'

export function PelagoOrgOpsDock({
  hostId,
  target,
  hostOffline,
  orgState,
  refreshSeq,
  finops: providedFinops,
  bots,
  botNameById,
  departments,
  pendingProposals,
  managerApprovals,
  recentAudits,
  delegations,
  activeDelegations,
  showAudit,
  showDelegations,
  efficiencyOpen,
  finopsOpen,
  onToggleAudit,
  onToggleDelegations,
  onToggleEfficiency,
  onToggleFinops,
  onRefresh,
  onFinopsMutated
}: {
  hostId: string
  target: PelagoOrgRpcTarget
  hostOffline: boolean
  orgState: PelagoOrgStateSnapshot | null
  refreshSeq: number
  finops?: PelagoModelFinopsSummary | null
  bots: readonly Bot[]
  botNameById: ReadonlyMap<string, string>
  departments: readonly PelagoDepartmentRecord[]
  pendingProposals: PelagoOrgStateSnapshot['pendingProposals']
  managerApprovals?: PelagoOrgStateSnapshot['managerApprovals']
  recentAudits: PelagoOrgStateSnapshot['recentAudits']
  delegations: readonly PelagoDelegationRecord[]
  activeDelegations: number
  showAudit: boolean
  showDelegations: boolean
  efficiencyOpen: boolean
  finopsOpen: boolean
  onToggleAudit: () => void
  onToggleDelegations: () => void
  onToggleEfficiency: () => void
  onToggleFinops: () => void
  onRefresh: () => Promise<void>
  onFinopsMutated?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const nonCanceledCount = useMemo(
    () => delegations.filter((d) => d.status !== 'canceled').length,
    [delegations]
  )
  const hasEfficiency = departments.length > 0 || nonCanceledCount > 0
  const { data: fetchedFinops } = usePelagoFinopsPreview({
    hostId,
    target,
    offline: hostOffline || providedFinops !== undefined,
    scope: 'company',
    refreshSeq
  })
  const finops = providedFinops !== undefined ? providedFinops : fetchedFinops
  const tierShares = useMemo(() => (finops ? computeFinopsTierShares(finops) : []), [finops])
  const barSegments = useMemo(() => computeNormalizedBarWidths(tierShares), [tierShares])
  const finopsCompactLine = useMemo(
    () => (finops ? formatTransparentFinopsHeadline(finops, t).compactLine : '$0.00'),
    [finops, t]
  )
  const savings = useMemo(
    () => (finops ? formatHonestFinopsSavings(finops, t) : null),
    [finops, t]
  )

  const periodLabel = finopsPeriodLabel(finopsPeriodOf(finops), t)

  return (
    <section
      data-pelago-org-ops-dock=""
      aria-label={t('ztc.org.dock.regionAria', 'Organization operations dock')}
      className="flex flex-col gap-3"
    >
      <div className="grid grid-cols-1 gap-3 @[34rem]/team-pane:grid-cols-2 @[54rem]/team-pane:grid-cols-3">
        <button
          type="button"
          aria-expanded={showAudit}
          onClick={onToggleAudit}
          className={cn(
            'flex flex-col justify-between gap-2.5 rounded-xl border bg-card p-3.5 text-left shadow-xs transition-colors outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
            showAudit ? 'border-primary/60' : 'border-border'
          )}
        >
          <span className="flex w-full items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-2 text-xs font-semibold text-foreground">
              <History className="size-3.5 shrink-0 text-primary" aria-hidden />
              <span className="truncate">
                {t('ztc.org.strip.auditSummary', 'Approvals and changes')}
              </span>
            </span>
            {showAudit ? (
              <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            ) : (
              <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            )}
          </span>
          <span className="flex w-full items-end justify-between gap-2">
            <span className="text-2xs text-muted-foreground tabular-nums">
              {t('ztc.org.dock.pendingSubtitle', '{{pending}} to approve · {{logs}} changes', {
                pending: pendingProposals.length,
                logs: recentAudits.length,
                count: recentAudits.length,
                defaultValue_one: '{{pending}} to approve · {{logs}} change'
              })}
            </span>
            <Badge variant={pendingProposals.length > 0 ? 'default' : 'secondary'}>
              {pendingProposals.length}
            </Badge>
          </span>
        </button>

        <div
          className={cn(
            'flex flex-col justify-between gap-2 rounded-xl border bg-card p-3.5 shadow-xs transition-colors motion-reduce:transition-none',
            showDelegations || efficiencyOpen ? 'border-primary/60' : 'border-border'
          )}
        >
          <button
            type="button"
            aria-expanded={showDelegations}
            onClick={onToggleDelegations}
            className="-m-1.5 flex flex-1 flex-col justify-between gap-2.5 rounded-lg p-1.5 text-left outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex w-full items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2 text-xs font-semibold text-foreground">
                <ListChecks className="size-3.5 shrink-0 text-ztc-chart-2" aria-hidden />
                <span className="truncate">
                  {t('ztc.org.strip.delegationsSummary', 'Recent tasks')}
                </span>
              </span>
              {showDelegations ? (
                <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              ) : (
                <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              )}
            </span>
            <span className="flex w-full items-end justify-between gap-2">
              <span className="text-2xs text-muted-foreground tabular-nums">
                {t('ztc.org.dock.delegationsSubtitle', '{{active}} in progress · {{total}} recent', {
                  active: activeDelegations,
                  total: delegations.length
                })}
              </span>
              <Badge variant={activeDelegations > 0 ? 'default' : 'secondary'}>
                {activeDelegations}
              </Badge>
            </span>
          </button>
          {hasEfficiency ? (
            <div className="flex items-center justify-end border-t border-border/60 pt-2">
              <Button
                size="xs"
                variant={efficiencyOpen ? 'secondary' : 'ghost'}
                aria-expanded={efficiencyOpen}
                onClick={onToggleEfficiency}
              >
                <BarChart3 className="size-3" aria-hidden />
                <span>
                  {t('ztc.org.dock.efficiencyBtn', 'Efficiency ({{count}})', {
                    count: nonCanceledCount
                  })}
                </span>
              </Button>
            </div>
          ) : null}
        </div>

        <button
          type="button"
          aria-expanded={finopsOpen}
          onClick={onToggleFinops}
          className={cn(
            'flex flex-col justify-between gap-2.5 rounded-xl border bg-card p-3.5 text-left shadow-xs transition-colors outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none @[34rem]/team-pane:col-span-2 @[54rem]/team-pane:col-span-1',
            finopsOpen ? 'border-primary/60' : 'border-border'
          )}
        >
          <span className="flex w-full items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-2 text-xs font-semibold text-foreground">
              <Coins className="size-3.5 shrink-0 text-ztc-chart-3" aria-hidden />
              <span className="truncate">
                {t('ztc.finops.title', 'Model use and cost')}
              </span>
            </span>
            {finopsOpen ? (
              <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            ) : (
              <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            )}
          </span>
          <span className="flex w-full flex-col gap-1.5">
            {finops && finops.totalCalls > 0 ? (
              <>
                <span
                  className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted"
                  aria-hidden
                >
                  {barSegments.map(({ share, widthPct }) => (
                    <span
                      key={share.tier}
                      className="block h-full"
                      style={{
                        width: `${widthPct}%`,
                        backgroundColor: FINOPS_TIER_FILL[share.tier]
                      }}
                    />
                  ))}
                </span>
                <span className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
                  <span className="min-w-0 truncate text-2xs text-muted-foreground tabular-nums">
                    {t('ztc.org.dock.finopsSubtitle', '{{period}}: {{spend}} · {{calls}} calls', {
                      period: periodLabel,
                      spend: finopsCompactLine,
                      calls: finops.totalCalls
                    })}
                  </span>
                  {savings?.compactBadge ? (
                    <Badge
                      variant={savings.kind === 'saved' ? 'secondary' : 'outline'}
                      className="shrink-0"
                      title={savings.tooltip ?? undefined}
                    >
                      {savings.compactBadge}
                    </Badge>
                  ) : null}
                </span>
              </>
            ) : (
              <span className="flex items-center justify-between gap-2">
                <span className="text-2xs text-muted-foreground">
                  {t('ztc.finops.stripHint', 'Use · savings · budget')}
                </span>
                <Badge variant="secondary">{periodLabel}</Badge>
              </span>
            )}
          </span>
        </button>
      </div>

      <PelagoOrgNeedsActionSection
        hostId={hostId}
        target={target}
        bots={bots}
        orgState={orgState}
        offline={hostOffline}
        refreshSeq={refreshSeq}
        onRefresh={onRefresh}
      />

      {showAudit ? (
        <>
          <PelagoProposalsAndAuditCard
            key={hostId}
            target={target}
            proposals={pendingProposals}
            audits={recentAudits}
            delegations={delegations}
            botNameById={botNameById}
            onChanged={onRefresh}
          />
          <PelagoManagerApprovals
            key={`${hostId}:managers`}
            target={target}
            approvals={managerApprovals}
            botNameById={botNameById}
            delegations={delegations}
            onChanged={onRefresh}
          />
        </>
      ) : null}

      {showDelegations ? (
        <PelagoDelegationsCard
          key={hostId}
          target={target}
          delegations={delegations}
          botNameById={botNameById}
          onChanged={onRefresh}
        />
      ) : null}

      {hasEfficiency && efficiencyOpen ? (
        <PelagoDepartmentEfficiencyCard
          hostId={hostId}
          target={target}
          departments={departments}
          bots={bots}
          delegations={delegations}
          onOpenOrgChart={undefined}
        />
      ) : null}

      {finopsOpen ? (
        <PelagoModelFinopsCard
          key={hostId}
          target={target}
          botNameById={botNameById}
          bots={bots}
          offline={hostOffline}
          refreshSeq={refreshSeq}
          onMutated={onFinopsMutated}
        />
      ) : null}
    </section>
  )
}
