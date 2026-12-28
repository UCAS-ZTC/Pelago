// @vitest-environment happy-dom
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DashboardCard } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import type { Bot } from '../../../../shared/bot-types'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'

const REMOTE_HOST_ID: ExecutionHostId = 'runtime:paired-1'

const mocks = vi.hoisted(() => ({
  warning: vi.fn(),
  dismiss: vi.fn(),
  selectedHostId: 'runtime:paired-1' as ExecutionHostId,
  liveHosts: [] as { hostId: ExecutionHostId; target: { kind: 'local' } | { kind: 'environment'; environmentId: string } }[],
  dashboardCards: [] as DashboardCard[],
  bots: [] as Bot[],
  fetchPelagoOrgState: vi.fn()
}))

vi.mock('sonner', () => ({ toast: { warning: mocks.warning, dismiss: mocks.dismiss } }))
vi.mock('@/store', () => ({ useAppStore: { getState: () => ({ openZtcDashboardPage: vi.fn() }) } }))
vi.mock('@/components/dashboard/navigation/reveal-dashboard-agent', () => ({
  revealDashboardAgent: vi.fn()
}))
vi.mock('@/components/dashboard/snapshot/useLiveDashboardSnapshot', () => ({
  useLiveDashboardSnapshot: () => ({ cards: mocks.dashboardCards })
}))
vi.mock('@/components/activity/inbox/use-live-access-requests', () => ({
  useLiveAccessRequests: () => []
}))
vi.mock('@/lib/bot-catalog-snapshot', () => ({
  readBotHostState: () => 'live',
  readBotItemsNeedingOwner: () => 0,
  readBots: () => mocks.bots,
  subscribeToBotChanges: () => () => {}
}))
vi.mock('@/lib/bot-hosts', () => ({
  ownBotHost: () => ({ hostId: LOCAL_EXECUTION_HOST_ID, target: { kind: 'local' as const } }),
  useLiveBotHosts: () => mocks.liveHosts
}))
vi.mock('@/lib/bots-changed-window-event', () => ({
  onBotsChanged: () => () => {}
}))
vi.mock('@/components/pelago-org/pelago-org-client', () => ({
  fetchPelagoOrgState: (...args: unknown[]) => mocks.fetchPelagoOrgState(...args)
}))
vi.mock('@/components/ztc-dashboard/use-pelago-host-selection', () => ({
  useSelectedPelagoHostId: () => mocks.selectedHostId
}))

import {
  clearPelagoApprovalAlert,
  clearPelagoChatWaitAlert
} from '../pelago-org/pelago-approval-alert'
import { usePelagoRailAttention } from './use-pelago-rail-attention'

type ToastOptions = {
  id: string
  onDismiss: () => void
}

const LOCAL_HOST_ENTRY: { hostId: ExecutionHostId; target: { kind: 'local' } } = {
  hostId: LOCAL_EXECUTION_HOST_ID,
  target: { kind: 'local' }
}
const REMOTE_HOST_ENTRY: {
  hostId: ExecutionHostId
  target: { kind: 'environment'; environmentId: string }
} = {
  hostId: REMOTE_HOST_ID,
  target: { kind: 'environment', environmentId: 'paired-1' }
}

function makeBot(id: string, hostId: ExecutionHostId): Bot {
  return {
    id,
    name: 'Remote Writer',
    hostId: hostId as Bot['hostId'],
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'pelago-direct',
    avatar: null,
    paused: false,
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

function makeWaitingCard(hostId: ExecutionHostId): DashboardCard {
  return {
    paneKey: `pane-${hostId}`,
    ptyId: null,
    agentType: 'pelago-direct',
    bucket: 'attention',
    dotState: 'waiting',
    task: 'Need owner confirmation',
    repoId: 'r1',
    worktreeId: 'folder:fw-bot-remote',
    tabId: 't1',
    leafId: null,
    repoName: 'repo',
    worktreeName: 'main',
    executionHostId: hostId,
    startedAt: 100,
    finishedAt: null,
    stateChangedAt: 200,
    unseen: true,
    askSummary: 'Please confirm deploy'
  }
}

beforeEach(() => {
  clearPelagoApprovalAlert(LOCAL_EXECUTION_HOST_ID)
  clearPelagoApprovalAlert(REMOTE_HOST_ID)
  clearPelagoChatWaitAlert(LOCAL_EXECUTION_HOST_ID)
  clearPelagoChatWaitAlert(REMOTE_HOST_ID)
  vi.clearAllMocks()
  mocks.selectedHostId = REMOTE_HOST_ID
  mocks.liveHosts = [LOCAL_HOST_ENTRY, REMOTE_HOST_ENTRY]
  mocks.bots = [makeBot('bot-remote', REMOTE_HOST_ID)]
  mocks.dashboardCards = [makeWaitingCard(REMOTE_HOST_ID)]
  mocks.fetchPelagoOrgState.mockResolvedValue({
    pendingProposals: [],
    pendingExternalCliAsks: [],
    delegations: []
  })
})

describe('usePelagoRailAttention chat alert persistence across paired-host reconnects', () => {
  it('does not re-show a dismissed chat alert after a paired host disconnects and reconnects', async () => {
    const { rerender, unmount } = renderHook(() => usePelagoRailAttention())
    try {
      await waitFor(() => {
        expect(mocks.warning).toHaveBeenCalledTimes(1)
      })
      const [, options] = mocks.warning.mock.lastCall as [string, ToastOptions]
      options.onDismiss()

      // Paired host disconnects (activeHostId falls back to local while selectedHostId stays remote).
      mocks.liveHosts = [LOCAL_HOST_ENTRY]
      rerender()

      // Paired host reconnects.
      mocks.liveHosts = [LOCAL_HOST_ENTRY, REMOTE_HOST_ENTRY]
      rerender()

      await waitFor(() => {
        expect(mocks.fetchPelagoOrgState).toHaveBeenCalledTimes(3)
      })
      expect(mocks.warning).toHaveBeenCalledTimes(1)

      // Temporary drop of all live hosts (activeHostIsLive flips false -> true) also keeps it dismissed.
      mocks.liveHosts = []
      rerender()
      mocks.liveHosts = [LOCAL_HOST_ENTRY, REMOTE_HOST_ENTRY]
      rerender()

      await waitFor(() => {
        expect(mocks.fetchPelagoOrgState).toHaveBeenCalledTimes(4)
      })
      expect(mocks.warning).toHaveBeenCalledTimes(1)
    } finally {
      unmount()
    }
  })

  it('clears the chat alert record when the selected host changes so returning alerts again', async () => {
    const { rerender, unmount } = renderHook(() => usePelagoRailAttention())
    try {
      await waitFor(() => {
        expect(mocks.warning).toHaveBeenCalledTimes(1)
      })
      const [, options] = mocks.warning.mock.lastCall as [string, ToastOptions]
      options.onDismiss()

      // Owner switches selected host away from the paired host, then switches back.
      mocks.selectedHostId = LOCAL_EXECUTION_HOST_ID
      rerender()
      mocks.selectedHostId = REMOTE_HOST_ID
      rerender()

      await waitFor(() => {
        expect(mocks.warning).toHaveBeenCalledTimes(2)
      })
    } finally {
      unmount()
    }
  })
})
