// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'

const mocks = vi.hoisted(() => ({
  dashboardCards: [] as { bucket: string; paneKey: string }[],
  accessRequests: [] as { hostId: string; requestId: string }[],
  needsYouMap: new Map<string, number>(),
  headerProps: null as null | { pendingApprovalCount: number; activeDelegationCount: number }
}))

vi.mock('@/pelago-shell/pelago-topbar-context', () => ({
  usePelagoTopBarMounted: () => true
}))
vi.mock('@/components/dashboard/snapshot/useLiveDashboardSnapshot', () => ({
  useLiveDashboardSnapshot: () => ({ cards: mocks.dashboardCards })
}))
vi.mock('@/components/activity/inbox/use-live-access-requests', () => ({
  useLiveAccessRequests: () => mocks.accessRequests
}))
vi.mock('../pelago-org/pelago-team-sidebar-sorting', () => ({
  useHostBotNeedsYouMap: () => mocks.needsYouMap
}))
vi.mock('./use-pelago-digest-runner', () => ({
  usePelagoDigestRunner: () => ({
    digestBusy: false,
    digestUnavailable: false,
    handleGenerateDigest: vi.fn(),
    handleAskChiefDigest: vi.fn(),
    handleScheduleDigestRoutine: vi.fn()
  })
}))
vi.mock('@/pelago-shell/PelagoBriefingEmptyAndHeader', () => ({
  PelagoBriefingEmptyState: () => <div data-testid="empty-state" />,
  PelagoBriefingHeader: (props: {
    pendingApprovalCount: number
    activeDelegationCount: number
  }) => {
    mocks.headerProps = {
      pendingApprovalCount: props.pendingApprovalCount,
      activeDelegationCount: props.activeDelegationCount
    }
    return <div data-testid="briefing-header" data-pending={props.pendingApprovalCount} />
  }
}))
vi.mock('./PelagoAskChiefBar', () => ({
  PelagoAskChiefBar: () => <div data-testid="ask-chief" />
}))
vi.mock('./PelagoCardsSection', () => ({
  PelagoCardsSection: () => <div data-testid="cards-section" />
}))
vi.mock('./PelagoDigestControls', () => ({
  PelagoBriefingDigestMenu: () => <div data-testid="digest-menu" />
}))
vi.mock('./PelagoHomeBentoSideStack', () => ({
  PelagoHomeBentoSideStack: () => <div data-testid="side-stack" />
}))
vi.mock('./PelagoNeedsYouInbox', () => ({
  PelagoNeedsYouInbox: () => <div data-testid="needs-you-inbox" />
}))
vi.mock('./PelagoSystemStatusStrip', () => ({
  PelagoSystemStatusStrip: () => <div data-testid="status-strip" />
}))
vi.mock('../pelago-org/PelagoDepartmentEfficiencyCard', () => ({
  PelagoDepartmentEfficiencyCard: () => <div data-testid="efficiency-card" />
}))

import { PelagoHomeBentoView } from './PelagoHomeBentoView'

const SAMPLE_BOT = {
  id: 'bot-1',
  name: 'Chief',
  hostId: 'local',
  agent: 'pelago-direct'
} as unknown as Bot

function makeOrgState(overrides: Partial<PelagoOrgStateSnapshot> = {}): PelagoOrgStateSnapshot {
  return {
    tree: [],
    departments: [],
    governancePolicy: 'balanced',
    defaultDelegationTimeoutMinutes: 15,
    chiefGroupTriage: true,
    pendingProposals: [],
    recentAudits: [],
    delegations: [],
    ...overrides
  }
}

function renderBento(orgState: PelagoOrgStateSnapshot = makeOrgState(), pendingApprovalCount = 0) {
  return render(
    <PelagoHomeBentoView
      hostId="local"
      target={{ kind: 'local' }}
      offline={false}
      bots={[SAMPLE_BOT]}
      botNameById={new Map([['bot-1', 'Chief']])}
      chiefBot={SAMPLE_BOT}
      orgState={orgState}
      pendingApprovalCount={pendingApprovalCount}
      activeRuleCount={0}
      recentEventCount={0}
      eventRules={[]}
      inboxRefreshSeq={0}
      ownerFilter="all"
      showOverview={false}
      cards={[]}
      filteredCards={[]}
      error={null}
      removingDemo={false}
      refreshBusy={false}
      onNavigateSection={vi.fn()}
      onOpenModelRegistry={vi.fn()}
      onOpenTemplates={vi.fn()}
      onOpenFolder={vi.fn()}
      onToggleOverview={vi.fn()}
      onRefreshAll={vi.fn()}
      onRefreshOrg={vi.fn(async () => {})}
      onRefreshCards={vi.fn(async () => {})}
      onRemoveDemoCards={vi.fn()}
      onSelectDrillDown={vi.fn()}
    />
  )
}

beforeEach(() => {
  mocks.dashboardCards = []
  mocks.accessRequests = []
  mocks.needsYouMap = new Map()
  mocks.headerProps = null
})

afterEach(() => {
  cleanup()
})

describe('PelagoHomeBentoView isSereneIdle vs PelagoNeedsYouInbox', () => {
  it('renders serene quiet mode only when all 5 inbox queues are empty', () => {
    const { container } = renderBento()
    expect(container.querySelector('[data-pelago-home-bento="quiet"]')).not.toBeNull()
    expect(screen.queryByTestId('needs-you-inbox')).toBeNull()
  })

  it('never hides PelagoNeedsYouInbox when a bot has needs_you items', () => {
    mocks.needsYouMap = new Map([['bot-1', 2]])
    const { container } = renderBento()
    expect(container.querySelector('[data-pelago-home-bento="active"]')).not.toBeNull()
    expect(screen.getByTestId('needs-you-inbox')).toBeTruthy()
  })

  it('never hides PelagoNeedsYouInbox when a host access request is pending', () => {
    mocks.accessRequests = [{ hostId: 'local', requestId: 'req-1' }]
    const { container } = renderBento()
    expect(container.querySelector('[data-pelago-home-bento="active"]')).not.toBeNull()
    expect(screen.getByTestId('needs-you-inbox')).toBeTruthy()
  })

  it('never hides PelagoNeedsYouInbox when a coding agent session needs attention', () => {
    mocks.dashboardCards = [{ bucket: 'attention', paneKey: 'pane-1' }]
    const { container } = renderBento()
    expect(container.querySelector('[data-pelago-home-bento="active"]')).not.toBeNull()
    expect(screen.getByTestId('needs-you-inbox')).toBeTruthy()
  })

  it.each(['submitted', 'failed', 'escalated'] as const)(
    'never hides PelagoNeedsYouInbox when a %s delegation exists',
    (status) => {
      const delegation = {
        delegationId: 'D-1',
        assigneeBotId: 'bot-1',
        status
      } as unknown as PelagoDelegationRecord
      const { container } = renderBento(makeOrgState({ delegations: [delegation] }))
      expect(container.querySelector('[data-pelago-home-bento="active"]')).not.toBeNull()
      expect(screen.getByTestId('needs-you-inbox')).toBeTruthy()
      expect(mocks.headerProps?.pendingApprovalCount).toBe(1)
    }
  )
})
