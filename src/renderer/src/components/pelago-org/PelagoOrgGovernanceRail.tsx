// Wide-viewport right governance & FinOps rail (Overview | Approvals | FinOps) for PelagoOrgPanel.
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoModelFinopsSummary } from '../../../../shared/ztc-bots/pelago-model-finops-types'
import { PelagoDelegationsCard } from './PelagoDelegationsCard'
import { PelagoDepartmentEfficiencyCard } from './PelagoDepartmentEfficiencyCard'
import { PelagoManagerApprovals } from './PelagoManagerApprovals'
import { PelagoModelFinopsCard } from './PelagoModelFinopsCard'
import { PelagoOrgNeedsActionSection, useNeedsActionCount } from './PelagoOrgNeedsActionSection'
import { PelagoOrgRailOverviewTab } from './PelagoOrgRailOverviewTab'
import { PelagoProposalsAndAuditCard } from './PelagoProposalsAndAuditCard'
import type { PelagoOrgRpcTarget, PelagoOrgStateSnapshot } from './pelago-org-client'
import type {
  PelagoOrgRailFocusSection,
  PelagoOrgRailTab
} from './pelago-org-rail-navigation'

const TAB_ORDER: readonly PelagoOrgRailTab[] = ['overview', 'approvals', 'finops']
export function PelagoOrgGovernanceRail({
  hostId,
  target,
  hostOffline,
  orgState,
  isCompanyDesk,
  fillHeight = false,
  activeTab: controlledTab,
  focusRequest,
  onSelectTab,
  refreshSeq,
  finops,
  bots,
  botNameById,
  departments,
  pendingProposals,
  managerApprovals,
  recentAudits,
  delegations,
  activeDelegations,
  onRefresh,
  onFinopsMutated
}: {
  hostId: string
  target: PelagoOrgRpcTarget
  hostOffline: boolean
  orgState: PelagoOrgStateSnapshot | null
  isCompanyDesk: boolean
  fillHeight?: boolean
  activeTab?: PelagoOrgRailTab
  focusRequest?: { section: PelagoOrgRailFocusSection; nonce: number } | null
  onSelectTab?: (tab: PelagoOrgRailTab) => void
  refreshSeq: number
  finops: PelagoModelFinopsSummary | null
  bots: readonly Bot[]
  botNameById: ReadonlyMap<string, string>
  departments: readonly PelagoDepartmentRecord[]
  pendingProposals: PelagoOrgStateSnapshot['pendingProposals']
  managerApprovals?: PelagoOrgStateSnapshot['managerApprovals']
  recentAudits: PelagoOrgStateSnapshot['recentAudits']
  delegations: readonly PelagoDelegationRecord[]
  activeDelegations: number
  onRefresh: () => Promise<void>
  onFinopsMutated: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const baseId = useId()
  const [uncontrolledTab, setUncontrolledTab] = useState<PelagoOrgRailTab>(
    controlledTab ?? 'overview'
  )
  const activeTab = controlledTab ?? uncontrolledTab
  const [visited, setVisited] = useState<{ approvals: boolean; finops: boolean }>(() => ({
    approvals: activeTab === 'approvals',
    finops: activeTab === 'finops'
  }))
  const tabRefs = useRef<Partial<Record<PelagoOrgRailTab, HTMLButtonElement | null>>>({})
  const panelRef = useRef<HTMLDivElement>(null)

  const approvalsMounted = visited.approvals || activeTab === 'approvals'
  const finopsMounted = visited.finops || activeTab === 'finops'
  if (activeTab === 'approvals' && !visited.approvals) {
    setVisited((prev) => ({ ...prev, approvals: true }))
  } else if (activeTab === 'finops' && !visited.finops) {
    setVisited((prev) => ({ ...prev, finops: true }))
  }

  useEffect(() => {
    if (!focusRequest || activeTab !== 'approvals') {
      return
    }
    const raf = requestAnimationFrame(() => {
      const targetEl = panelRef.current?.querySelector<HTMLElement>(
        `[data-pelago-rail-section="${focusRequest.section}"]`
      )
      targetEl?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
    })
    return () => cancelAnimationFrame(raf)
  }, [activeTab, focusRequest])

  const selectTab = (next: PelagoOrgRailTab, focusTab = false) => {
    if (controlledTab === undefined) {
      setUncontrolledTab(next)
    }
    onSelectTab?.(next)
    if (next === 'approvals' && !visited.approvals) {
      setVisited((prev) => ({ ...prev, approvals: true }))
    } else if (next === 'finops' && !visited.finops) {
      setVisited((prev) => ({ ...prev, finops: true }))
    }
    if (panelRef.current) {
      panelRef.current.scrollTop = 0
    }
    if (focusTab) {
      requestAnimationFrame(() => tabRefs.current[next]?.focus())
    }
  }

  const needsAction = useNeedsActionCount({ hostId, target, bots, orgState, offline: hostOffline })
  const nonCanceledCount = useMemo(
    () => delegations.filter((d) => d.status !== 'canceled').length,
    [delegations]
  )
  const hasEfficiency = departments.length > 0 || nonCanceledCount > 0

  const tabs: readonly { id: PelagoOrgRailTab; label: string; count?: number }[] = [
    { id: 'overview', label: t('pelago.org.rail.overview', 'Overview') },
    {
      id: 'approvals',
      label: t('pelago.org.rail.approvals', 'Needs your action'),
      count: needsAction > 0 ? needsAction : undefined
    },
    { id: 'finops', label: t('pelago.org.rail.finops', 'Cost') }
  ]

  const onTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, current: PelagoOrgRailTab) => {
    const idx = TAB_ORDER.indexOf(current)
    let next: PelagoOrgRailTab | null = null
    if (event.key === 'ArrowRight') {
      next = TAB_ORDER[(idx + 1) % TAB_ORDER.length] ?? null
    } else if (event.key === 'ArrowLeft') {
      next = TAB_ORDER[(idx - 1 + TAB_ORDER.length) % TAB_ORDER.length] ?? null
    } else if (event.key === 'Home') {
      next = TAB_ORDER[0] ?? null
    } else if (event.key === 'End') {
      next = TAB_ORDER.at(-1) ?? null
    }
    if (next) {
      event.preventDefault()
      selectTab(next, true)
    }
  }

  return (
    <aside
      data-pelago-org-governance-rail=""
      aria-label={t('pelago.org.rail.aria', 'Organization settings and cost panel')}
      className={cn(
        'flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-muted/20 shadow-xs',
        fillHeight
          ? 'h-full min-h-0'
          : cn(
              'sticky top-0',
              isCompanyDesk
                ? 'max-h-[calc(100dvh-8.5rem-var(--pelago-floating-bar-reserve,0px))]'
                : 'max-h-[calc(100dvh-11.5rem-var(--pelago-floating-bar-reserve,0px))]'
            )
      )}
    >
      <div
        role="tablist"
        aria-label={t('pelago.org.rail.tabsAria', 'Governance rail sections')}
        className="grid shrink-0 grid-cols-3 border-b border-border bg-card/85 px-1.5 pt-1.5"
      >
        {tabs.map((tab) => {
          const selected = activeTab === tab.id
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[tab.id] = el
              }}
              id={`${baseId}-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={selected ? `${baseId}-panel-${tab.id}` : undefined}
              tabIndex={selected ? 0 : -1}
              onKeyDown={(e) => onTabKeyDown(e, tab.id)}
              onClick={() => selectTab(tab.id)}
              className={cn(
                'relative inline-flex min-w-0 items-center justify-center gap-1 rounded-t-md px-1.5 py-2 text-2xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                selected
                  ? 'text-foreground after:absolute after:right-2 after:bottom-0 after:left-2 after:h-0.5 after:rounded-full after:bg-primary'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <span className="truncate">{tab.label}</span>
              {tab.count !== undefined ? (
                <span className="shrink-0 rounded-full bg-primary/15 px-1.5 text-3xs font-semibold text-foreground tabular-nums">
                  {tab.count > 99 ? '99+' : tab.count}
                </span>
              ) : null}
            </button>
          )
        })}
      </div>

      <div
        ref={panelRef}
        id={`${baseId}-panel-${activeTab}`}
        role="tabpanel"
        tabIndex={0}
        aria-labelledby={`${baseId}-tab-${activeTab}`}
        className="scrollbar-sleek @container min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto p-2.5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset [&_[data-slot=card]]:border-border [&_[data-slot=card-content]]:px-3 [&_[data-slot=card-header]]:px-3"
      >
        <PelagoOrgRailOverviewTab
          visible={activeTab === 'overview'}
          pendingProposalCount={pendingProposals.length}
          recentAuditCount={recentAudits.length}
          delegations={delegations}
          activeDelegations={activeDelegations}
          nonCanceledCount={nonCanceledCount}
          hasEfficiency={hasEfficiency}
          botNameById={botNameById}
          finops={finops}
          onSelectTab={selectTab}
        />

        {approvalsMounted ? (
          <div className={activeTab === 'approvals' ? 'flex min-w-0 flex-col gap-3' : 'hidden'}>
            <PelagoOrgNeedsActionSection
              hostId={hostId}
              target={target}
              bots={bots}
              orgState={orgState}
              offline={hostOffline}
              refreshSeq={refreshSeq}
              onRefresh={onRefresh}
            />
            <div data-pelago-rail-section="proposals" className="min-w-0">
              <PelagoProposalsAndAuditCard
                key={hostId}
                target={target}
                proposals={pendingProposals}
                audits={recentAudits}
                delegations={delegations}
                sections="proposals"
                onChanged={onRefresh}
              />
            </div>
            <PelagoManagerApprovals
              key={`${hostId}:managers`}
              target={target}
              approvals={managerApprovals}
              botNameById={botNameById}
              delegations={delegations}
              onChanged={onRefresh}
            />
            <div data-pelago-rail-section="delegations" className="min-w-0">
              <PelagoDelegationsCard
                key={hostId}
                target={target}
                delegations={delegations}
                botNameById={botNameById}
                onChanged={onRefresh}
              />
            </div>
            <div data-pelago-rail-section="audit" className="min-w-0">
              <PelagoProposalsAndAuditCard
                key={hostId}
                target={target}
                proposals={pendingProposals}
                audits={recentAudits}
                botNameById={botNameById}
                sections="audit"
                onChanged={onRefresh}
              />
            </div>
            {hasEfficiency ? (
              <PelagoDepartmentEfficiencyCard
                hostId={hostId}
                target={target}
                departments={departments}
                bots={bots}
                delegations={delegations}
                onOpenOrgChart={undefined}
              />
            ) : null}
          </div>
        ) : null}

        {finopsMounted ? (
          <div className={activeTab === 'finops' ? 'block min-w-0' : 'hidden'}>
            <PelagoModelFinopsCard
              key={hostId}
              target={target}
              botNameById={botNameById}
              bots={bots}
              offline={hostOffline}
              refreshSeq={refreshSeq}
              onMutated={onFinopsMutated}
            />
          </div>
        ) : null}
      </div>
    </aside>
  )
}
