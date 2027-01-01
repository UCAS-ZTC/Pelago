// Active Briefing Home stage: header, compact essential notices, floating Ask Chief capsule, and 3-card board or overview.
import { PelagoBriefingHeader } from '@/pelago-shell/PelagoBriefingEmptyAndHeader'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoDigestPeriod } from '../../../../shared/ztc-bots/pelago-operating-digest'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoOperatingDigestMode } from '../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import type { ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'
import type { UseAutomationEmergencyStopResult } from '../automations/emergency-stop/use-automation-emergency-stop'
import type { PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'
import { requestPelagoOrgRailNavigation } from '../pelago-org/pelago-org-rail-navigation'
import { PelagoAskChiefCapsule } from './PelagoAskChiefCapsule'
import {
  canStopAutomaticRuns,
  PelagoBriefingEmergencyStopButton
} from './PelagoBriefingEmergencyStopButton'
import { PelagoBriefingOverviewSection } from './PelagoBriefingOverviewSection'
import { PelagoBriefingThreeCardsBoard } from './PelagoBriefingThreeCardsBoard'
import { PelagoConnectModelStep } from './PelagoConnectModelStep'
import type { ActiveDrillDown } from './ZtcCardDrillDownView'
import type { BriefingSpendViewModel } from './pelago-briefing-spend-model'
import type { UsePelagoBriefingRecentResultsOutput } from './use-pelago-briefing-recent-results'
import type { UsePelagoBriefingSpendResult } from './use-pelago-briefing-spend'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

export function PelagoBriefingActiveView({
  hostId,
  target,
  offline,
  isCompanyDesk,
  bots,
  botNameById,
  chiefBot,
  orgState,
  orgLoading,
  orgError,
  waitingForModelCount,
  unfinishedWorkCount,
  unfinishedWorkNotice,
  totalNeedsYouCount,
  activeDelegations,
  briefingDateText,
  showOverview,
  refreshBusy,
  digestMenu,
  emergencyStop,
  emergencyStopBanner,
  teamOpsBanner,
  digestBusy,
  digestUnavailable,
  filtersActive,
  ownerFilter,
  cards,
  filteredCards,
  error,
  removingDemo,
  inboxRefreshSeq,
  featuredPipelines,
  pipelineRuns,
  startingIds,
  recentResults,
  spendData,
  spendViewModel,
  onConnectModel,
  onNavigateSection,
  onOpenModelRegistry,
  onToggleOverview,
  onRefreshHome,
  onRefreshOrg,
  onRefreshCards,
  onRemoveDemoCards,
  onResetFilters,
  onRegenerateDigest,
  onAskChiefDigest,
  onScheduleDigestRoutine,
  onSelectDrillDown,
  onRunOneClick,
  onFocusRun
}: {
  hostId: ExecutionHostId
  target: ZtcCardsRuntimeTarget
  offline: boolean
  isCompanyDesk: boolean
  bots: readonly Bot[]
  botNameById: ReadonlyMap<string, string>
  chiefBot: Bot | null
  orgState: PelagoOrgStateSnapshot | null
  orgLoading: boolean
  orgError: string | null
  waitingForModelCount: number
  unfinishedWorkCount: number
  unfinishedWorkNotice: React.ReactNode
  totalNeedsYouCount: number
  activeDelegations: number
  briefingDateText: string
  showOverview: boolean
  refreshBusy: boolean
  digestMenu: React.ReactNode
  emergencyStop: UseAutomationEmergencyStopResult
  emergencyStopBanner: React.ReactNode
  teamOpsBanner: React.ReactNode
  digestBusy: boolean
  digestUnavailable: boolean
  filtersActive: boolean
  ownerFilter: string
  cards: readonly ZtcCardRecord[]
  filteredCards: readonly ZtcCardRecord[]
  error: string | null
  removingDemo: boolean
  inboxRefreshSeq: number
  featuredPipelines: readonly PelagoPipelineDefinition[]
  pipelineRuns: readonly PelagoPipelineRun[]
  startingIds: ReadonlySet<string>
  recentResults: UsePelagoBriefingRecentResultsOutput
  spendData: UsePelagoBriefingSpendResult
  spendViewModel: BriefingSpendViewModel
  onConnectModel: () => void
  onNavigateSection: (section: ZtcDashboardSection) => void
  onOpenModelRegistry: () => void
  onToggleOverview: () => void
  onRefreshHome: () => void
  onRefreshOrg: () => Promise<void>
  onRefreshCards: () => Promise<void>
  onRemoveDemoCards: () => void
  onResetFilters?: () => void
  onRegenerateDigest: (
    period: PelagoDigestPeriod,
    pinned: boolean,
    explicitPin?: boolean,
    modeOverride?: PelagoOperatingDigestMode
  ) => void
  onAskChiefDigest: (period: PelagoDigestPeriod) => void
  onScheduleDigestRoutine: () => void
  onSelectDrillDown: (active: ActiveDrillDown) => void
  onRunOneClick: (pipeline: PelagoPipelineDefinition) => void
  onFocusRun: (runId: string) => void
}): React.JSX.Element {
  const stopButton = canStopAutomaticRuns(emergencyStop) ? (
    <PelagoBriefingEmergencyStopButton controller={emergencyStop} offline={offline} />
  ) : null
  return (
    <div
      data-pelago-home-bento="active"
      className="mx-auto flex min-h-0 w-full max-w-[min(108rem,100%)] flex-1 flex-col gap-4 pb-16"
    >
      {isCompanyDesk ? (
        <PelagoBriefingHeader
          hostId={hostId}
          rawTerminology={orgState?.orgTerminology}
          botCount={bots.length}
          waitingForModelCount={waitingForModelCount}
          unfinishedWorkCount={unfinishedWorkCount}
          pendingApprovalCount={totalNeedsYouCount}
          activeDelegationCount={activeDelegations}
          showOverview={showOverview}
          refreshBusy={refreshBusy}
          briefingDateText={briefingDateText}
          digestSlot={showOverview ? digestMenu : undefined}
          emergencyStopSlot={stopButton}
          onOpenInProgress={() => {
            requestPelagoOrgRailNavigation({
              tab: 'approvals',
              focus: 'delegations',
              onlyInProgress: true
            })
            onNavigateSection('org')
          }}
          onToggleOverview={onToggleOverview}
          onRefresh={onRefreshHome}
        />
      ) : (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {showOverview ? digestMenu : null}
          {stopButton}
        </div>
      )}

      <PelagoConnectModelStep waitingCount={waitingForModelCount} onConnect={onConnectModel} />
      {emergencyStopBanner}
      {unfinishedWorkNotice}
      {teamOpsBanner}

      <PelagoAskChiefCapsule
        key={`chief:${hostId}`}
        hostId={hostId}
        chiefBot={chiefBot}
        target={target}
        offline={offline}
        onNavigateSection={onNavigateSection}
        onDispatched={onRefreshOrg}
      />

      {showOverview ? (
        <PelagoBriefingOverviewSection
          hostId={hostId}
          target={target}
          offline={offline}
          bots={bots}
          botNameById={botNameById}
          chiefBot={chiefBot}
          orgState={orgState}
          digestBusy={digestBusy}
          digestUnavailable={digestUnavailable}
          filtersActive={filtersActive}
          ownerFilter={ownerFilter}
          cards={cards}
          filteredCards={filteredCards}
          error={error}
          removingDemo={removingDemo}
          inboxRefreshSeq={inboxRefreshSeq}
          featuredPipelines={featuredPipelines}
          pipelineRuns={pipelineRuns}
          startingIds={startingIds}
          onNavigateSection={onNavigateSection}
          onOpenModelRegistry={onOpenModelRegistry}
          onRefreshCards={onRefreshCards}
          onRemoveDemoCards={onRemoveDemoCards}
          onResetFilters={onResetFilters}
          onRegenerateDigest={onRegenerateDigest}
          onAskChiefDigest={onAskChiefDigest}
          onScheduleDigestRoutine={onScheduleDigestRoutine}
          onSelectDrillDown={onSelectDrillDown}
          onRunOneClick={onRunOneClick}
          onFocusRun={onFocusRun}
        />
      ) : (
        <PelagoBriefingThreeCardsBoard
          hostId={hostId}
          target={target}
          offline={offline}
          bots={bots}
          botNameById={botNameById}
          orgState={orgState}
          orgLoading={orgLoading}
          orgError={orgError}
          inboxRefreshSeq={inboxRefreshSeq}
          recentResults={recentResults}
          spendData={spendData}
          spendViewModel={spendViewModel}
          onNavigateSection={onNavigateSection}
          onRefreshOrg={onRefreshOrg}
          onRefreshCards={onRefreshCards}
          onSelectDrillDown={onSelectDrillDown}
          onOpenModelRegistry={onOpenModelRegistry}
        />
      )}
    </div>
  )
}
