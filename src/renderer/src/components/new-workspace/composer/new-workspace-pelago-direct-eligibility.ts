// Pure eligibility guard keeping `pelago-direct` out of remote SSH, Runtime VM, and WSL workspace creation targets.
import type { AgentComboboxSurfaceRows } from '@/components/agent/agent-combobox-surface-items'
import type { AgentCatalogEntry } from '@/lib/agent-catalog/agent-catalog'
import type { ProjectHostSetupOption } from '@/lib/workspace/creation/project-host-setup-options'
import { filterVisiblePelagoAgents } from '../../../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import {
  pickQuickWorkspaceAgent,
  resolveQuickWorkspaceAgentSelection
} from '../../../../../shared/agent-launch/catalog/quick-workspace-agent-selection'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import {
  getCurrentLocalPlatform,
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import {
  getWorkspaceRuntimePreference,
  normalizeGlobalWindowsRuntimeDefault
} from '../../../../../shared/execution-host/project-runtime-preference'
import { parseWslUncPath } from '../../../../../shared/file-access/wsl-paths'
import type { Project } from '../../../../../shared/project/project-types'

export function isPelagoDirectSupportedForWorkspaceTarget(input: {
  selectedHostSetup?: ProjectHostSetupOption | null
  selectedRepoExecutionHostId?: ExecutionHostId | null
  selectedRepo?: {
    path?: string | null
    connectionId?: string | null
    executionHostId?: ExecutionHostId | null
  } | null
  selectedRepoPath?: string | null
  selectedRepoConnectionId?: string | null
  selectedEphemeralVmRecipeId?: string | null
  selectedProject?: Pick<Project, 'localWindowsRuntimePreference'> | null
  localWindowsRuntimeDefault?: unknown
  platform?: NodeJS.Platform | null
}): boolean {
  if (input.selectedRepoConnectionId || input.selectedEphemeralVmRecipeId) {
    return false
  }
  const targetHostId =
    input.selectedHostSetup?.hostId ??
    input.selectedRepoExecutionHostId ??
    (input.selectedRepo ? getRepoExecutionHostId(input.selectedRepo) : LOCAL_EXECUTION_HOST_ID)
  if (targetHostId !== LOCAL_EXECUTION_HOST_ID) {
    return false
  }
  const targetPath =
    (input.selectedHostSetup?.kind === 'ready' ? input.selectedHostSetup.path : null) ??
    input.selectedRepoPath ??
    input.selectedRepo?.path ??
    null
  if (targetPath && parseWslUncPath(targetPath)) {
    return false
  }
  const platform = input.platform === undefined ? getCurrentLocalPlatform() : input.platform
  if (platform === 'win32') {
    const pref = getWorkspaceRuntimePreference(
      input.selectedProject?.localWindowsRuntimePreference,
      targetPath
    )
    if (pref.kind === 'wsl') {
      return false
    }
    if (
      pref.kind !== 'windows-host' &&
      normalizeGlobalWindowsRuntimeDefault(input.localWindowsRuntimeDefault).kind === 'wsl'
    ) {
      return false
    }
  }
  return true
}

export function isPelagoDirectSupportedForComposerCard(
  cardProps: {
    projectHostSetupOptions: readonly ProjectHostSetupOption[]
    selectedProjectHostSetupId?: string | null
    selectedRepoExecutionHostId?: ExecutionHostId | null
    selectedRepo?: {
      path?: string | null
      connectionId?: string | null
      executionHostId?: ExecutionHostId | null
    } | null
    selectedRepoPath?: string | null
    selectedRepoConnectionId?: string | null
    selectedEphemeralVmRecipeId?: string | null
    selectedProjectId?: string | null
    selectedRepoProjectId?: string | null
  },
  projects: readonly Pick<Project, 'id' | 'localWindowsRuntimePreference'>[],
  localWindowsRuntimeDefault?: unknown
): boolean {
  return isPelagoDirectSupportedForWorkspaceTarget({
    selectedHostSetup: cardProps.projectHostSetupOptions.find(
      (o) => o.id === cardProps.selectedProjectHostSetupId
    ),
    selectedRepoExecutionHostId: cardProps.selectedRepoExecutionHostId,
    selectedRepo: cardProps.selectedRepo,
    selectedRepoPath: cardProps.selectedRepoPath,
    selectedRepoConnectionId: cardProps.selectedRepoConnectionId,
    selectedEphemeralVmRecipeId: cardProps.selectedEphemeralVmRecipeId,
    selectedProject: projects.find(
      (p) => p.id === (cardProps.selectedProjectId ?? cardProps.selectedRepoProjectId)
    ),
    localWindowsRuntimeDefault
  })
}

export function filterWorkspaceQuickAgentsForTarget(input: {
  agentCatalog: readonly AgentCatalogEntry[]
  disabledTuiAgents: readonly TuiAgent[]
  pelagoEnabledExternalAgents: readonly TuiAgent[]
  detectedAgentIds: ReadonlySet<TuiAgent> | null
  allowPelagoDirect: boolean
}): AgentCatalogEntry[] {
  const enabledIds = new Set(
    filterVisiblePelagoAgents(
      input.agentCatalog.map((candidate) => candidate.id),
      {
        disabledTuiAgents: input.disabledTuiAgents,
        pelagoEnabledExternalAgents: input.pelagoEnabledExternalAgents
      }
    )
  )
  return input.agentCatalog.filter(
    (agent) =>
      !(agent.id === 'pelago-direct' && !input.allowPelagoDirect) &&
      enabledIds.has(agent.id) &&
      (agent.id === 'pelago-direct' ||
        input.detectedAgentIds === null ||
        input.detectedAgentIds.has(agent.id))
  )
}

export function filterWorkspaceAgentSurfaceRowsForPelagoDirect(
  rows: AgentComboboxSurfaceRows | undefined,
  allowPelagoDirect: boolean
): AgentComboboxSurfaceRows | undefined {
  if (allowPelagoDirect || !rows || rows.model.state !== 'settled') {
    return rows
  }
  return {
    ...rows,
    model: {
      ...rows.model,
      rows: rows.model.rows.filter((row) => row.agent !== 'pelago-direct')
    }
  }
}

/** Filters modal-level agent inputs so switching to a remote/VM/WSL target never retains or submits `pelago-direct`. */
export function filterComposerModalAgentInputsForTarget(input: {
  allowPelagoDirect: boolean
  defaultTuiAgent?: TuiAgent | 'blank' | null
  detectedAgentIds: ReadonlySet<TuiAgent> | null
  offeredAgentIds: ReadonlySet<TuiAgent> | null
  disabledTuiAgents?: readonly TuiAgent[]
  quickAgentOverride: TuiAgent | null | undefined
}): {
  defaultTuiAgent: TuiAgent | 'blank' | null | undefined
  detectedAgentIds: ReadonlySet<TuiAgent> | null
  offeredAgentIds: ReadonlySet<TuiAgent> | null
  disabledTuiAgents: TuiAgent[] | undefined
  quickAgentOverride: TuiAgent | null | undefined
} {
  if (input.allowPelagoDirect) {
    return {
      defaultTuiAgent: input.defaultTuiAgent,
      detectedAgentIds: input.detectedAgentIds,
      offeredAgentIds: input.offeredAgentIds,
      disabledTuiAgents: input.disabledTuiAgents ? [...input.disabledTuiAgents] : undefined,
      quickAgentOverride: input.quickAgentOverride
    }
  }
  const disabled = new Set<TuiAgent>(input.disabledTuiAgents ?? [])
  disabled.add('pelago-direct')
  return {
    defaultTuiAgent: input.defaultTuiAgent === 'pelago-direct' ? null : input.defaultTuiAgent,
    detectedAgentIds: input.detectedAgentIds
      ? new Set([...input.detectedAgentIds].filter((id) => id !== 'pelago-direct'))
      : null,
    offeredAgentIds: input.offeredAgentIds
      ? new Set([...input.offeredAgentIds].filter((id) => id !== 'pelago-direct'))
      : null,
    disabledTuiAgents: [...disabled],
    quickAgentOverride:
      input.quickAgentOverride === 'pelago-direct' ? undefined : input.quickAgentOverride
  }
}

/** Resolves the modal quick-agent selection while strictly preventing `pelago-direct` on remote/VM/WSL targets. */
export function resolveComposerModalQuickAgent(input: {
  allowPelagoDirect: boolean
  defaultTuiAgent?: TuiAgent | 'blank' | null
  detectedAgentIds: ReadonlySet<TuiAgent> | null
  offeredAgentIds: ReadonlySet<TuiAgent> | null
  disabledTuiAgents?: readonly TuiAgent[]
  quickAgentOverride: TuiAgent | null | undefined
  choicePending: (agent: TuiAgent) => boolean
}): {
  offeredAgentIds: ReadonlySet<TuiAgent> | null
  quickAgent: TuiAgent | null
  quickAgentOverride: TuiAgent | null | undefined
} {
  const filtered = filterComposerModalAgentInputsForTarget(input)
  const preferredQuickAgent = pickQuickWorkspaceAgent(
    filtered.defaultTuiAgent,
    filtered.detectedAgentIds,
    filtered.disabledTuiAgents,
    filtered.offeredAgentIds,
    input.choicePending
  )
  const resolved = resolveQuickWorkspaceAgentSelection({
    quickAgentOverride: filtered.quickAgentOverride,
    preferredQuickAgent,
    detectedAgentIds: filtered.detectedAgentIds,
    offeredAgentIds: filtered.offeredAgentIds,
    selectedChoiceUnresolved: Boolean(
      filtered.quickAgentOverride && input.choicePending(filtered.quickAgentOverride)
    ),
    disabledTuiAgents: filtered.disabledTuiAgents
  })
  const quickAgent =
    !input.allowPelagoDirect && resolved.quickAgent === 'pelago-direct' ? null : resolved.quickAgent
  const nextOverride =
    !input.allowPelagoDirect && resolved.quickAgentOverride === 'pelago-direct'
      ? undefined
      : resolved.quickAgentOverride
  return {
    offeredAgentIds: filtered.offeredAgentIds,
    quickAgent,
    quickAgentOverride: nextOverride
  }
}
