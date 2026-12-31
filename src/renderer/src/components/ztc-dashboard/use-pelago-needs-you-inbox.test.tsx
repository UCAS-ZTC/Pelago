// @vitest-environment happy-dom
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DashboardCard } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import type { Bot } from '../../../../shared/bot-types'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'

const REMOTE_HOST_ID: ExecutionHostId = 'ssh:remote-1'

const mocks = vi.hoisted(() => ({
  selectedHostId: 'local' as ExecutionHostId,
  dashboardCards: [] as DashboardCard[],
  accessRequests: [] as {
    hostId: ExecutionHostId
    requestId: string
    botId: string
    source: string
    createdAt: number
    requester: { name: string }
  }[],
  bots: [] as Bot[],
  needsOwnerByBotId: new Map<string, number>(),
  callRuntimeRpc: vi.fn(),
  fetchPelagoOrgState: vi.fn()
}))

vi.mock('@/components/dashboard/snapshot/useLiveDashboardSnapshot', () => ({
  useLiveDashboardSnapshot: () => ({ cards: mocks.dashboardCards })
}))
vi.mock('@/components/activity/inbox/use-live-access-requests', () => ({
  useLiveAccessRequests: () => mocks.accessRequests
}))
vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => mocks.bots
}))
vi.mock('@/lib/bot-catalog-snapshot', () => ({
  readBotHostState: () => 'live',
  readBotItemsNeedingOwner: (bot: Bot) => mocks.needsOwnerByBotId.get(bot.id) ?? 0,
  readBots: () => mocks.bots,
  subscribeToBotChanges: () => () => {}
}))
vi.mock('@/lib/bot-hosts', () => ({
  botTarget: (bot: Bot) =>
    bot.hostId === LOCAL_EXECUTION_HOST_ID
      ? { kind: 'local' as const }
      : { kind: 'environment' as const, environmentId: 'remote-1' },
  ownBotHost: () => ({ hostId: LOCAL_EXECUTION_HOST_ID, target: { kind: 'local' as const } }),
  useLiveBotHosts: () => [
    { hostId: LOCAL_EXECUTION_HOST_ID, target: { kind: 'local' as const } },
    { hostId: REMOTE_HOST_ID, target: { kind: 'environment' as const, environmentId: 'remote-1' } }
  ]
}))
vi.mock('@/lib/bots-changed-window-event', () => ({
  onBotsChanged: () => () => {}
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (...args: unknown[]) => mocks.callRuntimeRpc(...args)
}))
vi.mock('@/components/pelago-org/pelago-org-client', () => ({
  fetchPelagoOrgState: (...args: unknown[]) => mocks.fetchPelagoOrgState(...args)
}))
vi.mock('@/components/ztc-dashboard/use-pelago-host-selection', () => ({
  useSelectedPelagoHostId: () => mocks.selectedHostId
}))

import { draft } from '../pelago-workflows/workflow-plan.test-fixture'
import { usePelagoRailAttention } from '../app-rail/use-pelago-rail-attention'
import { resetPelagoOrgStateForTests } from '../pelago-org/use-pelago-org-state'
import { resetOwnerBotItemsForTests } from './pelago-owner-bot-items-store'
import { resetOwnerWaitingForTests } from './pelago-owner-waiting-store'
import { usePelagoNeedsYouInbox } from './use-pelago-needs-you-inbox'

function makeBot(id: string, hostId: ExecutionHostId, paused = false): Bot {
  return {
    id,
    name: id,
    hostId: hostId as Bot['hostId'],
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'pelago-direct',
    avatar: null,
    paused,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: `sess-${id}`,
    createdAt: 1,
    updatedAt: 1
  }
}

function makeCard(
  paneKey: string,
  bucket: DashboardCard['bucket'],
  executionHostId?: ExecutionHostId
): DashboardCard {
  return {
    paneKey,
    ptyId: null,
    agentType: 'claude',
    bucket,
    dotState: bucket === 'attention' ? 'waiting' : 'working',
    task: `Task ${paneKey}`,
    repoId: 'r1',
    worktreeId: 'w1',
    tabId: 't1',
    leafId: null,
    repoName: 'repo',
    worktreeName: 'main',
    ...(executionHostId ? { executionHostId } : {}),
    startedAt: 100,
    finishedAt: null,
    stateChangedAt: 200,
    unseen: true
  }
}

