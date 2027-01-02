// The page of the company window as it is kept for a reload. Ids of earlier versions are brought to the place that took
// over their content, so nobody lands on a page that is gone.
import type { ZtcDashboardSection, ZtcSharedHubTab } from './ui-slice-contract-core'

export type DashboardPlace = { section: ZtcDashboardSection; sharedTab: ZtcSharedHubTab }

const FIRST_PAGE: DashboardPlace = { section: 'cards', sharedTab: 'instructions' }

const SECTIONS: ReadonlySet<unknown> = new Set<ZtcDashboardSection>([
  'cards',
  'org',
  'pipelines',
  'events',
  'shared',
  'guide'
])
const SHARED_TABS: ReadonlySet<unknown> = new Set<ZtcSharedHubTab>([
  'instructions',
  'memory',
  'departments',
  'approvals',
  'defaults',
  'models',
  'tools',
  'chat-apps'
])

const isSection = (value: unknown): value is ZtcDashboardSection => SECTIONS.has(value)
const isSharedTab = (value: unknown): value is ZtcSharedHubTab => SHARED_TABS.has(value)

/** The former page "Tools and integrations", by its tab. "Other teams" is in Settings now, which no reload opens. */
const formerIntegrations = (tab: unknown): ZtcSharedHubTab =>
  tab === 'im-bridge' || tab === 'a2a' ? 'chat-apps' : 'tools'

export function readDashboardPlace(saved: unknown): DashboardPlace {
  const { ztcDashboardSection, ztcSharedHubTab, ztcIntegrationsSubTab } = (
    typeof saved === 'object' && saved !== null ? saved : {}
  ) as Record<string, unknown>
  if (ztcDashboardSection === 'integrations') {
    return { section: 'shared', sharedTab: formerIntegrations(ztcIntegrationsSubTab) }
  }
  return {
    section: isSection(ztcDashboardSection) ? ztcDashboardSection : FIRST_PAGE.section,
    sharedTab:
      ztcSharedHubTab === 'vault'
        ? 'tools'
        : isSharedTab(ztcSharedHubTab)
          ? ztcSharedHubTab
          : FIRST_PAGE.sharedTab
  }
}
