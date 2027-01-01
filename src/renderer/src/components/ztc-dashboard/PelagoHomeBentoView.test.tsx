// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UnifiedApprovalAsk } from '../../../../shared/approvals/unified-approval-ask'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'

const mocks = vi.hoisted(() => ({
  dashboardCards: [] as { bucket: string; paneKey: string }[],
  accessRequests: [] as unknown[],
  needsYouMap: new Map<string, number>(),
  listProviders: vi.fn(),
  openModelConnect: vi.fn(),
  recentResults: {
    rows: [] as unknown[],
    doneCount: 0,
    failedCount: 0,
    countsExact: true,
    failingSchedules: [] as unknown[],
    loading: false,
    refreshing: false,
    hasLoaded: true,
    settled: true,
    error: null as string | null,
    partialError: null as string | null
  },
  spendData: {
    dailyData: null as unknown,
    fallbackSummary: null as unknown,
    todayWeekdayIndex: 3,
    loading: false,
    refreshing: false,
    hasLoaded: true,
    settled: true,
    error: null as string | null
  },
  headerProps: null as null | {
    pendingApprovalCount: number
    activeDelegationCount: number
    waitingForModelCount?: number
    hasBriefingDate?: boolean
    hasDigestSlot?: boolean
    hasEmergencyStopSlot?: boolean
  }
}))