const proposal = (proposalId: string) => ({
  proposalId,
  actorBotId: 'bot-local-active',
  actorBotName: 'Alpha',
  action: 'bot.configure',
  targetId: 'bot-local-active',
  summary: 'Update soul',
  payloadJson: '{}',
  status: 'pending',
  createdAt: 50
})

afterEach(cleanup)
beforeEach(() => {
  vi.clearAllMocks()
  resetPelagoOrgStateForTests()
  resetOwnerBotItemsForTests()
  resetOwnerWaitingForTests()
  mocks.selectedHostId = LOCAL_EXECUTION_HOST_ID
  mocks.dashboardCards = [
    makeCard('local-attn', 'attention', LOCAL_EXECUTION_HOST_ID),
    makeCard('legacy-local-attn', 'attention'),
    makeCard('remote-attn', 'attention', REMOTE_HOST_ID),
    makeCard('local-work', 'working', LOCAL_EXECUTION_HOST_ID),
    makeCard('remote-work', 'working', REMOTE_HOST_ID)
  ]
  mocks.accessRequests = [
    {
      hostId: LOCAL_EXECUTION_HOST_ID,
      requestId: 'req-local',
      botId: 'bot-local-active',
      source: 'slack',
      createdAt: 10,
      requester: { name: 'Alice' }
    },
    {
      hostId: REMOTE_HOST_ID,
      requestId: 'req-remote',
      botId: 'bot-remote-active',
      source: 'slack',
      createdAt: 11,
      requester: { name: 'Bob' }
    }
  ]
  mocks.bots = [
    makeBot('bot-local-active', LOCAL_EXECUTION_HOST_ID, false),
    makeBot('bot-local-paused', LOCAL_EXECUTION_HOST_ID, true),
    makeBot('bot-remote-active', REMOTE_HOST_ID, false)
  ]
  mocks.needsOwnerByBotId = new Map([
    ['bot-local-active', 1],
    ['bot-local-paused', 2],
    ['bot-remote-active', 3]
  ])
  mocks.callRuntimeRpc.mockImplementation(
    async (_target: unknown, method: string, params: { botId: string }) =>
      method === 'bots.items.owner.list'
        ? {
            items: Array.from(
              { length: mocks.needsOwnerByBotId.get(params.botId) ?? 0 },
              (_, index) => ({
                uid: `u-${params.botId}-${index}`,
                number: index + 1,
                title: `Need owner for ${params.botId}`,
                status: 'needs_you',
                lastActivityAt: 300
              })
            )
          }
        : {}
  )
  mocks.fetchPelagoOrgState.mockImplementation(async (target: { kind: string }) =>
    target.kind === 'local'
      ? { pendingProposals: [proposal('p-local')], delegations: [] }
      : { pendingProposals: [proposal('p-r1'), proposal('p-r2')], delegations: [] }
  )
})

