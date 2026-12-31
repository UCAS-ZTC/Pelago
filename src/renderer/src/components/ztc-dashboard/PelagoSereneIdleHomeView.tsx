// Quiet / serene idle state for Pelago Home right after company setup (greeting + Ask Chief + starter workflows).
import { PelagoBriefingHeader } from '@/pelago-shell/PelagoBriefingEmptyAndHeader'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'
import { PelagoAskChiefCapsule } from './PelagoAskChiefCapsule'
import { PelagoConnectModelStep } from './PelagoConnectModelStep'
import { PelagoEmployeeSuggestions } from './PelagoEmployeeSuggestions'
import { PelagoHomeBentoSideStack } from './PelagoHomeBentoSideStack'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

export function PelagoSereneIdleHomeView({
  hostId,
  target,
  offline,
  bots,
  waitingForModelCount,
  unfinishedWork,
  emergencyStopBanner,
  chiefBot,
  orgState,
  showOverview,
  refreshBusy,
  inboxRefreshSeq,
  digestMenu,
  starterPipelinesStrip,
  onNavigateSection,
  onOpenModelRegistry,
  onConnectModel,
  onToggleOverview,
  onRefreshAll,
  onRefreshOrg
}: {
  hostId: ExecutionHostId
  target: ZtcCardsRuntimeTarget
  offline: boolean
  bots: readonly Bot[]
  waitingForModelCount: number
  unfinishedWork: { count: number; notice: React.JSX.Element }
  emergencyStopBanner?: React.ReactNode
  chiefBot: Bot | null
  orgState: PelagoOrgStateSnapshot | null
  showOverview: boolean
  refreshBusy: boolean
  inboxRefreshSeq: number
  digestMenu: React.JSX.Element
  starterPipelinesStrip: React.JSX.Element | null
  onNavigateSection: (section: ZtcDashboardSection) => void
  onOpenModelRegistry: () => void
  onConnectModel?: () => void
  onToggleOverview: () => void
  onRefreshAll: () => void
  onRefreshOrg: () => Promise<void>
}): React.JSX.Element {
  return (
    <div
      data-pelago-home-bento="quiet"
      className="mx-auto flex w-full max-w-5xl flex-col gap-6 pt-[min(10vh,72px)] pb-16"
    >
      <PelagoBriefingHeader
        hostId={hostId}
        rawTerminology={orgState?.orgTerminology}
        botCount={bots.length}
        waitingForModelCount={waitingForModelCount}
        unfinishedWorkCount={unfinishedWork.count}
        pendingApprovalCount={0}
        activeDelegationCount={0}
        showOverview={showOverview}
        refreshBusy={refreshBusy}
        centered
        digestSlot={digestMenu}
        onToggleOverview={onToggleOverview}
        onRefresh={onRefreshAll}
      />
      <PelagoConnectModelStep
        waitingCount={waitingForModelCount}
        onConnect={onConnectModel ?? onOpenModelRegistry}
      />
      {emergencyStopBanner}
      {unfinishedWork.notice}
      <PelagoAskChiefCapsule
        key={`chief:${hostId}`}
        hostId={hostId}
        chiefBot={chiefBot}
        target={target}
        offline={offline}
        onNavigateSection={onNavigateSection}
        onDispatched={onRefreshOrg}
      />
      <PelagoEmployeeSuggestions hostId={hostId} bots={bots} offline={offline} />
      {starterPipelinesStrip}
      <PelagoHomeBentoSideStack
        hostId={hostId}
        target={target}
        offline={offline}
        bots={bots}
        chiefBot={chiefBot}
        orgState={orgState}
        refreshSeq={inboxRefreshSeq}
        layout="row"
        onOpenOrg={onNavigateSection}
        onOpenModelRegistry={onOpenModelRegistry}
      />
    </div>
  )
}
