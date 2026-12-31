// Shared prop contract for PelagoHomeBentoView and its active Briefing/Overview stage.
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import type { ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'
import type { ZtcEventEnvelope, ZtcEventRule } from '../../../../shared/ztc-events/ztc-event-types'
import type { PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'
import type { ActiveDrillDown } from './ZtcCardDrillDownView'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

export type PelagoHomeBentoViewProps = {
  hostId: ExecutionHostId
  target: ZtcCardsRuntimeTarget
  offline: boolean
  bots: readonly Bot[]
  botNameById: ReadonlyMap<string, string>
  chiefBot: Bot | null
  orgState: PelagoOrgStateSnapshot | null
  orgLoading?: boolean
  orgError?: string | null
  pendingApprovalCount: number
  activeRuleCount: number
  recentEventCount: number
  eventRules: readonly ZtcEventRule[]
  recentEvents?: readonly ZtcEventEnvelope[]
  eventsError?: string | null
  filtersActive?: boolean
  inboxRefreshSeq: number
  ownerFilter: string
  showOverview: boolean
  cards: readonly ZtcCardRecord[]
  filteredCards: readonly ZtcCardRecord[]
  pipelines?: readonly PelagoPipelineDefinition[]
  pipelineRuns?: readonly PelagoPipelineRun[]
  error: string | null
  removingDemo: boolean
  initialLoading?: boolean
  refreshBusy: boolean
  onNavigateSection: (section: ZtcDashboardSection) => void
  onOpenModelRegistry: () => void
  onOpenTemplates: () => void
  onOpenFolder: () => void
  onToggleOverview: () => void
  onRefreshAll: () => void
  onRefreshOrg: () => Promise<void>
  onRefreshCards: () => Promise<void>
  onRefreshPipelines?: () => Promise<void>
  onRemoveDemoCards: () => void
  onResetFilters?: () => void
  onSelectDrillDown: (active: ActiveDrillDown) => void
}
