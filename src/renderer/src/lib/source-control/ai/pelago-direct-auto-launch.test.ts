// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { pickTuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent-selection'
import { pickSourceControlLaunchAgent } from '../../../../../shared/source-control/ai/source-control-launch-agent-selection'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'

const chatMocks = vi.hoisted(() => ({
  readAgentLaunchChoice: vi.fn(),
  agentChoiceMayOpenAsChat: vi.fn(),
  buildAgentLaunchRouteInput: vi.fn()
}))

vi.mock('@/lib/agent-session/launch/inventory/host-chat-program', () => ({
  readAgentLaunchChoice: (...args: unknown[]) => chatMocks.readAgentLaunchChoice(...args),
  agentChoiceMayOpenAsChat: (...args: unknown[]) => chatMocks.agentChoiceMayOpenAsChat(...args)
}))
vi.mock('@/lib/agent-session/launch/routing/agent-launch-route-input', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  buildAgentLaunchRouteInput: (...args: unknown[]) => chatMocks.buildAgentLaunchRouteInput(...args)
}))

import { resolveChecksActionAgent } from './source-control-agent-picker'
import { resolveDefaultAgentForWorkspace } from '@/lib/agent-session/launch/shortcuts/agent-tab-shortcuts'

describe('Pelago Direct auto-launch selection & external CLI opt-in policy (Item 2)', () => {
  it('selects pelago-direct when no external CLI is enabled and refuses to hijack unenabled CLIs', () => {
    // External CLIs are detected on PATH, but pelagoEnabledExternalAgents is [].
    expect(
      pickTuiAgent(null, ['claude', 'codex'], [], (agent) => agent === 'pelago-direct', [])
    ).toBe('pelago-direct')

    expect(
      pickSourceControlLaunchAgent({
        defaultAgent: null,
        detectedAgents: ['claude', 'codex'],
        disabledAgents: [],
        enabledExternalAgents: [],
        chosenOpensAsChat: (agent) => agent === 'pelago-direct'
      })
    ).toBe('pelago-direct')

    // Zero CLIs detected on PATH still falls back to pelago-direct when chat is usable.
    expect(pickTuiAgent(null, [], [], (agent) => agent === 'pelago-direct', [])).toBe(
      'pelago-direct'
    )

    // Explicit opt-in external CLI is honored normally.
    expect(
      pickTuiAgent(null, ['claude', 'codex'], [], (agent) => agent === 'pelago-direct', ['codex'])
    ).toBe('codex')

    // Blank preference is still respected.
    expect(pickTuiAgent('blank', ['claude'], [], () => true, ['claude'])).toBeNull()
  })

  it('unblocks Checks Fix with AI across local, SSH, and WSL workspaces via pelago-direct (R1-27)', () => {
    chatMocks.readAgentLaunchChoice.mockReturnValue({
      program: 'available',
      chatEligibility: 'opens',
      catalogReady: true
    })

    const baseState = {
      repos: [{ id: 'repo-1', path: '/repo' }],
      worktreesByRepo: { 'repo-1': [{ id: 'wt-1', path: '/repo' }] },
      settings: {
        defaultTuiAgent: null,
        disabledTuiAgents: [],
        pelagoEnabledExternalAgents: []
      }
    } as never

    // Local native workspace picks pelago-direct and does not hijack unenabled claude.
    chatMocks.buildAgentLaunchRouteInput.mockReturnValue({
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      projectExecutionKind: 'host',
      projectRuntime: null
    })
    expect(
      resolveChecksActionAgent(
        baseState,
        'fixChecks',
        'repo-1',
        { kind: 'git-worktree', worktreeId: 'wt-1' },
        ['claude']
      )
    ).toBe('pelago-direct')

    // SSH workspace unblocks pelago-direct (R1-27).
    chatMocks.buildAgentLaunchRouteInput.mockReturnValue({
      executionHostId: 'ssh:remote-box',
      projectExecutionKind: 'ssh',
      projectRuntime: null
    })
    expect(
      resolveChecksActionAgent(
        baseState,
        'fixChecks',
        'repo-1',
        { kind: 'git-worktree', worktreeId: 'wt-1' },
        []
      )
    ).toBe('pelago-direct')

    // WSL workspace unblocks pelago-direct (R1-27).
    chatMocks.buildAgentLaunchRouteInput.mockReturnValue({
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      projectExecutionKind: 'host',
      projectRuntime: { status: 'resolved', runtime: { kind: 'wsl', distro: 'Ubuntu' } }
    })
    expect(
      resolveChecksActionAgent(
        baseState,
        'fixChecks',
        'repo-1',
        { kind: 'git-worktree', worktreeId: 'wt-1' },
        []
      )
    ).toBe('pelago-direct')
  })

  it('routes resolveDefaultAgentForWorkspace to pelago-direct locally and on WSL (R1-27)', () => {
    chatMocks.agentChoiceMayOpenAsChat.mockReturnValue(true)

    const localStore = {
      repos: [{ id: 'repo-1', path: '/repo' }],
      worktreesByRepo: { 'repo-1': [{ id: 'wt-1', path: '/repo' }] },
      settings: { pelagoEnabledExternalAgents: [] }
    } as never

    chatMocks.buildAgentLaunchRouteInput.mockReturnValue({
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      projectExecutionKind: 'host',
      projectRuntime: null
    })
    expect(
      resolveDefaultAgentForWorkspace({
        defaultTuiAgent: null,
        detectedAgentIds: ['claude'],
        disabledTuiAgents: [],
        pelagoEnabledExternalAgents: [],
        chatIn: { store: localStore, workspace: { kind: 'git-worktree', worktreeId: 'wt-1' } }
      })
    ).toBe('pelago-direct')

    // WSL UNC path supports pelago-direct via DirectWorkspaceBridge (R1-27).
    const wslUncStore = {
      repos: [{ id: 'repo-1', path: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo' }],
      worktreesByRepo: {
        'repo-1': [{ id: 'wt-wsl', path: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo' }]
      },
      settings: { pelagoEnabledExternalAgents: [] }
    } as never
    expect(
      resolveDefaultAgentForWorkspace({
        defaultTuiAgent: null,
        detectedAgentIds: [],
        disabledTuiAgents: [],
        pelagoEnabledExternalAgents: [],
        chatIn: { store: wslUncStore, workspace: { kind: 'git-worktree', worktreeId: 'wt-wsl' } }
      })
    ).toBe('pelago-direct')
  })
})
