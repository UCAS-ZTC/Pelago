// @vitest-environment happy-dom
// R1-07 & R1-21 regression tests: lazy route splitting & ErrorBoundary isolation per dashboard section in ZtcDashboardPage.
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'

const dashTestState = vi.hoisted(() => ({
  throwInOrg: false
}))

vi.mock('@/diagnostics/crash-reporting/react-error-boundary-reporting', () => ({
  reportReactErrorBoundaryCrash: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('./use-pelago-dashboard-state', () => ({
  usePelagoDashboardState: (section: string) => ({
    hosts: [{ hostId: LOCAL_EXECUTION_HOST_ID, label: 'Local' }],
    activeHost: { hostId: LOCAL_EXECUTION_HOST_ID, label: 'Local' },
    activeTarget: { kind: 'local' as const },
    hostOptions: [{ value: LOCAL_EXECUTION_HOST_ID, label: 'Local' }],
    hostOffline: false,
    isHome: section === 'cards',
    isTeam: section === 'org' || section === 'shared' || section === 'guide',
    isPipelines: section === 'pipelines',
    isEvents: section === 'events',
    isIntegrations: section === 'integrations',
    bots: [],
    botNameById: new Map(),
    chiefBot: null,
    cards: [],
    filteredCards: [],
    allTags: [],
    effectiveOwnerFilter: 'all',
    effectiveTagFilter: null,
    search: '',
    showOverview: false,
    loading: false,
    error: null,
    removingDemo: false,
    inboxRefreshSeq: 0,
    pendingApprovalCount: 0,
    activeRuleCount: 0,
    eventsData: { events: [], rules: [], loading: false, error: null, refresh: vi.fn(async () => {}) },
    org: { state: null, loading: false, error: null, refresh: vi.fn(async () => {}) },
    liveDrillDown: null,
    activeMcpSubPage: null,
    mcpSubPage: null,
    setMcpSubPage: vi.fn(),
    setOwnerFilter: vi.fn(),
    setTagFilter: vi.fn(),
    setSearch: vi.fn(),
    setShowOverview: vi.fn(),
    setActiveDrillDown: vi.fn(),
    handleSelectHost: vi.fn(),
    handleRefresh: vi.fn(),
    refreshCards: vi.fn(async () => {}),
    removeDemoCards: vi.fn(async () => {}),
    resetCardFilters: vi.fn()
  })
}))

vi.mock('../pelago-pipelines/use-pelago-pipelines-data', () => ({
  usePelagoPipelinesData: () => ({
    pipelines: [],
    runs: [],
    totalRuns: 0,
    loading: false,
    unsupported: false,
    error: null,
    refresh: vi.fn(async () => {})
  })
}))

vi.mock('./PelagoHomeBentoView', () => ({
  PelagoHomeBentoView: () => <div data-testid="lazy-home-view">Home Ready</div>
}))
vi.mock('../pelago-org/PelagoOrgPanel', () => ({
  PelagoOrgPanel: () => {
    if (dashTestState.throwInOrg) {
      throw new Error('org chart svg crash')
    }
    return <div data-testid="lazy-org-view">Org Ready</div>
  }
}))
vi.mock('../pelago-pipelines/PelagoPipelinesPanel', () => ({
  PelagoPipelinesPanel: () => <div data-testid="lazy-pipelines-view">Pipelines Ready</div>
}))
vi.mock('../pelago-org/PelagoTeamOrgSidebar', () => ({
  PelagoTeamOrgSidebar: () => <div data-testid="lazy-team-sidebar" />
}))
vi.mock('../pelago-org/PelagoTeamOrgDrawerTrigger', () => ({
  PelagoTeamOrgDrawerTrigger: () => null
}))

import { requestPelagoOrgStandingNavigation } from '../pelago-org/pelago-org-rail-navigation'
import ZtcDashboardPage from './ZtcDashboardPage'

const initialStoreState = useAppStore.getState()

describe('R1-07 & R1-21 ZtcDashboardPage lazy section routing & error boundary isolation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    dashTestState.throwInOrg = false
    useAppStore.setState(initialStoreState, true)
    useAppStore.setState({ ztcDashboardSection: 'cards' })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    useAppStore.setState(initialStoreState, true)
  })

  it('loads lazy dashboard sections on demand and isolates a throwing section so switching sections recovers cleanly', async () => {
    const { rerender } = render(
      <TooltipProvider>
        <ZtcDashboardPage />
      </TooltipProvider>
    )
    await waitFor(() => expect(screen.getByTestId('lazy-home-view')).toBeTruthy())

    // Switch to Org while Org throws -> caught inside section boundary without crashing ZtcDashboardPage.
    dashTestState.throwInOrg = true
    useAppStore.setState({ ztcDashboardSection: 'org' })
    rerender(
      <TooltipProvider>
        <ZtcDashboardPage />
      </TooltipProvider>
    )
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy())

    // Switching to Pipelines resets via section boundary and loads Pipelines cleanly.
    useAppStore.setState({ ztcDashboardSection: 'pipelines' })
    rerender(
      <TooltipProvider>
        <ZtcDashboardPage />
      </TooltipProvider>
    )
    await waitFor(() => expect(screen.getByTestId('lazy-pipelines-view')).toBeTruthy())

    // Returning to Org once fixed renders normally.
    dashTestState.throwInOrg = false
    useAppStore.setState({ ztcDashboardSection: 'org' })
    rerender(
      <TooltipProvider>
        <ZtcDashboardPage />
      </TooltipProvider>
    )
    await waitFor(() => expect(screen.getByTestId('lazy-org-view')).toBeTruthy())
  })

  it('brings a request for the permission record from the Organization page to the approval rules', async () => {
    // As the editor of an employee does it: ask, then open the page the record used to be on.
    requestPelagoOrgStandingNavigation({ botId: 'mei' })
    useAppStore.getState().openZtcDashboardPage('org')
    const { container } = render(
      <TooltipProvider>
        <ZtcDashboardPage />
      </TooltipProvider>
    )
    // The rest of Shared Brain cannot be read here; the page does not need it.
    await waitFor(
      () => expect(container.querySelector('[data-pelago-standing-filter]')).not.toBeNull(),
      { timeout: 10_000 }
    )
    expect(useAppStore.getState()).toMatchObject({
      ztcDashboardSection: 'shared',
      ztcSharedHubTab: 'approvals'
    })
    expect(screen.queryByTestId('lazy-org-view')).toBeNull()
    // The request is used up: the Organization page opens again.
    useAppStore.getState().openZtcDashboardPage('org')
    await waitFor(() => expect(screen.getByTestId('lazy-org-view')).toBeTruthy(), { timeout: 10_000 })
  }, 30_000)
})
