import { describe, expect, it } from 'vitest'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import {
  pickQuickWorkspaceAgent,
  resolveQuickWorkspaceAgentSelection
} from '../../../../../shared/agent-launch/catalog/quick-workspace-agent-selection'
import {
  filterWorkspaceQuickAgentsForTarget,
  isPelagoDirectSupportedForWorkspaceTarget,
  resolveComposerModalQuickAgent
} from './new-workspace-pelago-direct-eligibility'

describe('new-workspace-pelago-direct-eligibility', () => {
  it('allows pelago-direct only on native local non-WSL targets', () => {
    expect(
      isPelagoDirectSupportedForWorkspaceTarget({
        selectedRepoExecutionHostId: LOCAL_EXECUTION_HOST_ID,
        selectedRepoPath: 'C:\\Users\\dev\\repo',
        platform: 'win32'
      })
    ).toBe(true)

    // Remote SSH connection
    expect(
      isPelagoDirectSupportedForWorkspaceTarget({
        selectedRepoExecutionHostId: 'ssh:prod-box',
        selectedRepoConnectionId: 'prod-box',
        platform: 'win32'
      })
    ).toBe(false)

    // Runtime host / VM
    expect(
      isPelagoDirectSupportedForWorkspaceTarget({
        selectedRepoExecutionHostId: 'runtime:vm-1',
        platform: 'darwin'
      })
    ).toBe(false)

    // Ephemeral VM recipe
    expect(
      isPelagoDirectSupportedForWorkspaceTarget({
        selectedRepoExecutionHostId: LOCAL_EXECUTION_HOST_ID,
        selectedEphemeralVmRecipeId: 'recipe-ubuntu',
        platform: 'darwin'
      })
    ).toBe(false)

    // WSL UNC path
    expect(
      isPelagoDirectSupportedForWorkspaceTarget({
        selectedRepoExecutionHostId: LOCAL_EXECUTION_HOST_ID,
        selectedRepoPath: '\\\\wsl.localhost\\Ubuntu\\home\\alice\\repo',
        platform: 'win32'
      })
    ).toBe(false)

    // Explicit WSL project runtime preference on Windows
    expect(
      isPelagoDirectSupportedForWorkspaceTarget({
        selectedRepoExecutionHostId: LOCAL_EXECUTION_HOST_ID,
        selectedRepoPath: 'C:\\Users\\dev\\repo',
        selectedProject: { localWindowsRuntimePreference: { kind: 'wsl', distro: 'Ubuntu' } },
        platform: 'win32'
      })
    ).toBe(false)

    // Global Windows WSL default when project has no override
    expect(
      isPelagoDirectSupportedForWorkspaceTarget({
        selectedRepoExecutionHostId: LOCAL_EXECUTION_HOST_ID,
        selectedRepoPath: 'C:\\Users\\dev\\repo',
        localWindowsRuntimeDefault: { kind: 'wsl', distro: 'Ubuntu' },
        platform: 'win32'
      })
    ).toBe(false)
  })

  it('removes pelago-direct from visible quick agents when allowPelagoDirect is false', () => {
    const catalog = [
      { id: 'pelago-direct', label: 'Pelago Direct' },
      { id: 'claude', label: 'Claude' },
      { id: 'codex', label: 'Codex' }
    ] as never[]

    const remoteFiltered = filterWorkspaceQuickAgentsForTarget({
      agentCatalog: catalog,
      disabledTuiAgents: [],
      pelagoEnabledExternalAgents: ['claude', 'codex'],
      detectedAgentIds: new Set(['claude']),
      allowPelagoDirect: false
    })
    expect(remoteFiltered.map((a) => a.id)).toEqual(['claude'])

    const localFiltered = filterWorkspaceQuickAgentsForTarget({
      agentCatalog: catalog,
      disabledTuiAgents: [],
      pelagoEnabledExternalAgents: ['claude'],
      detectedAgentIds: new Set(['claude']),
      allowPelagoDirect: true
    })
    expect(localFiltered.map((a) => a.id)).toEqual(['pelago-direct', 'claude'])
  })

  it('clears pelago-direct override/default in modal agent selection when switching to WSL/remote/VM target', () => {
    const withAlternative = resolveComposerModalQuickAgent({
      allowPelagoDirect: false,
      defaultTuiAgent: 'pelago-direct',
      detectedAgentIds: new Set(['pelago-direct', 'claude']),
      offeredAgentIds: new Set(['pelago-direct', 'claude']),
      disabledTuiAgents: [],
      pelagoEnabledExternalAgents: ['claude'],
      quickAgentOverride: 'pelago-direct',
      choicePending: () => false
    })
    expect([...(withAlternative.offeredAgentIds ?? [])]).toEqual(['claude'])
    expect(withAlternative.quickAgent).toBe('claude')
    expect(withAlternative.quickAgentOverride).toBeUndefined()

    const noOtherAgents = resolveComposerModalQuickAgent({
      allowPelagoDirect: false,
      defaultTuiAgent: 'pelago-direct',
      detectedAgentIds: new Set(['pelago-direct']),
      offeredAgentIds: new Set(['pelago-direct']),
      disabledTuiAgents: [],
      pelagoEnabledExternalAgents: [],
      quickAgentOverride: 'pelago-direct',
      choicePending: () => false
    })
    expect([...(noOtherAgents.offeredAgentIds ?? [])]).toEqual([])
    expect(noOtherAgents.quickAgent).toBeNull()
  })

  it('[P1-20] enforces pelagoEnabledExternalAgents across pickQuickWorkspaceAgent, resolveQuickWorkspaceAgentSelection, and resolveComposerModalQuickAgent', () => {
    // pickQuickWorkspaceAgent forwards enabledExternalAgents to pickTuiAgent so disabled CLIs are never chosen.
    expect(
      pickQuickWorkspaceAgent(
        'claude',
        new Set(['claude', 'codex']),
        [],
        new Set(['claude', 'codex']),
        undefined,
        []
      )
    ).toBeNull()
    expect(
      pickQuickWorkspaceAgent(
        'claude',
        new Set(['pelago-direct', 'claude']),
        [],
        new Set(['pelago-direct', 'claude']),
        undefined,
        []
      )
    ).toBe('pelago-direct')

    // resolveQuickWorkspaceAgentSelection rejects stale disabled external override and selects pelago-direct.
    const resolvedZeroCli = resolveQuickWorkspaceAgentSelection({
      preferredQuickAgent: 'pelago-direct',
      detectedAgentIds: new Set(['pelago-direct', 'claude']),
      offeredAgentIds: new Set(['pelago-direct', 'claude']),
      disabledTuiAgents: [],
      enabledExternalAgents: [],
      quickAgentOverride: 'claude'
    })
    expect(resolvedZeroCli.quickAgent).toBe('pelago-direct')
    expect(resolvedZeroCli.quickAgentOverride).toBe('pelago-direct')

    // resolveComposerModalQuickAgent on native local zero-CLI target prioritizes pelago-direct and strips claude/codex.
    const localZeroCli = resolveComposerModalQuickAgent({
      allowPelagoDirect: true,
      defaultTuiAgent: 'claude',
      detectedAgentIds: new Set(['claude', 'codex']),
      offeredAgentIds: new Set(['claude', 'codex']),
      disabledTuiAgents: [],
      pelagoEnabledExternalAgents: [],
      quickAgentOverride: 'codex',
      choicePending: () => false
    })
    expect([...(localZeroCli.offeredAgentIds ?? [])]).toEqual(['pelago-direct'])
    expect(localZeroCli.quickAgent).toBe('pelago-direct')
    expect(localZeroCli.quickAgentOverride).toBeUndefined()

    // On remote/WSL zero-CLI target where external CLIs are not opted in, returns null rather than disabled claude.
    const remoteZeroCli = resolveComposerModalQuickAgent({
      allowPelagoDirect: false,
      defaultTuiAgent: 'claude',
      detectedAgentIds: new Set(['claude']),
      offeredAgentIds: new Set(['claude']),
      disabledTuiAgents: [],
      pelagoEnabledExternalAgents: [],
      quickAgentOverride: 'claude',
      choicePending: () => false
    })
    expect([...(remoteZeroCli.offeredAgentIds ?? [])]).toEqual([])
    expect(remoteZeroCli.quickAgent).toBeNull()
    expect(remoteZeroCli.quickAgentOverride).toBeUndefined()
  })
})
