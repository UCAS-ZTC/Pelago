// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import { getDefaultSourceControlAiSettings } from '../../../../../../shared/source-control/ai/settings/source-control-ai-settings'

const mocks = vi.hoisted(() => ({
  launchAgentInNewTabWithOutcome: vi.fn(),
  useAgentMenuObservation: vi.fn(),
  acquireAgentLaunchChoices: vi.fn(),
  ensureDetectedAgentsForWorktree: vi.fn()
}))

vi.mock('@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab', () => ({
  launchAgentInNewTabWithOutcome: (...args: unknown[]) =>
    mocks.launchAgentInNewTabWithOutcome(...args)
}))
vi.mock('@/components/agent/launch-menu/use-new-tab-agent-menu-rows', () => ({
  useAgentMenuObservation: (...args: unknown[]) => mocks.useAgentMenuObservation(...args)
}))
vi.mock('@/lib/agent-session/launch/inventory/host-chat-program-acquisition', () => ({
  AgentLaunchChoiceCancelled: class extends Error {},
  acquireAgentLaunchChoices: (...args: unknown[]) => mocks.acquireAgentLaunchChoices(...args)
}))
vi.mock('@/lib/agent-session/launch/inventory/agent-detection-target-inventory', async (orig) => {
  const actual = await orig<Record<string, unknown>>()
  return {
    ...actual,
    ensureDetectedAgentsForWorktree: (...args: unknown[]) =>
      mocks.ensureDetectedAgentsForWorktree(...args)
  }
})
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    message: vi.fn()
  }
}))

import { useAiCommitPrSettings } from '@/components/feature-wall/commit-pr-settings/useAiCommitPrSettings'
import { buildTextActionPickerCatalogEntries } from '@/components/settings/source-control/text-actions/source-control-text-action-picker-entries'
import { buildTextGenerationDialogEntries } from './text-generation-params'
import { resolveNestedFolderDirectLaunch } from './section-agent-placement'
import {
  getDefaultSourceControlRecoveryLaunchCopy,
  launchSourceControlRecoveryAgentWithDefault
} from './recovery-launch'
import { useSourceControlActionAgentChoice } from './use-source-control-action-agent-choice'

const initialStoreState = useAppStore.getState()

