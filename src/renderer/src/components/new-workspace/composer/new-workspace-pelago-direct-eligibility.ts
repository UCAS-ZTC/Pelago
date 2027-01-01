// Pure eligibility guard keeping `pelago-direct` out of remote SSH, Runtime VM, and WSL workspace creation targets.
import type { AgentComboboxSurfaceRows } from '@/components/agent/agent-combobox-surface-items'
import type { AgentCatalogEntry } from '@/lib/agent-catalog/agent-catalog'
import type { ProjectHostSetupOption } from '@/lib/workspace/creation/project-host-setup-options'
import {
  filterVisiblePelagoAgents,
  isExternalAgentVisibleInPelago
} from '../../../../../shared/agent-launch/catalog/pelago-external-agent-policy'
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

/** Filters modal-level agent inputs so switching to a remote/VM/WSL target or zero-CLI mode never retains or submits disallowed agents. */
export function filterComposerModalAgentInputsForTarget(input: {
  allowPelagoDirect: boolean
  defaultTuiAgent?: TuiAgent | 'blank' | null
  detectedAgentIds: ReadonlySet<TuiAgent> | null
  offeredAgentIds: ReadonlySet<TuiAgent> | null
  disabledTuiAgents?: readonly TuiAgent[]
  pelagoEnabledExternalAgents?: readonly TuiAgent[] | null
  quickAgentOverride: TuiAgent | null | undefined
}): {
  defaultTuiAgent: TuiAgent | 'blank' | null | undefined
  detectedAgentIds: ReadonlySet<TuiAgent> | null
  offeredAgentIds: ReadonlySet<TuiAgent> | null
  disabledTuiAgents: TuiAgent[] | undefined
  quickAgentOverride: TuiAgent | null | undefined
} {
  const disabled = new Set<TuiAgent>(input.disabledTuiAgents ?? [])
  if (!input.allowPelagoDirect) {
    disabled.add('pelago-direct')
  }
  const hasExternalPolicy =
    input.pelagoEnabledExternalAgents !== undefined && input.pelagoEnabledExternalAgents !== null
  const isAllowed = (agent: TuiAgent): boolean => {
    if (!input.allowPelagoDirect && agent === 'pelago-direct') {
      return false
    }
    if (disabled.has(agent)) {
      return false
    }
    if (!hasExternalPolicy) {
      return true
    }
    return isExternalAgentVisibleInPelago(agent, {
      disabledTuiAgents: [...disabled],
      pelagoEnabledExternalAgents: input.pelagoEnabledExternalAgents!
    })
  }
  const filteredDetected = input.detectedAgentIds
    ? new Set([...input.detectedAgentIds].filter(isAllowed))
    : null
  const filteredOffered = input.offeredAgentIds
    ? new Set([...input.offeredAgentIds].filter(isAllowed))
    : null
  if (filteredOffered && input.allowPelagoDirect && !disabled.has('pelago-direct')) {
    filteredOffered.add('pelago-direct')
  }
  const defaultTuiAgent =
    !input.allowPelagoDirect && input.defaultTuiAgent === 'pelago-direct'
      ? null
      : input.defaultTuiAgent &&
          input.defaultTuiAgent !== 'blank' &&
          hasExternalPolicy &&
          !isAllowed(input.defaultTuiAgent)
        ? null
        : input.defaultTuiAgent
  const quickAgentOverride =
    input.quickAgentOverride && !isAllowed(input.quickAgentOverride)
      ? undefined
      : input.quickAgentOverride
  return {
    defaultTuiAgent,
    detectedAgentIds: filteredDetected,
    offeredAgentIds: filteredOffered,
    disabledTuiAgents: input.allowPelagoDirect
      ? input.disabledTuiAgents
        ? [...input.disabledTuiAgents]
        : undefined
      : [...disabled],
    quickAgentOverride
  }
}

