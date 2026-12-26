// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UnifiedApprovalAsk } from '../../../../shared/approvals/unified-approval-ask'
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

function renderBento(
  orgState: PelagoOrgStateSnapshot = makeOrgState(),
  pendingApprovalCount = 0,
  bots: readonly Bot[] = [SAMPLE_BOT]
) {
  return render(
    <PelagoHomeBentoView
      hostId="local"
      target={{ kind: 'local' }}
      offline={false}
      bots={bots}
      botNameById={new Map(bots.map((b) => [b.id, b.name]))}
      chiefBot={bots[0] ?? null}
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

  it('never hides PelagoNeedsYouInbox in Quiet Home or 0-bot Engineering Mode when pendingExternalCliAsks is non-empty (P1-18, #274 P1-1)', () => {
    const cliAsk: UnifiedApprovalAsk = {
      askId: 'cli-ask-quiet-1',
      screenAskId: 'ask-0123456789abcdef',
      source: 'external_cli_gate',
      agent: 'codex',
      sessionId: 'sess-1',
      paneKey: 'tab-1:leaf-1',
      toolName: 'Bash',
      title: 'CODEX · Bash',
      command: 'git push',
      detail: 'Confirm command execution.',
      failPolicy: 'fail-closed',
      options: [
        { id: 'allow', label: 'Allow', kind: 'allow_once' },
        { id: 'deny', label: 'Deny', kind: 'deny' }
      ],
      createdAt: 1000,
      expiresAt: 121000
    }
    const orgWithCliAsk = makeOrgState({ pendingExternalCliAsks: [cliAsk] })

    // Quiet Home (1 bot, 0 cards, 0 proposals, pendingApprovalCount prop stale at 0): still renders active Bento + Inbox!
    const { container, unmount } = renderBento(orgWithCliAsk, 0, [SAMPLE_BOT])
    expect(container.querySelector('[data-pelago-home-bento="active"]')).not.toBeNull()
    expect(screen.getByTestId('needs-you-inbox')).toBeTruthy()
    expect(mocks.headerProps?.pendingApprovalCount).toBe(1)
    unmount()

    // 0-bot Engineering Mode (bots = []): still leaves empty state and renders active Bento + Inbox!
    const zeroBot = renderBento(orgWithCliAsk, 0, [])
    expect(zeroBot.container.querySelector('[data-pelago-home-bento="active"]')).not.toBeNull()
    expect(screen.getByTestId('needs-you-inbox')).toBeTruthy()
    expect(mocks.headerProps?.pendingApprovalCount).toBe(1)
  })

  it('excludes quiet-folded HEARTBEAT_OK submitted delegations from Briefing header pending count (#338 P2-1)', () => {
    const org = makeOrgState({
      delegations: [
        {
          delegationId: 'D-real',
          assigneeBotId: 'bot-1',
          status: 'submitted',
          title: 'Q3 Report',
          summary: 'Q3 pricing comparison completed.'
        } as unknown as PelagoDelegationRecord,
        {
          delegationId: 'D-quiet',
          assigneeBotId: 'bot-1',
          status: 'submitted',
          title: 'Hourly patrol',
          summary: 'HEARTBEAT_OK'
        } as unknown as PelagoDelegationRecord
      ]
    })
    renderBento(org, 1, [SAMPLE_BOT])
    // 1 pending approval + 1 real delegation = 2 (quiet HEARTBEAT_OK excluded).
    expect(mocks.headerProps?.pendingApprovalCount).toBe(2)
  })
})
