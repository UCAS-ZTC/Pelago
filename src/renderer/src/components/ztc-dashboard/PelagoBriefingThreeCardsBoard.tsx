// Isolated 3-card Briefing Home board combining Decisions, Yesterday to Today, and Spend & Anomalies.
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'
import { PelagoBriefingBoardLayout } from './PelagoBriefingBoardLayout'
import { PelagoBriefingDecisionsCard } from './PelagoBriefingDecisionsCard'
import { PelagoBriefingRecentResultsCard } from './PelagoBriefingRecentResultsCard'
import { PelagoBriefingSpendCard } from './PelagoBriefingSpendCard'
import { DashboardSectionBoundary } from './PelagoDashboardErrorFallbacks'
import type { ActiveDrillDown } from './ZtcCardDrillDownView'
import type { BriefingSpendViewModel } from './pelago-briefing-spend-model'
import type { UsePelagoBriefingRecentResultsOutput } from './use-pelago-briefing-recent-results'
import type { UsePelagoBriefingSpendResult } from './use-pelago-briefing-spend'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

export function PelagoBriefingThreeCardsBoard({
  hostId,
  target,
  offline,
  bots,
  botNameById,
  orgState,
  orgLoading,
  orgError,
  inboxRefreshSeq,
  recentResults,
  spendData,
  spendViewModel,
  onNavigateSection,
  onRefreshOrg,
  onRefreshCards,
  onSelectDrillDown,
  onOpenModelRegistry
}: {
  hostId: ExecutionHostId
  target: ZtcCardsRuntimeTarget
  offline: boolean
  bots: readonly Bot[]
  botNameById: ReadonlyMap<string, string>
  orgState: PelagoOrgStateSnapshot | null
  orgLoading: boolean
  orgError: string | null
  inboxRefreshSeq: number
  recentResults: UsePelagoBriefingRecentResultsOutput
  spendData: UsePelagoBriefingSpendResult
  spendViewModel: BriefingSpendViewModel
  onNavigateSection: (section: ZtcDashboardSection) => void
  onRefreshOrg: () => Promise<void>
  onRefreshCards: () => Promise<void>
  onSelectDrillDown: (active: ActiveDrillDown) => void
  onOpenModelRegistry: () => void
}): React.JSX.Element {
  return (
    <PelagoBriefingBoardLayout
      decisions={
        <DashboardSectionBoundary
          boundaryId="pelago.briefing.decisions"
          resetKey={`${hostId}:decisions`}
          compact
        >
          <PelagoBriefingDecisionsCard
            key={`decisions:${hostId}`}
            hostId={hostId}
            bots={bots}
            orgState={orgState}
            orgLoading={orgLoading}
            orgError={orgError}
            offline={offline}
            target={target}
            refreshSeq={inboxRefreshSeq}
            onNavigateSection={onNavigateSection}
            onRefreshOrg={onRefreshOrg}
          />
        </DashboardSectionBoundary>
      }
      recentResults={
        <DashboardSectionBoundary
          boundaryId="pelago.briefing.recent-results"
          resetKey={`${hostId}:recent-results`}
          compact
        >
          <PelagoBriefingRecentResultsCard
            hostId={hostId}
            target={target}
            offline={offline}
            bots={bots}
            botNameById={botNameById}
            rows={recentResults.rows}
            doneCount={recentResults.doneCount}
            failedCount={recentResults.failedCount}
            countsExact={recentResults.countsExact}
            hasLoaded={recentResults.hasLoaded}
            loading={recentResults.loading}
            error={recentResults.error}
            partialError={recentResults.partialError}
            onRetry={() => void recentResults.refresh()}
            onRefreshOrg={onRefreshOrg}
            onRefreshCards={onRefreshCards}
            onSelectDrillDown={onSelectDrillDown}
          />
        </DashboardSectionBoundary>
      }
      spend={
        <DashboardSectionBoundary
          boundaryId="pelago.briefing.spend"
          resetKey={`${hostId}:spend`}
          compact
        >
          <PelagoBriefingSpendCard
            hostId={hostId}
            viewModel={spendViewModel}
            offline={offline}
            hasLoaded={spendData.hasLoaded}
            loading={spendData.loading}
            error={spendData.error}
            onRetry={() => void spendData.refresh()}
            onOpenModelRegistry={onOpenModelRegistry}
          />
        </DashboardSectionBoundary>
      }
    />
  )
}