describe('usePelagoNeedsYouInbox & usePelagoRailAttention parity (P3-57)', () => {
  it('scopes dashboard attention cards, access requests, org proposals, and active (non-paused) bot items to the active host identically in inbox and rail', async () => {
    const localOrgState = {
      pendingProposals: [
        proposal('p-local')
      ],
      delegations: []
    } as unknown as PelagoOrgStateSnapshot

    const inbox = renderHook(() =>
      usePelagoNeedsYouInbox({
        hostId: LOCAL_EXECUTION_HOST_ID,
        bots: mocks.bots.filter((b) => b.hostId === LOCAL_EXECUTION_HOST_ID),
        orgState: localOrgState
      })
    )
    const rail = renderHook(() => usePelagoRailAttention())

    await waitFor(() => {
      // 1 approval + 1 local access request + 1 active local bot item (paused bot excluded) + 2 local attention cards (remote card excluded) = 5
      expect(inbox.result.current.items).toHaveLength(5)
      expect(rail.result.current.homeNeedsYou).toBe(5)
    })

    // Paused bot RPC was never called and its items never appear in inbox.
    expect(
      mocks.callRuntimeRpc.mock.calls.filter(([, method]) => method === 'bots.items.owner.list')
    ).toHaveLength(1)
    expect(mocks.callRuntimeRpc).toHaveBeenCalledWith(
      { kind: 'local' },
      'bots.items.owner.list',
      { botId: 'bot-local-active', summary: true }
    )

    const agentIds = inbox.result.current.items
      .filter((i) => i.kind === 'agent-session')
      .map((i) => i.card.paneKey)
    expect(agentIds.sort()).toEqual(['legacy-local-attn', 'local-attn'])
    expect(rail.result.current.teamPendingApprovals).toBe(1)
    expect(rail.result.current.workingAgents).toBe(1)

    // Switching active host to remote scopes rail counts strictly to remote host.
    mocks.selectedHostId = REMOTE_HOST_ID
    rail.rerender()
    await waitFor(() => {
      // 2 remote approvals + 3 remote bot needs_you + 1 remote access request + 1 remote attention card = 7
      expect(rail.result.current.homeNeedsYou).toBe(7)
      expect(rail.result.current.teamPendingApprovals).toBe(2)
      expect(rail.result.current.workingAgents).toBe(1)
    })
  })

  it('loads pendingExternalCliAsks in usePelagoRailAttention even in 0-bot Engineering Mode (P1-18, #274 P1-1)', async () => {
    mocks.selectedHostId = LOCAL_EXECUTION_HOST_ID
    mocks.bots = []
    mocks.dashboardCards = []
    mocks.accessRequests = []
    mocks.fetchPelagoOrgState.mockResolvedValueOnce({
      pendingProposals: [],
      pendingExternalCliAsks: [
        { askId: 'cli-zero-1', title: 'Bash', toolName: 'Bash', createdAt: 1, screenAskId: 's' }
      ],
      delegations: []
    })

    const rail = renderHook(() => usePelagoRailAttention())
    await waitFor(() => {
      expect(rail.result.current.homeNeedsYou).toBe(1)
      expect(rail.result.current.teamPendingApprovals).toBe(1)
    })
  })

  it('excludes quiet-folded HEARTBEAT_OK submitted delegations from Briefing nav badge count (#338 P2-1)', async () => {
    mocks.selectedHostId = LOCAL_EXECUTION_HOST_ID
    mocks.bots = []
    mocks.dashboardCards = []
    mocks.accessRequests = []
    mocks.fetchPelagoOrgState.mockResolvedValueOnce({
      pendingProposals: [proposal('p-1')],
      pendingExternalCliAsks: [],
      delegations: [
        { delegationId: 'd-real', status: 'submitted', title: 'Q3 Report', summary: 'Q3 ready' },
        { delegationId: 'd-quiet', status: 'submitted', title: 'Hourly patrol', summary: 'HEARTBEAT_OK' }
      ]
    })

    const rail = renderHook(() => usePelagoRailAttention())
    await waitFor(() => {
      // Only 1 proposal + 1 real delegation = 2 (HEARTBEAT_OK is quiet-folded, NOT counted).
      expect(rail.result.current.homeNeedsYou).toBe(2)
    })
  })

  it('counts a workflow that waits for its owner in both places', async () => {
    mocks.dashboardCards = []
    mocks.accessRequests = []
    mocks.needsOwnerByBotId = new Map()
    mocks.fetchPelagoOrgState.mockResolvedValue({ pendingProposals: [], delegations: [] })
    mocks.callRuntimeRpc.mockImplementation(async (_target: unknown, method: string) =>
      method === 'pelago.pipelines.drafts.list' ? { drafts: [draft()] } : {}
    )
    const inbox = renderHook(() =>
      usePelagoNeedsYouInbox({
        hostId: LOCAL_EXECUTION_HOST_ID,
        target: { kind: 'local' },
        bots: mocks.bots,
        orgState: null
      })
    )
    const rail = renderHook(() => usePelagoRailAttention())
    await waitFor(() => {
      expect(inbox.result.current.items.map((item) => item.kind)).toEqual(['workflow-draft'])
      expect(rail.result.current.homeNeedsYou).toBe(1)
    })
    // One list for both, not one call each.
    expect(
      mocks.callRuntimeRpc.mock.calls.filter(([, method]) => method === 'pelago.pipelines.drafts.list')
    ).toHaveLength(1)
  })
})
