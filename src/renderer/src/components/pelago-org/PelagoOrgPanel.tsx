// Top-level Pelago Company Org & Governance panel: Pyramid Org Chart, single-row TopBar controls & adaptive Governance Rail.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertCircle, Loader2, RefreshCw, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { cn } from '@/lib/class-names'
import { usePanelBesideDrawer } from '@/pelago-shell/employee-drawer-dock'
import { usePelagoTopBarMounted, usePelagoTopBarSlots } from '@/pelago-shell/pelago-topbar-context'
import type { Bot } from '../../../../shared/bot-types'
import {
  LOCAL_EXECUTION_HOST_ID,
  normalizeExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { PelagoDepartmentEditorDialog } from './PelagoDepartmentEditorDialog'
import { PelagoGovernancePolicySection } from './PelagoGovernancePolicySection'
import { PelagoOrgChartCanvas } from './PelagoOrgChartCanvas'
import { PelagoOrgCompactStrip } from './PelagoOrgCompactStrip'
import { PelagoOrgGovernanceRail } from './PelagoOrgGovernanceRail'
import { PelagoOrgOpsDock } from './PelagoOrgOpsDock'
import {
  PelagoOrgSearchJumpBar,
  usePelagoOrgSearchJumpState
} from './PelagoOrgSearchJumpBar'
import { PelagoOrgTerminologyDialog } from './PelagoOrgTerminologyDialog'
import { PelagoHotspotTeamDialog } from './PelagoHotspotTeamDialog'
import {
  ORG_TOPBAR_MIN_WIDTH,
  ORG_TOPBAR_POLICY_PILL_WIDTH,
  PelagoOrgTopBarControls
} from './PelagoOrgTopBarControls'
import { PelagoOrgTreeCard } from './PelagoOrgTreeCard'
import type { PelagoOrgRpcTarget, PelagoOrgStateSnapshot } from './pelago-org-client'
import { usePelagoOrgTerminology } from './pelago-org-display'
import {
  PelagoOrgSearchJumpContext,
  usePersistedOrgPanelState
} from './pelago-org-panel-state'
import { PELAGO_DEFAULT_DELEGATION_TIMEOUT_MINUTES } from '../../../../shared/ztc-bots/pelago-org-schema'
import { countDelegationsInProgress, isDelegationOpen } from '../../../../shared/ztc-bots/pelago-delegation-in-progress'
import {
  consumePelagoOrgRailNavigation,
  usePendingPelagoOrgRailNavigation,
  type PelagoOrgRailFocusSection
} from './pelago-org-rail-navigation'
import { usePelagoFinopsPreview } from './use-pelago-finops-preview'

const WIDE_RAIL_MIN_WIDTH = 1040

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
  const isCompanyDesk = usePelagoTopBarMounted()
  const topBarSlots = usePelagoTopBarSlots()
  const topBarInnerWidth = topBarSlots.availableWidth
  const [panelEl, setPanelEl] = useState<HTMLDivElement | null>(null)
  const { drawerDocked, panelWidth } = usePanelBesideDrawer(panelEl)

  const hostOffline = useBotHostOffline(normalizeExecutionHostId(hostId) ?? LOCAL_EXECUTION_HOST_ID)
  const terms = usePelagoOrgTerminology(state?.orgTerminology, hostId)
  const botNameById = useMemo(() => new Map(bots.map((bot) => [bot.id, bot.name])), [bots])
  const pendingRailNav = usePendingPelagoOrgRailNavigation()
  const panelState = usePersistedOrgPanelState(pendingRailNav?.tab)
  const { viewMode, setViewMode, zoom, setZoom, autoFit, setAutoFit, collapsedDeptIds, setCollapsedDeptIds, railTab, setRailTab } = panelState
  const [createDeptParentId, setCreateDeptParentId] = useState<string | null>()
  const [policyExpanded, setPolicyExpanded] = useState(false)
  const [termsOpen, setTermsOpen] = useState(false)
  const [hotspotTeamOpen, setHotspotTeamOpen] = useState(false)
  const { searchQuery, setSearchQuery, deptNameById, searchJumpContextValue, handleSearchJump } =
    usePelagoOrgSearchJumpState({
      bots,
      departments: state?.departments,
      setCollapsedDeptIds
    })
  const [railFocusRequest, setRailFocusRequest] = useState<{
    section: PelagoOrgRailFocusSection
    nonce: number
  } | null>(() =>
    pendingRailNav?.focus ? { section: pendingRailNav.focus, nonce: pendingRailNav.nonce } : null
  )
  const [auditOpenOverride, setAuditOpenOverride] = useState<boolean | null>(() =>
    pendingRailNav?.tab === 'approvals' && pendingRailNav.focus !== 'delegations' ? true : null
  )
  const [delegationsOpenOverride, setDelegationsOpenOverride] = useState<boolean | null>(() =>
    pendingRailNav?.tab === 'approvals' && pendingRailNav.focus !== 'proposals' ? true : null
  )
  const [efficiencyOpen, setEfficiencyOpen] = useState(false)
  const [finopsOpen, setFinopsOpen] = useState(() => pendingRailNav?.tab === 'finops')
  const [previewFinopsSeq, setPreviewFinopsSeq] = useState(0)
  const [cardRefreshSeq, setCardRefreshSeq] = useState(0)

  useEffect(() => {
    if (!pendingRailNav) {
      return
    }
    setRailTab(pendingRailNav.tab)
    if (pendingRailNav.focus) {
      setRailFocusRequest({ section: pendingRailNav.focus, nonce: pendingRailNav.nonce })
    }
    if (pendingRailNav.tab === 'approvals') {
      if (pendingRailNav.focus === 'delegations') {
        setDelegationsOpenOverride(true)
      } else if (pendingRailNav.focus === 'proposals') {
        setAuditOpenOverride(true)
      } else {
        setAuditOpenOverride(true)
        setDelegationsOpenOverride(true)
      }
    } else if (pendingRailNav.tab === 'finops') {
      setFinopsOpen(true)
    }
    consumePelagoOrgRailNavigation(pendingRailNav.nonce)
  }, [pendingRailNav, setRailTab])

  const combinedPreviewSeq = refreshSeq + previewFinopsSeq + cardRefreshSeq
  const combinedCardSeq = refreshSeq + cardRefreshSeq
  // Card-originated refresh/clear updates the parent 7d preview without bouncing back into the card's own effect.
  const bumpFinopsPreview = useCallback(() => setPreviewFinopsSeq((n) => n + 1), [])
  const handleRefreshAll = useCallback(async () => {
    setCardRefreshSeq((n) => n + 1)
    await onRefresh()
  }, [onRefresh])

  const { data: finops } = usePelagoFinopsPreview({
    hostId,
    target,
    offline: hostOffline || (!state && (loading || Boolean(error))),
    refreshSeq: combinedPreviewSeq
  })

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
          <AlertCircle className="size-4 shrink-0" aria-hidden />
          <span>{error}</span>
        </div>
        <Button size="xs" variant="outline" onClick={() => void handleRefreshAll()}>
          <RefreshCw className="size-3" aria-hidden />
          <span>{t('ztc.commandCenter.retry', 'Retry')}</span>
        </Button>
      </div>
    )
  }

  const resolvedPolicy = state?.governancePolicy ?? 'balanced'
  const timeoutMinutes =
    state?.defaultDelegationTimeoutMinutes ?? PELAGO_DEFAULT_DELEGATION_TIMEOUT_MINUTES
  const chiefGroupTriage = state?.chiefGroupTriage ?? true
  const pendingProposals = state?.pendingProposals ?? []
  const recentAudits = state?.recentAudits ?? []
  const delegations = state?.delegations ?? []
  const departments = state?.departments ?? []
  const activeDelegations = countDelegationsInProgress(delegations)
  const showAudit = auditOpenOverride ?? pendingProposals.length > 0
  const showDelegations = delegationsOpenOverride ?? delegations.some(isDelegationOpen)

  const policyBadgeText =
    resolvedPolicy === 'autonomous'
      ? t('ztc.org.policy.shortAutonomous', 'Employees decide on their own')
      : resolvedPolicy === 'approval'
        ? t('ztc.org.policy.shortApproval', 'Asks you before doing')
        : t('ztc.org.policy.shortBalanced', 'Ordinary work on its own, asks you about important things')
  const timeoutText = t('ztc.org.strip.timeout', 'Alert after {{min}} min', { min: timeoutMinutes })
  const triageText = chiefGroupTriage
    ? t('ztc.org.strip.triageOn', 'Lead replies first')
    : t('ztc.org.strip.triageOff', 'All-member replies')

  const waitingTopBarSlot =
    isCompanyDesk && (!topBarSlots.startEl || !topBarSlots.endEl || topBarInnerWidth === null)
  const portalControls =
    isCompanyDesk &&
    Boolean(topBarSlots.startEl && topBarSlots.endEl) &&
    topBarInnerWidth !== null &&
    topBarInnerWidth >= ORG_TOPBAR_MIN_WIDTH
  const policyInTopBar =
    portalControls && topBarInnerWidth !== null && topBarInnerWidth >= ORG_TOPBAR_POLICY_PILL_WIDTH
  const isWideRail = panelWidth !== null && panelWidth >= WIDE_RAIL_MIN_WIDTH
  const fillViewport = isWideRail && viewMode === 'pyramid'
  const statusMeta =
    portalControls && !policyInTopBar ? `${policyBadgeText} · ${timeoutText}` : undefined

  return (
    <div ref={setPanelEl} className={cn('flex flex-col gap-3', fillViewport && 'min-h-0 flex-1')}>
      <PelagoOrgTopBarControls
        enabled={portalControls}
        topBarInnerWidth={topBarInnerWidth ?? 0}
        viewMode={viewMode}
        policyBadgeText={policyBadgeText}
        timeoutMinutes={timeoutMinutes}
        chiefGroupTriage={chiefGroupTriage}
        terms={terms}
        policyExpanded={policyExpanded}
        loading={loading}
        onViewModeChange={setViewMode}
        onOpenTerms={() => setTermsOpen(true)}
        onOpenHotspotTeam={() => setHotspotTeamOpen(true)}
        onTogglePolicy={() => setPolicyExpanded((v) => !v)}
        onCreateDept={() => setCreateDeptParentId(null)}
        onRefresh={() => void handleRefreshAll()}
      />

      {error ? (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-xs text-destructive">
          <div className="flex items-center gap-2">
            <AlertCircle className="size-4 shrink-0" aria-hidden />
            <span>{error}</span>
          </div>
          <Button size="xs" variant="outline" onClick={() => void handleRefreshAll()}>
            <RefreshCw className="size-3" aria-hidden />
            <span>{t('ztc.commandCenter.retry', 'Retry')}</span>
          </Button>
        </div>
      ) : null}

      {!portalControls && !waitingTopBarSlot ? (
        <PelagoOrgCompactStrip
          viewMode={viewMode}
          policyBadgeText={policyBadgeText}
          timeoutText={timeoutText}
          triageText={triageText}
          terms={terms}
          policyExpanded={policyExpanded}
          loading={loading}
          onViewModeChange={setViewMode}
          onCreateDept={() => setCreateDeptParentId(null)}
          onOpenTerms={() => setTermsOpen(true)}
          onTogglePolicy={() => setPolicyExpanded((v) => !v)}
          onRefresh={() => void handleRefreshAll()}
        />
      ) : null}

      <PelagoGovernancePolicySection
        expanded={policyExpanded}
        onOpenPolicy={() => setPolicyExpanded(true)}
        hostId={hostId}
        target={target}
        policy={resolvedPolicy}
        timeoutMinutes={timeoutMinutes}
        chiefGroupTriage={chiefGroupTriage}
        onSaved={onRefresh}
      />

      <div
        className={cn(
          'grid grid-cols-1 gap-3',
          fillViewport && 'min-h-0 flex-1 grid-rows-[minmax(0,1fr)] items-stretch',
          isWideRail && !fillViewport && 'items-start',
          // An employee's settings beside the chart stand where the rail does.
          isWideRail && !drawerDocked && 'grid-cols-[minmax(0,1fr)_clamp(20rem,24%,28rem)]'
        )}
      >
        <div className={cn('flex min-w-0 flex-col gap-3', fillViewport && 'min-h-0')}>
          {bots.length + departments.length >= 6 ? (
            <PelagoOrgSearchJumpBar
              query={searchQuery}
              bots={bots}
              departments={departments}
              deptNameById={deptNameById}
              terms={terms}
              onQueryChange={setSearchQuery}
              onJump={handleSearchJump}
            />
          ) : null}
          <PelagoOrgSearchJumpContext.Provider value={searchJumpContextValue}>
            {viewMode === 'pyramid' ? (
              <PelagoOrgChartCanvas
                hostId={hostId}
                target={target}
                bots={bots}
                tree={state?.tree ?? []}
                departments={departments}
                delegations={delegations}
                terms={terms}
                rawTerminology={state?.orgTerminology}
                viewMode={viewMode}
                fillHeight={fillViewport}
                hideHeader={portalControls || waitingTopBarSlot}
                statusMeta={statusMeta}
                suppressCreateDeptDialog
                createDeptParentId={createDeptParentId}
                onCreateDeptParentIdChange={setCreateDeptParentId}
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
                {statusMeta ? (
                  <div className="flex items-center gap-1.5 rounded-lg border border-border/70 bg-card/70 px-3 py-1.5 text-3xs text-muted-foreground tabular-nums">
                    <ShieldCheck className="size-3 shrink-0 text-primary" aria-hidden />
                    <span>{statusMeta}</span>
                  </div>
                ) : null}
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
          </PelagoOrgSearchJumpContext.Provider>

          {!isWideRail ? (
            <PelagoOrgOpsDock
              hostId={hostId}
              target={target}
              hostOffline={hostOffline}
              orgState={state}
              refreshSeq={combinedCardSeq}
              finops={finops}
              bots={bots}
              botNameById={botNameById}
              departments={departments}
              pendingProposals={pendingProposals}
              managerApprovals={state?.managerApprovals}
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
              onFinopsMutated={bumpFinopsPreview}
            />
          ) : null}
        </div>

        {isWideRail ? (
          <div className={drawerDocked ? 'hidden' : 'contents'}>
            <PelagoOrgGovernanceRail
              hostId={hostId}
              target={target}
              hostOffline={hostOffline}
              orgState={state}
              isCompanyDesk={isCompanyDesk}
              fillHeight={fillViewport}
              activeTab={railTab}
              focusRequest={railFocusRequest}
              onSelectTab={setRailTab}
              refreshSeq={combinedCardSeq}
              finops={finops}
              bots={bots}
              botNameById={botNameById}
              departments={departments}
              pendingProposals={pendingProposals}
              managerApprovals={state?.managerApprovals}
              recentAudits={recentAudits}
              delegations={delegations}
              activeDelegations={activeDelegations}
              onRefresh={onRefresh}
              onFinopsMutated={bumpFinopsPreview}
            />
          </div>
        ) : null}
      </div>

      <PelagoDepartmentEditorDialog
        open={createDeptParentId !== undefined}
        hostId={hostId}
        initialParentDeptId={createDeptParentId ?? null}
        target={target}
        bots={bots}
        departments={departments}
        terms={terms}
        onClose={() => setCreateDeptParentId(undefined)}
        onSaved={onRefresh}
      />

      <PelagoOrgTerminologyDialog
        open={termsOpen}
        hostId={hostId}
        target={target}
        initial={state?.orgTerminology}
        onClose={() => setTermsOpen(false)}
        onSaved={onRefresh}
      />

      <PelagoHotspotTeamDialog open={hotspotTeamOpen} target={target} onClose={() => setHotspotTeamOpen(false)} />
    </div>
  )
}