/** Resolves the modal quick-agent selection while strictly preventing disallowed external CLIs and `pelago-direct` on remote/VM/WSL targets. */
export function resolveComposerModalQuickAgent(input: {
  allowPelagoDirect: boolean
  defaultTuiAgent?: TuiAgent | 'blank' | null
  detectedAgentIds: ReadonlySet<TuiAgent> | null
  offeredAgentIds: ReadonlySet<TuiAgent> | null
  disabledTuiAgents?: readonly TuiAgent[]
  /** Inherited or host disabled list guiding auto-pick when user has not chosen an explicit override. */
  preferredDisabledTuiAgents?: readonly TuiAgent[]
  /** Host-owned disabled list applied to explicit user overrides (empty when preferences are inherited). */
  overrideDisabledTuiAgents?: readonly TuiAgent[]
  pelagoEnabledExternalAgents?: readonly TuiAgent[] | null
  quickAgentOverride: TuiAgent | null | undefined
  choicePending: (agent: TuiAgent) => boolean
}): {
  offeredAgentIds: ReadonlySet<TuiAgent> | null
  quickAgent: TuiAgent | null
  quickAgentOverride: TuiAgent | null | undefined
} {
  const overrideDisabled = input.overrideDisabledTuiAgents ?? input.disabledTuiAgents
  const preferredDisabled = input.preferredDisabledTuiAgents ?? input.disabledTuiAgents
  const filtered = filterComposerModalAgentInputsForTarget({
    ...input,
    disabledTuiAgents: overrideDisabled
  })
  const preferredDisabledList = input.allowPelagoDirect
    ? preferredDisabled
      ? [...preferredDisabled]
      : undefined
    : [...new Set<TuiAgent>([...(preferredDisabled ?? []), 'pelago-direct'])]
  const overrideDisabledSet = new Set<TuiAgent>(filtered.disabledTuiAgents ?? [])
  const preferredDisabledSet = new Set<TuiAgent>(preferredDisabledList ?? [])
  const hasExternalPolicy =
    input.pelagoEnabledExternalAgents !== undefined && input.pelagoEnabledExternalAgents !== null
  const directUsable = input.allowPelagoDirect && !preferredDisabledSet.has('pelago-direct')
  const preferredQuickAgent = pickQuickWorkspaceAgent(
    filtered.defaultTuiAgent,
    filtered.detectedAgentIds,
    preferredDisabledList,
    filtered.offeredAgentIds,
    (agent) => (agent === 'pelago-direct' && directUsable) || input.choicePending(agent),
    input.pelagoEnabledExternalAgents
  )
  const resolved = resolveQuickWorkspaceAgentSelection({
    quickAgentOverride: filtered.quickAgentOverride,
    preferredQuickAgent,
    detectedAgentIds: filtered.detectedAgentIds,
    offeredAgentIds: filtered.offeredAgentIds,
    selectedChoiceUnresolved: Boolean(
      filtered.quickAgentOverride && input.choicePending(filtered.quickAgentOverride)
    ),
    disabledTuiAgents: filtered.disabledTuiAgents,
    enabledExternalAgents: input.pelagoEnabledExternalAgents
  })
  const isBlocked = (agent: TuiAgent | null | undefined): boolean =>
    Boolean(
      agent &&
        ((!input.allowPelagoDirect && agent === 'pelago-direct') ||
          (hasExternalPolicy &&
            !isExternalAgentVisibleInPelago(agent, {
              disabledTuiAgents: [...overrideDisabledSet],
              pelagoEnabledExternalAgents: input.pelagoEnabledExternalAgents!
            })))
    )
  const quickAgent = isBlocked(resolved.quickAgent) ? null : resolved.quickAgent
  const nextOverride = isBlocked(resolved.quickAgentOverride)
    ? undefined
    : resolved.quickAgentOverride
  return {
    offeredAgentIds: filtered.offeredAgentIds,
    quickAgent,
    quickAgentOverride: nextOverride
  }
}
