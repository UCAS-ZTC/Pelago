// @vitest-environment happy-dom
// One company with every kind of matter that waits for the owner, in the real tables. Home, the sidebar and the team
// page have to give the same number, every matter in it has to be reachable on the team page, and "in progress" has to
// mean the same tasks everywhere.
import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { PelagoOrgStore } from '../../../../main/bots/pelago-org/pelago-org-store'
import { listDelegationsForWindow } from '../../../../main/bots/pelago-org/pelago-delegations-for-window'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDelegationStatus } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import { EMPLOYEE_ANSWER_MS } from '../../../../shared/ztc-bots/pelago-owner-attention'
import type { PelagoOrgStateSnapshot } from './pelago-org-client'

const host = vi.hoisted(() => ({
  store: null as unknown,
  items: [] as unknown[],
  drafts: [] as unknown[],
  access: [] as unknown[],
  cards: [] as unknown[]
}))

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), dismiss: vi.fn() })
}))
vi.mock('@/components/dashboard/snapshot/useLiveDashboardSnapshot', () => ({
  useLiveDashboardSnapshot: () => ({ cards: host.cards })
}))
vi.mock('@/components/activity/inbox/use-live-access-requests', () => ({
  useLiveAccessRequests: () => host.access
}))
vi.mock('@/components/ztc-dashboard/use-pelago-host-selection', () => ({
  useSelectedPelagoHostId: () => 'local'
}))
vi.mock('@/lib/bot-catalog-snapshot', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readBots: () => BOTS,
  readBotItemsNeedingOwner: (bot: { id: string }) => (bot.id === 'ada' ? host.items.length : 0),
  subscribeToBotChanges: () => () => {}
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  callRuntimeRpc: async (_target: unknown, method: string, params: Record<string, unknown>) => {
    switch (method) {
      case 'bots.org.ownerWaiting':
        return store().readOwnerWaiting({
          ...(params as unknown as Parameters<PelagoOrgStore['readOwnerWaiting']>[0]),
          now: Date.now()
        })
      case 'bots.org.state':
        return orgState()
      case 'bots.items.owner.list':
        return { items: host.items }
      case 'pelago.pipelines.drafts.list':
        return { drafts: host.drafts }
      case 'bots.groups.list':
        return { groups: [] }
      default:
        throw new RuntimeRpcCallError({
          ok: false,
          error: { code: 'method_not_found', message: 'method_not_found' }
        } as never)
    }
  }
}))

import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { usePelagoRailAttention } from '../app-rail/use-pelago-rail-attention'
import { PelagoBriefingDecisionsCard } from '../ztc-dashboard/PelagoBriefingDecisionsCard'
import { resetOwnerBotItemsForTests } from '../ztc-dashboard/pelago-owner-bot-items-store'
import { resetOwnerWaitingForTests } from '../ztc-dashboard/pelago-owner-waiting-store'
import { resetPelagoTriageStoreForTests } from '../ztc-dashboard/pelago-triage-snooze-store'
import { usePelagoHomeAttentionSummary } from '../ztc-dashboard/use-pelago-home-attention-summary'
import { usePelagoCompanySidebarNav } from '@/pelago-shell/use-pelago-company-sidebar-nav'
import { PelagoOrgPanel } from './PelagoOrgPanel'
import { computePyramidTaskStats } from './pelago-org-pyramid-metrics'
import { requestPelagoOrgRailNavigation } from './pelago-org-rail-navigation'
import { resetPelagoOrgStateForTests } from './use-pelago-org-state'

const BOTS = ['lead', 'ada'].map(
  (id) =>
    ({
      id,
      name: id === 'ada' ? 'Ada' : 'Lea',
      hostId: 'local',
      agent: 'pelago-direct',
      folderWorkspaceId: `fw-${id}`,
      paused: false
    }) as unknown as Bot
)
const LONG_AGO = 1_000
const store = (): PelagoOrgStore => host.store as PelagoOrgStore
let state: PelagoOrgStateSnapshot

function orgState(): PelagoOrgStateSnapshot {
  return state
}

async function readState(more: Partial<PelagoOrgStateSnapshot> = {}): Promise<void> {
  state = {
    tree: [],
    departments: [],
    governancePolicy: 'balanced',
    defaultDelegationTimeoutMinutes: 15,
    chiefGroupTriage: true,
    recentAudits: [],
    pendingProposals: store().listOwnerProposals(1_000),
    pendingDelegationQuestions: store().listDelegationQuestions({ openOnly: true, ownerOnly: true }),
    // What `bots.org.state` sends.
    delegations: await listDelegationsForWindow(
      { listDelegations: async (filter) => store().listDelegations(filter) },
      { limit: 100 }
    ),
    ...more
  }
}

