// Code-split lazy route views and hover prewarm helper for ZtcDashboardPage.
import { lazyWithPreload } from '@/app-shell/startup/lazy-with-retry'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'

export const LazyPelagoHomeBentoView = lazyWithPreload(
  () =>
    import('./PelagoHomeBentoView').then((module) => ({
      default: module.PelagoHomeBentoView
    })),
  { reloadKey: 'pelago-dashboard-home' }
)

export const LazyPelagoOrgPanel = lazyWithPreload(
  () =>
    import('../pelago-org/PelagoOrgPanel').then((module) => ({
      default: module.PelagoOrgPanel
    })),
  { reloadKey: 'pelago-dashboard-org' }
)

export const LazyPelagoPipelinesPanel = lazyWithPreload(
  () =>
    import('../pelago-pipelines/PelagoPipelinesPanel').then((module) => ({
      default: module.PelagoPipelinesPanel
    })),
  { reloadKey: 'pelago-dashboard-pipelines' }
)

export const LazyZtcEventsPanel = lazyWithPreload(
  () =>
    import('../ztc-events/ZtcEventsPanel').then((module) => ({
      default: module.ZtcEventsPanel
    })),
  { reloadKey: 'pelago-dashboard-events' }
)

export const LazyPelagoHubIntegrationsPanel = lazyWithPreload(
  () =>
    import('./PelagoHubIntegrationsPanel').then((module) => ({
      default: module.PelagoHubIntegrationsPanel
    })),
  { reloadKey: 'pelago-dashboard-integrations' }
)

export const LazyZtcSharedBotHubCard = lazyWithPreload(
  () =>
    import('../settings/bots/ztc-shared/ZtcSharedBotHubCard').then((module) => ({
      default: module.ZtcSharedBotHubCard
    })),
  { reloadKey: 'pelago-dashboard-shared' }
)

export const LazyPelagoDepartmentMemoriesHubSection = lazyWithPreload(
  () =>
    import('../pelago-org/PelagoDepartmentMemoriesHubSection').then((module) => ({
      default: module.PelagoDepartmentMemoriesHubSection
    })),
  { reloadKey: 'pelago-dashboard-dept-memories' }
)

export const LazyPelagoApprovalRulesPage = lazyWithPreload(
  () =>
    import('../pelago-org/approval-rules/PelagoApprovalRulesPage').then((module) => ({
      default: module.PelagoApprovalRulesPage
    })),
  { reloadKey: 'pelago-dashboard-approval-rules' }
)

export const LazyPelagoPlaybookGuideTab = lazyWithPreload(
  () =>
    import('./PelagoPlaybookGuideTab').then((module) => ({
      default: module.PelagoPlaybookGuideTab
    })),
  { reloadKey: 'pelago-dashboard-guide' }
)

export const LazyZtcCardDrillDownView = lazyWithPreload(
  () =>
    import('./ZtcCardDrillDownView').then((module) => ({
      default: module.ZtcCardDrillDownView
    })),
  { reloadKey: 'pelago-dashboard-drilldown' }
)

export const LazyPelagoTeamOrgSidebar = lazyWithPreload(
  () =>
    import('../pelago-org/PelagoTeamOrgSidebar').then((module) => ({
      default: module.PelagoTeamOrgSidebar
    })),
  { reloadKey: 'pelago-dashboard-team-sidebar' }
)

export const LazyPelagoTeamOrgDrawerTrigger = lazyWithPreload(
  () =>
    import('../pelago-org/PelagoTeamOrgDrawerTrigger').then((module) => ({
      default: module.PelagoTeamOrgDrawerTrigger
    })),
  { reloadKey: 'pelago-dashboard-team-drawer-trigger' }
)

export function preloadDashboardSection(section: ZtcDashboardSection): void {
  switch (section) {
    case 'cards':
      LazyPelagoHomeBentoView.preload()
      return
    case 'org':
      LazyPelagoOrgPanel.preload()
      return
    case 'pipelines':
      LazyPelagoPipelinesPanel.preload()
      return
    case 'events':
      LazyZtcEventsPanel.preload()
      return
    case 'integrations':
      LazyPelagoHubIntegrationsPanel.preload()
      return
    case 'shared':
      LazyZtcSharedBotHubCard.preload()
      return
    case 'guide':
      LazyPelagoPlaybookGuideTab.preload()
  }
}