vi.mock('@/components/settings/navigation/open-model-connect-dialog', () => ({
  openPelagoModelConnectDialog: mocks.openModelConnect
}))
vi.mock('@/pelago-shell/pelago-topbar-context', () => ({
  usePelagoTopBarMounted: () => true,
  usePelagoCompanyDeskMounted: () => true
}))
vi.mock('@/components/dashboard/snapshot/useLiveDashboardSnapshot', () => ({
  useLiveDashboardSnapshot: () => ({ cards: mocks.dashboardCards })
}))
vi.mock('@/components/activity/inbox/use-live-access-requests', () => ({
  useLiveAccessRequests: () => mocks.accessRequests
}))
vi.mock('@/lib/bot-catalog-snapshot', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readBotItemsNeedingOwner: (bot: Bot) => mocks.needsYouMap.get(bot.id) ?? 0
}))
vi.mock('@/components/settings/bots/ztc-shared/pelago-model-fabric-client', () => ({
  listModelFabricProviders: mocks.listProviders
}))
vi.mock('./use-pelago-digest-runner', () => ({
  usePelagoDigestRunner: () => ({
    digestBusy: false,
    digestUnavailable: false,
    digestMode: 'ai',
    savingDigestMode: false,
    handleSetDigestMode: vi.fn(),
    handleGenerateDigest: vi.fn(),
    handleAskChiefDigest: vi.fn()
  })
}))
vi.mock('./use-pelago-briefing-recent-results', () => ({
  usePelagoBriefingRecentResults: () => ({
    ...mocks.recentResults,
    refresh: vi.fn(async () => {})
  })
}))
vi.mock('./use-pelago-briefing-spend', () => ({
  usePelagoBriefingSpend: () => ({
    ...mocks.spendData,
    refresh: vi.fn(async () => {})
  })
}))
vi.mock('../automations/emergency-stop/use-automation-emergency-stop', () => ({
  useAutomationEmergencyStop: () => ({
    status: {
      stopped: false,
      unreadable: false,
      stoppedAt: null,
      stoppedByKind: null,
      stoppedByBotId: null,
      stoppedByName: null,
      reason: null,
      resumedAt: null,
      updatedAt: 0,
      heldCount: 0,
      heldEventsCount: 0,
      heldOnceCount: 0,
      heldItems: [],
      replayingHeld: false
    },
    loading: false,
    saving: false,
    refresh: vi.fn(async () => {}),
    stopAll: vi.fn(async () => true),
    resumeAll: vi.fn(async () => true)
  })
}))
vi.mock('@/pelago-shell/PelagoBriefingEmptyAndHeader', () => ({
  PelagoBriefingEmptyState: () => <div data-testid="empty-state" />,
  PelagoBriefingHeader: (props: {
    pendingApprovalCount: number
    activeDelegationCount: number
    waitingForModelCount?: number
    briefingDateText?: string
    digestSlot?: React.ReactNode
    emergencyStopSlot?: React.ReactNode
  }) => {
    mocks.headerProps = {
      waitingForModelCount: props.waitingForModelCount,
      pendingApprovalCount: props.pendingApprovalCount,
      activeDelegationCount: props.activeDelegationCount,
      hasBriefingDate: Boolean(props.briefingDateText),
      hasDigestSlot: Boolean(props.digestSlot),
      hasEmergencyStopSlot: Boolean(props.emergencyStopSlot)
    }
    return (
      <div data-testid="briefing-header" data-pending={props.pendingApprovalCount}>
        {props.digestSlot}
        {props.emergencyStopSlot}
      </div>
    )
  }
}))
vi.mock('./PelagoAskChiefBar', () => ({
  PelagoAskChiefBar: () => <div data-testid="ask-chief-big-card" />
}))
vi.mock('./PelagoBriefingDecisionsCard', () => ({
  PelagoBriefingDecisionsCard: () => <div data-testid="briefing-decisions-card" />
}))
vi.mock('./PelagoBriefingRecentResultsCard', () => ({
  PelagoBriefingRecentResultsCard: () => <div data-testid="briefing-recent-results-card" />
}))
vi.mock('./PelagoBriefingSpendCard', () => ({
  PelagoBriefingSpendCard: () => <div data-testid="briefing-spend-card" />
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
vi.mock('./PelagoHomeQuickLinksCard', () => ({
  PelagoHomeQuickLinksCard: () => <div data-testid="quick-links-card" />
}))
vi.mock('./PelagoEmployeeSuggestions', () => ({
  PelagoEmployeeSuggestions: () => <section data-testid="employee-suggestions" />
}))
vi.mock('./PelagoSystemStatusStrip', () => ({
  PelagoSystemStatusStrip: () => <div data-testid="status-strip" />
}))
vi.mock('../pelago-org/PelagoDepartmentEfficiencyCard', () => ({
  PelagoDepartmentEfficiencyCard: () => <div data-testid="efficiency-card" />
}))

import { PelagoHomeBentoView } from './PelagoHomeBentoView'
import { resetOwnerBotItemsForTests } from './pelago-owner-bot-items-store'
import { resetOwnerWaitingForTests } from './pelago-owner-waiting-store'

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
  bots: readonly Bot[] = [SAMPLE_BOT],
  onOpenModelRegistry: () => void = vi.fn(),
  showOverview = false,
  offline = false
) {
  return render(
    <PelagoHomeBentoView
      hostId="local"
      target={{ kind: 'local' }}
      offline={offline}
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
      showOverview={showOverview}
      cards={[]}
      filteredCards={[]}
      error={null}
      removingDemo={false}
      refreshBusy={false}
      onNavigateSection={vi.fn()}
      onOpenModelRegistry={onOpenModelRegistry}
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
  mocks.recentResults = {
    rows: [],
    doneCount: 0,
    failedCount: 0,
    countsExact: true,
    failingSchedules: [],
    loading: false,
    refreshing: false,
    hasLoaded: true,
    settled: true,
    error: null,
    partialError: null
  }
  mocks.spendData = {
    dailyData: null,
    fallbackSummary: null,
    todayWeekdayIndex: 3,
    loading: false,
    refreshing: false,
    hasLoaded: true,
    settled: true,
    error: null
  }
  mocks.openModelConnect.mockReset()
  mocks.listProviders.mockReset().mockRejectedValue(new Error('offline'))
})

afterEach(() => {
  cleanup()
  resetOwnerBotItemsForTests()
  resetOwnerWaitingForTests()
})

describe('PelagoHomeBentoView three-card Briefing Home vs serene idle, loading guard, and capsule parity', () => {
  it('stays in loading state until recent results and spend settle so serene-idle never flickers on initial open, and routes errors/offline to active 3-card view', () => {
    mocks.recentResults.settled = false
    mocks.recentResults.loading = true
    const first = renderBento()
    expect(first.container.querySelector('[data-pelago-home-bento="loading"]')).not.toBeNull()
    expect(first.container.querySelector('[data-pelago-home-bento="quiet"]')).toBeNull()
    first.unmount()

    mocks.recentResults.settled = true
    mocks.recentResults.loading = false
    mocks.spendData.settled = false
    mocks.spendData.loading = true
    const second = renderBento()
    expect(second.container.querySelector('[data-pelago-home-bento="loading"]')).not.toBeNull()
    expect(second.container.querySelector('[data-pelago-home-bento="quiet"]')).toBeNull()
    second.unmount()

    // Error during initial probe must show active 3-card view (honest error card), never quiet page.
    mocks.spendData.settled = true
    mocks.spendData.loading = false
    mocks.spendData.error = 'Ledger error'
    const errored = renderBento()
    expect(errored.container.querySelector('[data-pelago-home-bento="active"]')).not.toBeNull()
    expect(errored.container.querySelector('[data-pelago-home-bento="quiet"]')).toBeNull()
    errored.unmount()

    // Offline with no data must show active 3-card view so offline cards show, never quiet page.
    mocks.spendData.error = null
    const off = renderBento(makeOrgState(), 0, [SAMPLE_BOT], vi.fn(), false, true)
    expect(off.container.querySelector('[data-pelago-home-bento="active"]')).not.toBeNull()
    expect(off.container.querySelector('[data-pelago-home-bento="quiet"]')).toBeNull()
  })

  it('renders serene quiet mode when settled with zero pending items, cards, results, spend, and errors', () => {
    const { container } = renderBento()
    expect(container.querySelector('[data-pelago-home-bento="quiet"]')).not.toBeNull()
    expect(screen.queryByTestId('briefing-decisions-card')).toBeNull()
  })

  it('renders exactly ONE floating Ask Chief capsule and ZERO big Ask Chief card across default Home, expanded Overview, and quiet Home', () => {
    // 1. Default 3-card Home
    mocks.needsYouMap = new Map([['bot-1', 1]])
    const active = renderBento(makeOrgState(), 0, [SAMPLE_BOT], vi.fn(), false)
    expect(active.container.querySelector('[data-pelago-home-bento="active"]')).not.toBeNull()
    expect(document.querySelectorAll('[data-pelago-chief-capsule]')).toHaveLength(1)
    expect(screen.queryByTestId('ask-chief-big-card')).toBeNull()
    active.unmount()

    // 2. Expanded "Tasks & schedules" Overview
    const expanded = renderBento(makeOrgState(), 0, [SAMPLE_BOT], vi.fn(), true)
    expect(expanded.container.querySelector('[data-pelago-home-overview]')).not.toBeNull()
    expect(document.querySelectorAll('[data-pelago-chief-capsule]')).toHaveLength(1)
    expect(screen.queryByTestId('ask-chief-big-card')).toBeNull()
    expanded.unmount()

    // 3. Quiet serene-idle Home
    mocks.needsYouMap = new Map()
    const quiet = renderBento(makeOrgState(), 0, [SAMPLE_BOT], vi.fn(), false)
    expect(quiet.container.querySelector('[data-pelago-home-bento="quiet"]')).not.toBeNull()
    expect(document.querySelectorAll('[data-pelago-chief-capsule]')).toHaveLength(1)
    expect(screen.queryByTestId('ask-chief-big-card')).toBeNull()
    quiet.unmount()
  })

  it('never hides the Decisions card when a bot has needs_you items', () => {
    mocks.needsYouMap = new Map([['bot-1', 2]])
    const { container } = renderBento()
    expect(container.querySelector('[data-pelago-home-bento="active"]')).not.toBeNull()
    expect(screen.getByTestId('briefing-decisions-card')).toBeTruthy()
  })

  it('never hides the Decisions card when a host access request is pending', () => {
    mocks.accessRequests = [
      {
        hostId: 'local',
        requestId: 'req-1',
        botId: 'bot-1',
        source: 'slack',
        createdAt: 1,
        requester: { name: 'Alice' }
      }
    ]
    const { container } = renderBento()
    expect(container.querySelector('[data-pelago-home-bento="active"]')).not.toBeNull()
    expect(screen.getByTestId('briefing-decisions-card')).toBeTruthy()
  })

  it('never hides the Decisions card when a coding agent session needs attention', () => {
    mocks.dashboardCards = [{ bucket: 'attention', paneKey: 'pane-1' }]
    const { container } = renderBento()
    expect(container.querySelector('[data-pelago-home-bento="active"]')).not.toBeNull()
    expect(screen.getByTestId('briefing-decisions-card')).toBeTruthy()
  })

  it.each(['submitted', 'failed', 'escalated'] as const)(
    'never hides the Decisions card when a %s delegation exists',
    (status) => {
      const delegation = {
        delegationId: 'D-1',
        assigneeBotId: 'bot-1',
        status
      } as unknown as PelagoDelegationRecord
      const { container } = renderBento(makeOrgState({ delegations: [delegation] }))
      expect(container.querySelector('[data-pelago-home-bento="active"]')).not.toBeNull()
      expect(screen.getByTestId('briefing-decisions-card')).toBeTruthy()
      expect(mocks.headerProps?.pendingApprovalCount).toBe(1)
    }
  )

  it('never hides the Decisions card in Quiet Home or 0-bot mode when pendingExternalCliAsks is non-empty', () => {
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

    const { container, unmount } = renderBento(orgWithCliAsk, 0, [SAMPLE_BOT])
    expect(container.querySelector('[data-pelago-home-bento="active"]')).not.toBeNull()
    expect(screen.getByTestId('briefing-decisions-card')).toBeTruthy()
    expect(mocks.headerProps?.pendingApprovalCount).toBe(1)
    unmount()

    const zeroBot = renderBento(orgWithCliAsk, 0, [])
    expect(zeroBot.container.querySelector('[data-pelago-home-bento="active"]')).not.toBeNull()
    expect(screen.getByTestId('briefing-decisions-card')).toBeTruthy()
    expect(mocks.headerProps?.pendingApprovalCount).toBe(1)
  })

  it('excludes quiet-folded HEARTBEAT_OK submitted delegations from Briefing header pending count', () => {
    const org = makeOrgState({
      pendingProposals: [
        {
          proposalId: 'P-1',
          actorBotId: 'bot-1',
          actorBotName: 'Chief',
          action: 'bot.configure',
          targetId: 'bot-1',
          summary: 'Change',
          payloadJson: '{}',
          status: 'pending',
          createdAt: 1
        } as unknown as PelagoOrgStateSnapshot['pendingProposals'][number]
      ],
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
    expect(mocks.headerProps?.pendingApprovalCount).toBe(2)
  })

  it('places the floating capsule and three cards in wide 1.48:1 / narrow 1.23:1 / single-column DOM order and hides legacy blocks by default', () => {
    mocks.needsYouMap = new Map([['bot-1', 1]])
    const departments = [{ deptId: 'd1', name: 'Sales' }] as unknown as PelagoOrgStateSnapshot['departments']
    const { container } = renderBento(makeOrgState({ departments }))

    const capsule = container.querySelector('[data-pelago-chief-capsule]') as HTMLElement
    const decisions = screen.getByTestId('briefing-decisions-card')
    const recent = screen.getByTestId('briefing-recent-results-card')
    const spend = screen.getByTestId('briefing-spend-card')
    const grid = container.querySelector('[data-pelago-briefing-grid]') as HTMLElement

    expect(capsule).not.toBeNull()
    expect(mocks.headerProps?.hasBriefingDate).toBe(true)
    expect(mocks.headerProps?.hasEmergencyStopSlot).toBe(true)
    expect(mocks.headerProps?.hasDigestSlot).toBe(false)

    // DOM / single-column order: Decisions -> Yesterday to Today -> Spend & Anomalies.
    expect(decisions.compareDocumentPosition(recent) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(recent.compareDocumentPosition(spend) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    // Responsive 1.48:1 wide + 1.23:1 narrow 2-column grid classes without CSS order hacks.
    expect(grid.className).toContain('@[64rem]/briefing-board:grid-cols-[minmax(0,1.48fr)_minmax(0,1fr)]')
    expect(grid.className).toContain('@[46rem]/briefing-board:grid-cols-[minmax(0,1.23fr)_minmax(0,1fr)]')
    expect(grid.className).not.toMatch(/\border-/)

    // Legacy overview blocks and 4 status tiles are hidden on default Home.
    expect(screen.queryByTestId('status-strip')).toBeNull()
    expect(screen.queryByTestId('cards-section')).toBeNull()
    expect(screen.queryByTestId('efficiency-card')).toBeNull()
    expect(screen.queryByTestId('employee-suggestions')).toBeNull()
    expect(screen.queryByTestId('side-stack')).toBeNull()
    expect(screen.queryByTestId('quick-links-card')).toBeNull()
  })

  it('reveals all preserved legacy Home blocks when Tasks & schedules (showOverview) is turned on', () => {
    const departments = [{ deptId: 'd1', name: 'Sales' }] as unknown as PelagoOrgStateSnapshot['departments']
    const delegations = [
      { delegationId: 'D-1', assigneeBotId: 'bot-1', status: 'submitted', title: 'Report' }
    ] as unknown as PelagoDelegationRecord[]
    renderBento(makeOrgState({ delegations, departments }), 0, [SAMPLE_BOT], vi.fn(), true)

    expect(mocks.headerProps?.hasDigestSlot).toBe(true)
    expect(screen.getByTestId('digest-menu')).toBeTruthy()
    expect(screen.getByTestId('cards-section')).toBeTruthy()
    expect(screen.getByTestId('efficiency-card')).toBeTruthy()
    expect(screen.getByTestId('employee-suggestions')).toBeTruthy()
    expect(screen.getByTestId('side-stack')).toBeTruthy()
    expect(screen.getByTestId('quick-links-card')).toBeTruthy()
    expect(screen.queryByTestId('status-strip')).toBeNull()
  })
})

describe('PelagoHomeBentoView without a usable AI model', () => {
  const step = (container: HTMLElement) =>
    container.querySelector('[data-pelago-connect-model-step]')

  it('names the missing step and opens the direct connect-model dialog without navigating to Model Routing Center', async () => {
    mocks.listProviders.mockResolvedValue({ providers: [], routeGroups: [] })
    const onOpenModelRegistry = vi.fn()
    const { container, unmount } = renderBento(
      makeOrgState(),
      0,
      [SAMPLE_BOT],
      onOpenModelRegistry
    )
    await waitFor(() => expect(step(container)).not.toBeNull())
    expect(mocks.headerProps?.waitingForModelCount).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: 'Connect a model' }))
    expect(mocks.openModelConnect).toHaveBeenCalledWith({ kind: 'local' })
    expect(onOpenModelRegistry).not.toHaveBeenCalled()
    unmount()

    mocks.listProviders.mockResolvedValue({
      providers: [
        {
          id: 'ollama',
          enabled: true,
          authHeaderMode: 'none',
          keys: [],
          models: [{ id: 'qwen3', enabled: true }]
        }
      ],
      routeGroups: []
    })
    const ready = renderBento()
    await waitFor(() => expect(mocks.listProviders).toHaveBeenCalledTimes(2))
    await Promise.resolve()
    expect(step(ready.container)).toBeNull()
    expect(mocks.headerProps?.waitingForModelCount).toBe(0)
  })

  it('does not ask for a model when the host cannot say, or for employees that sign in themselves', async () => {
    const unknown = renderBento()
    await waitFor(() => expect(mocks.listProviders).toHaveBeenCalledTimes(1))
    await Promise.resolve()
    expect(step(unknown.container)).toBeNull()
    unknown.unmount()

    const claude = renderBento(makeOrgState(), 0, [{ ...SAMPLE_BOT, agent: 'claude' } as Bot])
    expect(step(claude.container)).toBeNull()
    expect(mocks.listProviders).toHaveBeenCalledTimes(1)
  })
})