function task(
  title: string,
  status: PelagoDelegationStatus,
  { at = LONG_AGO, by = null }: { at?: number; by?: string | null } = {}
): string {
  const { delegationId } = store().createDelegation(
    { issuerBotId: by, assigneeBotId: 'ada', title, body: 'x' },
    at
  )
  store().updateDelegation(delegationId, { status, summary: 'Done.' }, at)
  return delegationId
}

/** Ten matters that wait for the owner, and around them everything that must not be counted. */
async function everyKind(): Promise<void> {
  const now = Date.now()
  task('Menu handed in', 'submitted')
  task('Poster stuck', 'stalled')
  task('Flyer given up', 'escalated')
  task('Unchecked for long', 'submitted', { by: 'lead', at: now - EMPLOYEE_ANSWER_MS - 1_000 })
  store().createProposal(
    { actorBotId: 'ada', actorBotName: 'Ada', action: 'bot.configure', targetId: 'ada', summary: 'Change', payloadJson: '{}' },
    LONG_AGO
  )
  store().createDelegationQuestion({
    direction: 'upward',
    sourceKind: 'delegation',
    taskTitle: 'Which colour?',
    askerBotId: 'ada',
    questionText: 'Red or blue?',
    questionNorm: 'red or blue',
    hopChain: [],
    currentTargetBotId: null
  })
  host.items = [{ uid: 'i1', number: 7, title: 'Pick a date', status: 'needs_you', lastActivityAt: now }]
  host.drafts = [
    {
      pipelineId: 'pipe-1',
      name: 'Weekly news',
      createdByBotId: 'ada',
      replacesVersion: null,
      updatedAt: LONG_AGO,
      plan: { steps: [], schedule: null }
    }
  ]
  // Not the owner's: a fresh report to a colleague, a patrol with nothing to say, a question to the lead.
  task('Just handed to Lea', 'submitted', { by: 'lead', at: now })
  const quiet = task('Patrol', 'submitted')
  store().updateDelegation(quiet, { summary: 'HEARTBEAT_OK' }, LONG_AGO)
  // Dealt with: the lead gave the work out again.
  const poster = store().createDelegation({ issuerBotId: null, assigneeBotId: 'lead', title: 'Posters', body: 'x' }, LONG_AGO)
  store().updateDelegation(poster.delegationId, { status: 'accepted', settledAt: now }, now)
  for (const status of ['failed', 'stalled'] as const) {
    const { delegationId } = store().createDelegation(
      { issuerBotId: 'lead', parentDelegationId: poster.delegationId, assigneeBotId: 'ada', title: `Was ${status}`, body: 'x' },
      LONG_AGO
    )
    store().updateDelegation(delegationId, { status }, LONG_AGO)
  }
  // In progress long before the newest hundred tasks.
  task('Old but running', 'in_progress')
  task('About to start', 'assigned')
  task('Being redone', 'in_progress', { by: 'lead' })
  for (let index = 0; index < 150; index += 1) {
    task(`Accepted ${index}`, 'accepted', { at: 2_000 + index })
  }
  await readState({
    pendingExternalCliAsks: [
      {
        askId: 'cli-1',
        screenAskId: 's1',
        source: 'external_cli_gate',
        sessionId: 's',
        toolName: 'Bash',
        title: 'Run the build',
        detail: null,
        options: [],
        createdAt: LONG_AGO
      }
    ],
    automationNeedsOwner: [
      {
        automationId: 'auto-1',
        automationName: 'Morning post',
        botId: 'ada',
        botName: 'Ada',
        runId: 'run-1',
        sessionId: null,
        dayKey: '2027-01-01',
        summary: '',
        needs: 'The password changed.',
        createdAt: LONG_AGO,
        otherTasksPausedToday: false
      }
    ]
  })
}

const WAITING = 10
const IN_PROGRESS = 3

function showTeamPage(): HTMLElement {
  return render(
    <TooltipProvider>
      <PelagoOrgPanel
        hostId="local"
        target={{ kind: 'local' }}
        bots={BOTS}
        state={state}
        loading={false}
        error={null}
        onRefresh={async () => {}}
      />
    </TooltipProvider>
  ).container
}

beforeEach(() => {
  host.store = PelagoOrgStore.open(':memory:')
  host.items = []
  host.drafts = []
  resetPelagoOrgStateForTests()
  resetOwnerBotItemsForTests()
  resetOwnerWaitingForTests()
  resetPelagoTriageStoreForTests()
})
afterEach(() => {
  cleanup()
  store().dispose()
})

