// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'

const mocks = vi.hoisted(() => ({
  ensureDetectedAgentsForNewWorktree: vi.fn(),
  acquireAgentLaunchChoices: vi.fn(),
  agentChoiceMayOpenAsChat: vi.fn(),
  agentChoiceOpensAsChat: vi.fn(),
  planAgentSessionLaunch: vi.fn(),
  launchAgentInNewTabWithOutcome: vi.fn(),
  readAgentLaunchPreferencesForWorktree: vi.fn(),
  readDetectedAgentsForTarget: vi.fn(),
  getAgentDetectionTargetKeyForWorktree: vi.fn(),
  parseAgentDetectionTargetKey: vi.fn(),
  newAgentLaunchesMayOpenChats: vi.fn()
}))

vi.mock('@/lib/agent-session/launch/inventory/agent-detection-target-inventory', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  ensureDetectedAgentsForNewWorktree: (...args: unknown[]) =>
    mocks.ensureDetectedAgentsForNewWorktree(...args),
  readDetectedAgentsForTarget: (...args: unknown[]) => mocks.readDetectedAgentsForTarget(...args)
}))
vi.mock('@/lib/agent-session/launch/inventory/host-chat-program-acquisition', () => ({
  acquireAgentLaunchChoices: (...args: unknown[]) => mocks.acquireAgentLaunchChoices(...args)
}))
vi.mock('@/lib/agent-session/launch/inventory/host-chat-program', () => ({
  agentChoiceMayOpenAsChat: (...args: unknown[]) => mocks.agentChoiceMayOpenAsChat(...args),
  agentChoiceOpensAsChat: (...args: unknown[]) => mocks.agentChoiceOpensAsChat(...args),
  chosenAgentChatUnlearned: () => false
}))
vi.mock('@/lib/agent-session/launch/routing/agent-session-launch-plan', () => ({
  planAgentSessionLaunch: (...args: unknown[]) => mocks.planAgentSessionLaunch(...args)
}))
vi.mock('@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab', () => ({
  launchAgentInNewTabWithOutcome: (...args: unknown[]) =>
    mocks.launchAgentInNewTabWithOutcome(...args)
}))
vi.mock('@/runtime/agent-launch-settings/use-host-agent-launch-preferences', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  readAgentLaunchPreferencesForWorktree: (...args: unknown[]) =>
    mocks.readAgentLaunchPreferencesForWorktree(...args)
}))
vi.mock('@/lib/agent-session/launch/inventory/useAgentDetectionTarget', () => ({
  getAgentDetectionTargetKeyForWorktree: (...args: unknown[]) =>
    mocks.getAgentDetectionTargetKeyForWorktree(...args),
  parseAgentDetectionTargetKey: (...args: unknown[]) => mocks.parseAgentDetectionTargetKey(...args)
}))
vi.mock('@/runtime/native-chat/local-sessions/local-structured-chats', () => ({
  newAgentLaunchesMayOpenChats: (...args: unknown[]) => mocks.newAgentLaunchesMayOpenChats(...args)
}))

import { resolveDirectWorkItemAgent } from './launch-work-item-direct-agent-routing'
import { openDefaultAgentChatInEmptyWorkspace } from '../../activation/initial-surface/empty-workspace-default-agent-chat'

const initialStoreState = useAppStore.getState()

describe('work-item direct routing & empty-workspace default chat external-agent policy', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState(initialStoreState, true)
  })

  afterEach(() => {
    useAppStore.setState(initialStoreState, true)
  })

  it('acquires chat choices in resolveDirectWorkItemAgent when wanted CLI is detected but filtered out by pelagoEnabledExternalAgents', async () => {
    mocks.ensureDetectedAgentsForNewWorktree.mockResolvedValue(['claude'])
    mocks.acquireAgentLaunchChoices.mockResolvedValue({ detected: ['claude'] })
    mocks.agentChoiceMayOpenAsChat.mockReturnValue(false)

    useAppStore.setState({
      repos: [
        {
          id: 'repo-1',
          path: '/repo',
          displayName: 'repo',
          badgeColor: '#000',
          addedAt: 0,
          executionHostId: LOCAL_EXECUTION_HOST_ID
        }
      ],
      worktreesByRepo: {
        'repo-1': [{ id: 'wt-1', repoId: 'repo-1', path: '/repo' } as never]
      }
    })

    const res = await resolveDirectWorkItemAgent({
      agentLaunchPreferences: {
        defaultTuiAgent: 'claude',
        disabledTuiAgents: [],
        pelagoEnabledExternalAgents: []
      },
      worktreeId: 'wt-1',
      repoHost: {},
      latestStore: useAppStore.getState()
    })

    expect(mocks.acquireAgentLaunchChoices).toHaveBeenCalledTimes(1)
    expect(res.agent).toBeNull()
  })

  it('passes pelagoEnabledExternalAgents and never substitutes pelago-direct in openDefaultAgentChatInEmptyWorkspace when explicit claude is unavailable', () => {
    mocks.newAgentLaunchesMayOpenChats.mockReturnValue(true)
    mocks.getAgentDetectionTargetKeyForWorktree.mockReturnValue('local')
    mocks.parseAgentDetectionTargetKey.mockReturnValue({ kind: 'local' })
    mocks.readDetectedAgentsForTarget.mockReturnValue(['claude'])
    mocks.agentChoiceOpensAsChat.mockImplementation((_state: unknown, chosen: string) =>
      chosen === 'pelago-direct'
    )
    mocks.readAgentLaunchPreferencesForWorktree.mockReturnValue({
      defaultTuiAgent: 'claude',
      disabledTuiAgents: [],
      pelagoEnabledExternalAgents: []
    })

    const out = openDefaultAgentChatInEmptyWorkspace('wt-1', () => true)
    expect(out).toBeNull()
    expect(mocks.launchAgentInNewTabWithOutcome).not.toHaveBeenCalled()
  })
})
