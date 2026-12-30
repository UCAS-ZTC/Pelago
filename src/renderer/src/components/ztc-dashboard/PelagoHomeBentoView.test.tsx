// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UnifiedApprovalAsk } from '../../../../shared/approvals/unified-approval-ask'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'

const mocks = vi.hoisted(() => ({
  dashboardCards: [] as { bucket: string; paneKey: string }[],
  accessRequests: [] as { hostId: string; requestId: string }[],
  needsYouMap: new Map<string, number>(),
  listProviders: vi.fn(),
  openModelConnect: vi.fn(),
  showNeedsYou: true,
  showSuggestions: false,
  headerProps: null as null | {
    pendingApprovalCount: number
    activeDelegationCount: number
    waitingForModelCount?: number
  }
}))

vi.mock('@/components/settings/navigation/open-model-connect-dialog', () => ({
  openPelagoModelConnectDialog: mocks.openModelConnect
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
vi.mock('@/components/settings/bots/ztc-shared/pelago-model-fabric-client', () => ({
  listModelFabricProviders: mocks.listProviders
}))
vi.mock('./use-pelago-digest-runner', () => ({
  usePelagoDigestRunner: () => ({
    digestBusy: false,
    digestUnavailable: false,
    handleGenerateDigest: vi.fn(),
    handleAskChiefDigest: vi.fn()
  })
}))
vi.mock('@/pelago-shell/PelagoBriefingEmptyAndHeader', () => ({
  PelagoBriefingEmptyState: () => <div data-testid="empty-state" />,
  PelagoBriefingHeader: (props: {
    pendingApprovalCount: number
    activeDelegationCount: number
    waitingForModelCount?: number
  }) => {
    mocks.headerProps = {
      waitingForModelCount: props.waitingForModelCount,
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
  PelagoNeedsYouInbox: () => (mocks.showNeedsYou ? <div data-testid="needs-you-inbox" /> : null)
}))
vi.mock('./PelagoEmployeeSuggestions', () => ({
  PelagoEmployeeSuggestions: ({ className }: { className?: string }) =>
    mocks.showSuggestions ? (
      <section data-testid="employee-suggestions" className={className} />
    ) : null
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
  bots: readonly Bot[] = [SAMPLE_BOT],
  onOpenModelRegistry: () => void = vi.fn()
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
  mocks.showNeedsYou = true
  mocks.showSuggestions = false
  mocks.openModelConnect.mockReset()
  mocks.listProviders.mockReset().mockRejectedValue(new Error('offline'))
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

  it('shows the figures by department only when there is a department', () => {
    const delegations = [
      { delegationId: 'D-1', assigneeBotId: 'bot-1', status: 'submitted', title: 'Report' }
    ] as unknown as PelagoDelegationRecord[]
    const { unmount } = renderBento(makeOrgState({ delegations }))
    expect(screen.queryByTestId('efficiency-card')).toBeNull()
    unmount()
    const departments = [{ deptId: 'd1', name: 'Sales' }] as unknown as PelagoOrgStateSnapshot['departments']
    renderBento(makeOrgState({ delegations, departments }))
    expect(screen.getByTestId('efficiency-card')).toBeTruthy()
  })
  it('places Needs You before employee suggestions in DOM/single-column order while preserving wide 2-column grid and leaving no empty blocks', () => {
    mocks.showSuggestions = true
    mocks.needsYouMap = new Map([['bot-1', 1]])
    const { container, unmount } = renderBento()

    const topGrid = container.querySelector('[data-pelago-home-top-grid]') as HTMLElement
    const rightStack = container.querySelector('[data-pelago-home-right-stack]') as HTMLElement
    const askChief = screen.getByTestId('ask-chief')
    const inbox = screen.getByTestId('needs-you-inbox')
    const suggestions = screen.getByTestId('employee-suggestions')

    // Single-column visual order matches DOM/keyboard/screen-reader order without CSS order hacks.
    expect(askChief.compareDocumentPosition(inbox) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(inbox.compareDocumentPosition(suggestions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    for (const el of [topGrid, ...Array.from(topGrid.children)]) {
      expect(el.className).not.toMatch(/\border-/)
    }

    // Wide two-column grid geometry stays intact (left 8 cols: Ask Chief + Suggestions, right 4 cols spanning 2 rows: Inbox + Status).
    expect(topGrid.className).toContain('@[68rem]/rail-page:grid-cols-12')
    expect(topGrid.className).toContain('@[68rem]/rail-page:grid-rows-[auto_1fr]')
    expect(rightStack.className).toContain('@[68rem]/rail-page:col-span-4')
    expect(rightStack.className).toContain('@[68rem]/rail-page:col-start-9')
    expect(rightStack.className).toContain('@[68rem]/rail-page:row-span-2')
    expect(suggestions.className).toContain('@[68rem]/rail-page:col-span-8')
    expect(suggestions.className).toContain('@[68rem]/rail-page:row-start-2')
    unmount()

    // When nothing needs you and there are no suggestions, no empty wrapper box is left behind.
    mocks.showNeedsYou = false
    mocks.showSuggestions = false
    mocks.needsYouMap = new Map([['bot-1', 1]])
    const emptyCheck = renderBento()
    const cleanGrid = emptyCheck.container.querySelector('[data-pelago-home-top-grid]') as HTMLElement
    const cleanRight = emptyCheck.container.querySelector('[data-pelago-home-right-stack]') as HTMLElement
    expect(cleanGrid.children).toHaveLength(2)
    expect(cleanRight.children).toHaveLength(1)
    expect(cleanRight.firstElementChild?.getAttribute('data-testid')).toBe('status-strip')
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