describe('what needs the owner', () => {
  it('is one number on Home, in the sidebar and on the team page', async () => {
    await everyKind()
    const home = render(
      <TooltipProvider>
        <PelagoBriefingDecisionsCard
          hostId="local"
          bots={BOTS}
          orgState={state}
          target={{ kind: 'local' }}
          refreshSeq={0}
          onNavigateSection={() => {}}
          onRefreshOrg={async () => {}}
        />
      </TooltipProvider>
    ).container
    const rail = renderHook(() => usePelagoRailAttention())
    const team = showTeamPage()
    await waitFor(() =>
      expect(
        home
          .querySelector('[data-pelago-briefing-decisions-total]')
          ?.getAttribute('data-pelago-briefing-decisions-total')
      ).toBe(String(WAITING))
    )
    await waitFor(() => expect(rail.result.current.homeNeedsYou).toBe(WAITING))
    await waitFor(() =>
      expect(
        team.querySelector('[data-pelago-org-needs-action]')?.getAttribute('data-pelago-org-needs-action')
      ).toBe(String(WAITING))
    )
    const nav = renderHook(() =>
      usePelagoCompanySidebarNav({
        activeView: 'ztc-dashboard',
        ztcSection: 'cards',
        ztcSharedHubTab: 'memory',
        repoCount: 0,
        activeBotId: null,
        resolvedActiveGroupId: null,
        homeNeedsYou: rail.result.current.homeNeedsYou,
        stableWorkingBots: [],
        flatSortedBots: [],
        shortcutsEnabled: false,
        runNav: () => {},
        openBotNav: () => {}
      })
    )
    expect(
      nav.result.current.primaryItems
        .filter((item) => item.badge)
        .map(({ id, badge }) => [id, badge])
    ).toEqual([
      ['briefing', WAITING],
      ['org', WAITING]
    ])
  })

  it('can be reached on the team page, down to a question of a command line', async () => {
    await everyKind()
    const team = showTeamPage()
    const section = await waitFor(() => {
      const found = team.querySelector<HTMLElement>('[data-pelago-org-needs-action]')
      expect(found?.querySelectorAll('[data-pelago-org-needs-action-row]')).toHaveLength(5)
      return found!
    })
    for (const title of ['Which colour?', 'Pick a date', 'Morning post', 'Run the build']) {
      expect(within(section).getByText(title)).toBeTruthy()
    }
    fireEvent.click(within(section).getByText('Run the build'))
    expect(within(await screen.findByRole('dialog')).getAllByText(/Run the build/).length).toBeGreaterThan(0)
  })

  it('shows nothing at all when nothing waits', async () => {
    task('Running', 'in_progress')
    await readState()
    const team = showTeamPage()
    const rail = renderHook(() => usePelagoRailAttention())
    await waitFor(() => expect(rail.result.current.activeDelegations).toBe(1))
    expect(rail.result.current.homeNeedsYou).toBe(0)
    expect(team.querySelector('[data-pelago-org-needs-action]')).toBeNull()
  })
})

describe('what is in progress', () => {
  it('is the same tasks on Home, in the sidebar, on the team page and in the chart, however old they are', async () => {
    await everyKind()
    const rail = renderHook(() => usePelagoRailAttention())
    await waitFor(() => expect(rail.result.current.activeDelegations).toBe(IN_PROGRESS))
    const home = renderHook(() =>
      usePelagoHomeAttentionSummary({
        hostId: 'local',
        target: { kind: 'local' },
        offline: false,
        bots: BOTS,
        orgState: state,
        pendingApprovalCount: 0
      })
    )
    expect(home.result.current.activeDelegations).toBe(IN_PROGRESS)
    expect(computePyramidTaskStats(state.delegations).get('ada')).toEqual({
      active: IN_PROGRESS,
      stalled: 1
    })
  })

  it('opens as a list of exactly these tasks', async () => {
    await everyKind()
    requestPelagoOrgRailNavigation({ tab: 'approvals', focus: 'delegations', onlyInProgress: true })
    const team = showTeamPage()
    const filter = await waitFor(() => {
      const button = team.querySelector('[data-pelago-delegations-filter="in-progress"]')
      expect(button?.getAttribute('aria-pressed')).toBe('true')
      return button!
    })
    expect(filter.textContent).toContain(String(IN_PROGRESS))
    for (const title of ['Old but running', 'About to start', 'Being redone']) {
      expect(screen.getByText(title)).toBeTruthy()
    }
    expect(screen.queryByText('Accepted 149')).toBeNull()
    fireEvent.click(team.querySelector('[data-pelago-delegations-filter="recent"]')!)
    expect(screen.getByText('Accepted 149')).toBeTruthy()
  })
})