describe('[P1-19a] Commit / PR AI zero-CLI policy & nested folder Pelago Direct recovery', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState(initialStoreState, true)
    useAppStore.setState({
      settings: {
        ...getDefaultSettings('/tmp/pelago'),
        pelagoEnabledExternalAgents: [],
        disabledTuiAgents: [],
        pelagoDefaultModelFabric: { providerId: 'prov-1', modelId: 'gpt-4o' }
      }
    })
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(initialStoreState, true)
  })

  it('seeds pelago-direct (never claude) when toggling AI commit/PR settings in zero-CLI mode and hides disabled CLIs', () => {
    const updateSettings = vi.fn()
    const currentSettings = useAppStore.getState().settings
    useAppStore.setState({
      updateSettings,
      settings: currentSettings
        ? {
            ...currentSettings,
            commitMessageAi: {
              ...currentSettings.commitMessageAi,
              enabled: false,
              agentId: ''
            } as never
          }
        : currentSettings
    })

    const { result } = renderHook(() => useAiCommitPrSettings())

    const entryAgents = result.current.pickerEntries.map((entry) => entry.agent)
    expect(entryAgents).toContain('pelago-direct')
    expect(entryAgents).not.toContain('claude')
    expect(entryAgents).not.toContain('codex')
    expect(result.current.agentSelectValue).toBe('pelago-direct')

    const directEntry = result.current.pickerEntries.find((e) => e.agent === 'pelago-direct')
    expect(directEntry?.rows[0]?.kind).toBe('chat')
    expect(directEntry?.surfaces).toEqual(['chat'])
    expect(directEntry?.defaultSurface).toBe('chat')

    act(() => {
      result.current.toggleAi()
    })

    expect(updateSettings).toHaveBeenCalledTimes(1)
    const patch = updateSettings.mock.calls[0]?.[0] as {
      commitMessageAi?: { enabled?: boolean; agentId?: string }
    }
    expect(patch.commitMessageAi?.enabled).toBe(true)
    expect(patch.commitMessageAi?.agentId).toBe('pelago-direct')
  })

  it('filters disabled external CLIs in SourceControlTextActionAgentPicker and marks pelago-direct as chat', () => {
    const settings = useAppStore.getState().settings
    const entries = buildTextActionPickerCatalogEntries({
      source: settings?.sourceControlAi ?? getDefaultSourceControlAiSettings(),
      operation: 'commitMessage',
      scope: 'global',
      hostKey: 'local',
      defaultAgent: 'claude',
      disabledAgents: [],
      enabledExternalAgents: [],
      pelagoDefaultModelFabric: settings?.pelagoDefaultModelFabric,
      preservedAgent: null,
      legacy: settings?.commitMessageAi
    })

    expect(entries.map((entry) => entry.agent)).toEqual(['pelago-direct'])
    expect(entries[0]?.rows[0]?.kind).toBe('chat')
    expect(entries[0]?.surfaces).toEqual(['chat'])
    expect(entries[0]?.defaultSurface).toBe('chat')
  })

  it('filters disabled external CLIs in Customize Text Generation Dialog and marks pelago-direct as chat', () => {
    const entries = buildTextGenerationDialogEntries({
      actionId: 'commitMessage',
      disabledTuiAgents: [],
      pelagoEnabledExternalAgents: [],
      preservedAgentId: null
    })

    expect(entries.map((entry) => entry.agent)).toEqual(['pelago-direct'])
    expect(entries[0]?.rows[0]?.kind).toBe('chat')
    expect(entries[0]?.surfaces).toEqual(['chat'])
    expect(entries[0]?.defaultSurface).toBe('chat')
  })

  it('allows pelago-direct chat recovery on folder-nested Git repos without forcing terminal surface or custom cwd blocker', async () => {
    const nested = resolveNestedFolderDirectLaunch({
      agent: 'pelago-direct',
      placementWorkspaceId: 'folder:/workspace',
      inPlace: 'folder:/workspace',
      initialCwd: '/workspace/subrepo',
      prompt: 'Fix pre-commit failure'
    })
    expect(nested.isNestedFolderDirect).toBe(true)
    expect(nested.initialCwd).toBeUndefined()
    expect(nested.prompt).toContain('Repository directory: /workspace/subrepo')
    expect(nested.prompt).toContain('Fix pre-commit failure')

    const nestedWtId = 'repo-nested::/workspace/subrepo'
    useAppStore.setState({
      repos: [
        {
          id: 'repo-nested',
          path: '/workspace/subrepo',
          displayName: 'subrepo',
          badgeColor: '#000',
          addedAt: 0,
          executionHostId: LOCAL_EXECUTION_HOST_ID
        }
      ],
      worktreesByRepo: {
        'repo-nested': [
          {
            id: nestedWtId,
            repoId: 'repo-nested',
            path: '/workspace/subrepo',
            head: 'abc',
            branch: 'refs/heads/main',
            isBare: false,
            isMainWorktree: true,
            displayName: 'main',
            comment: '',
            linkedIssue: null,
            linkedPR: null,
            linkedLinearIssue: null,
            isArchived: false,
            isUnread: false,
            isPinned: false,
            sortOrder: 0,
            lastActivityAt: 0,
            hostId: LOCAL_EXECUTION_HOST_ID
          }
        ]
      },
      folderWorkspaces: [
        {
          id: '/workspace',
          path: '/workspace',
          name: 'workspace',
          executionHostId: LOCAL_EXECUTION_HOST_ID,
          addedAt: 0
        } as never
      ]
    })

    mocks.ensureDetectedAgentsForWorktree.mockResolvedValue(['claude'])
    mocks.acquireAgentLaunchChoices.mockResolvedValue({ kind: 'ready' })
    mocks.launchAgentInNewTabWithOutcome.mockReturnValue({
      surface: { kind: 'local-chat', tabId: 'chat-1' },
      pasteDraftAfterLaunch: false
    })

    await launchSourceControlRecoveryAgentWithDefault({
      activeWorktreeId: nestedWtId,
      placementWorkspaceId: 'folder:/workspace',
      initialCwd: '/workspace/subrepo',
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      activeGroupId: 'grp-1',
      activeSourceControlLaunchPlatform: 'win32',
      sourceRepoConnectionId: null,
      actionId: 'fixCommitFailure',
      basePrompt: 'Recover commit error',
      getLaunchActionRecipe: () =>
        ({
          agentId: undefined,
          surface: undefined,
          agentArgs: '',
          commandInputTemplate: '{{prompt}}',
          resolvedChoiceSources: { canonicalAgentId: undefined }
        }) as never,
      getStoreState: () => useAppStore.getState(),
      copy: getDefaultSourceControlRecoveryLaunchCopy('commit')
    })

    expect(mocks.launchAgentInNewTabWithOutcome).toHaveBeenCalledTimes(1)
    const launchArgs = mocks.launchAgentInNewTabWithOutcome.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >
    expect(launchArgs.agent).toBe('pelago-direct')
    expect(launchArgs.worktreeId).toBe('folder:/workspace')
    expect(launchArgs.requestedSurface).toBeUndefined()
    expect(launchArgs.initialCwd).toBeUndefined()
    expect(String(launchArgs.prompt)).toContain('Repository directory: /workspace/subrepo')
  })

  it('filters detectedIds by pelagoEnabledExternalAgents in terminalOnly mode and permits pelago-direct chat', () => {
    const detection = {
      detectedIds: ['claude', 'codex'],
      detectionFailed: false,
      needsServerUpdate: false
    }
    mocks.useAgentMenuObservation.mockReturnValue({
      detection,
      preferences: {
        defaultTuiAgent: 'claude',
        disabledTuiAgents: []
      },
      model: {
        state: 'settled',
        detection,
        rows: [
          { kind: 'chat', agent: 'pelago-direct', executionHostId: 'local' },
          { kind: 'cli', agent: 'claude', executionHostId: 'local' }
        ]
      },
      selectionFor: (agent: string | null, cliSurface?: string) => ({
        agent,
        surface: cliSurface === 'terminal' ? 'terminal' : 'chat',
        cli: cliSurface === 'terminal'
      })
    })

    const { result } = renderHook(() =>
      useSourceControlActionAgentChoice({
        open: true,
        worktreeId: 'folder:/workspace',
        repo: null,
        recipe: { agentId: null, surface: undefined, model: null, thinking: null } as never,
        livePick: undefined,
        terminalOnly: true
      })
    )

    expect(result.current.selectedAgent).toBe('pelago-direct')
    expect(result.current.detectedAgents).toEqual(['pelago-direct'])
    expect(result.current.agentOptions.map((o) => o.id)).toEqual(['pelago-direct'])
    expect(result.current.liveSurface).toBeUndefined()
  })
})
