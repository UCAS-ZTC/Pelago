// Preserved legacy Home overview sections revealed when the user toggles "Tasks & schedules" (`showOverview`).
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
import { PelagoDepartmentEfficiencyCard } from '../pelago-org/PelagoDepartmentEfficiencyCard'
import type { PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'
import { PelagoBriefingSchedulesCard } from './PelagoBriefingSchedulesCard'
import { PelagoCardsSection } from './PelagoCardsSection'
import { PelagoEmployeeSuggestions } from './PelagoEmployeeSuggestions'
import { PelagoHomeBentoSideStack } from './PelagoHomeBentoSideStack'
import { PelagoHomeQuickLinksCard } from './PelagoHomeQuickLinksCard'
import { PelagoStarterPipelinesStrip } from './PelagoStarterPipelinesStrip'
import type { ActiveDrillDown } from './ZtcCardDrillDownView'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

export function PelagoBriefingOverviewSection({
  hostId,
  target,
  offline,
  bots,
  botNameById,
  chiefBot,
  orgState,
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
  onNavigateSection,
  onOpenModelRegistry,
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
  bots: readonly Bot[]
  botNameById: ReadonlyMap<string, string>
  chiefBot: Bot | null
  orgState: PelagoOrgStateSnapshot | null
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
  onNavigateSection: (section: ZtcDashboardSection) => void
  onOpenModelRegistry: () => void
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
  onScheduleDigestRoutine: (period: PelagoDigestPeriod) => void
  onSelectDrillDown: (active: ActiveDrillDown) => void
  onRunOneClick: (pipeline: PelagoPipelineDefinition) => void
  onFocusRun: (runId: string) => void
}): React.JSX.Element {
  const briefingCardIds = new Set(cards.map((c) => c.cardId))
  const pairSideStackWithCards =
    bots.length > 0 && filteredCards.length > 0 && filteredCards.length <= 2
  const showEfficiency = (orgState?.departments?.length ?? 0) > 0 && orgState !== null

  const cardsSection = (
    <PelagoCardsSection
      hostId={hostId}
      target={target}
      offline={offline}
      hasChief={chiefBot !== null}
      chiefPaused={Boolean(chiefBot?.paused)}
      chiefName={chiefBot?.name ?? null}
      rawTerminology={orgState?.orgTerminology}
      digestBusy={digestBusy}
      digestUnavailable={digestUnavailable}
      filtersActive={filtersActive}
      botNameById={botNameById}
      ownerFilter={ownerFilter}
      showOverview
      cards={cards}
      filteredCards={filteredCards}
      error={error}
      removingDemo={removingDemo}
      companionSlotActive={pairSideStackWithCards}
      onRefreshCards={onRefreshCards}
      onRemoveDemoCards={onRemoveDemoCards}
      onResetFilters={onResetFilters}
      onRegenerateDigest={onRegenerateDigest}
      onAskChiefDigest={onAskChiefDigest}
      onScheduleDigestRoutine={onScheduleDigestRoutine}
      onSelectDrillDown={onSelectDrillDown}
    />
  )

  const sideStackProps = {
    hostId,
    target,
    offline,
    bots,
    chiefBot,
    orgState,
    briefingCardIds,
    refreshSeq: inboxRefreshSeq,
    onOpenOrg: onNavigateSection,
    onOpenModelRegistry
  }

  return (
    <div data-pelago-home-overview="" className="flex flex-col gap-4">
      <PelagoBriefingSchedulesCard hostId={hostId} target={target} offline={offline} />
      <PelagoEmployeeSuggestions hostId={hostId} bots={bots} offline={offline} />

      {showEfficiency && orgState ? (
        <PelagoDepartmentEfficiencyCard
          hostId={hostId}
          target={target}
          departments={orgState.departments ?? []}
          bots={bots}
          delegations={orgState.delegations}
          onOpenOrgChart={() => onNavigateSection('org')}
        />
      ) : null}

      {featuredPipelines.length > 0 ? (
        <PelagoStarterPipelinesStrip
          offline={offline}
          pipelines={featuredPipelines}
          runs={pipelineRuns}
          startingIds={startingIds}
          onRunOneClick={onRunOneClick}
          onFocusRun={onFocusRun}
          onOpenPipelines={() => onNavigateSection('pipelines')}
        />
      ) : null}

      {pairSideStackWithCards ? (
        <div className="grid grid-cols-1 items-start gap-4 @[68rem]/rail-page:grid-cols-12">
          <div className="flex min-w-0 flex-col gap-3.5 @[68rem]/rail-page:col-span-8">
            {cardsSection}
          </div>
          <div className="flex min-w-0 flex-col gap-3.5 @[68rem]/rail-page:col-span-4">
            <PelagoHomeBentoSideStack {...sideStackProps} layout="stack" />
            <PelagoHomeQuickLinksCard
              onOpenOrg={onNavigateSection}
              onOpenModelRegistry={onOpenModelRegistry}
            />
          </div>
        </div>
      ) : (
        <>
          {cardsSection}
          {bots.length > 0 ? <PelagoHomeBentoSideStack {...sideStackProps} layout="row" /> : null}
          <PelagoHomeQuickLinksCard
            onOpenOrg={onNavigateSection}
            onOpenModelRegistry={onOpenModelRegistry}
          />
        </>
      )}
    </div>
  )
}
