import { acquireAgentLaunchChoices } from '../inventory/host-chat-program-acquisition'
import { agentTabActionId } from '../../../../../../shared/keybindings/definitions'
import type {
  AgentTabActionId,
  KeybindingOverrides
} from '../../../../../../shared/keybindings/types'
import { ALL_TUI_AGENTS } from '../../../../../../shared/agent-launch/catalog/tui-agent-display-names'
import {
  normalizeDisabledTuiAgents,
  pickTuiAgent
} from '../../../../../../shared/agent-launch/catalog/tui-agent-selection'
import type { TuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent'
import type { Worktree } from '../../../../../../shared/worktree/types'
import type { AppState } from '@/store/types'
import { loadDetectedAgentsForWorktree } from '@/lib/agent-session/launch/inventory/agent-detection-target-inventory'
import {
  buildAgentLaunchRouteInput,
  type AgentLaunchRouteStore,
  type ProspectiveWorkspace,
  worktreeLaunchWorkspace
} from '@/lib/agent-session/launch/routing/agent-launch-route-input'
import { findFirstIndexedWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner-index'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import { parseWslUncPath } from '../../../../../../shared/file-access/wsl-paths'
import { agentChoiceMayOpenAsChat } from '@/lib/agent-session/launch/inventory/host-chat-program'
import {
  ensureAgentLaunchPreferences,
  readAgentLaunchPreferencesForWorktree
} from '@/runtime/agent-launch-settings/use-host-agent-launch-preferences'

export type BoundAgentTabAction = {
  agent: TuiAgent
  actionId: AgentTabActionId
}

/** Offer user-bound per-agent chords only for enabled agents; these actions have no default bindings, and disabled agents leave old bindings inert. */
export function listBoundAgentTabActions(
  keybindings: KeybindingOverrides | undefined,
  disabledTuiAgents: readonly TuiAgent[] | null | undefined
): BoundAgentTabAction[] {
  if (!keybindings) {
    return []
  }
  const disabled = new Set(normalizeDisabledTuiAgents(disabledTuiAgents))
  const bound: BoundAgentTabAction[] = []
  for (const agent of ALL_TUI_AGENTS) {
    if (disabled.has(agent)) {
      continue
    }
    const actionId = agentTabActionId(agent)
    if ((keybindings[actionId] ?? []).length > 0) {
      bound.push({ agent, actionId })
    }
  }
  return bound
}

function isLocalNativeWorkspaceForDirect(
  store: AgentLaunchRouteStore,
  workspace: ProspectiveWorkspace
): boolean {
  const route = buildAgentLaunchRouteInput(store, { agent: 'pelago-direct', workspace })
  if (
    route.executionHostId !== LOCAL_EXECUTION_HOST_ID ||
    route.projectExecutionKind === 'ssh' ||
    route.projectRuntime?.status === 'repair-required' ||
    route.projectRuntime?.runtime.kind === 'wsl'
  ) {
    return false
  }
  const worktreePath = workspace.worktreeId
    ? findFirstIndexedWorktree<Worktree>(selectWorktreesByRepo(store) ?? {}, workspace.worktreeId)
        ?.path
    : undefined
  const repoPath =
    !worktreePath && workspace.repoId
      ? store.repos?.find((entry) => entry.id === workspace.repoId)?.path
      : undefined
  const candidatePath = worktreePath ?? repoPath
  return !(candidatePath && parseWslUncPath(candidatePath))
}

/** Use the enabled/detected or chat-capable default, then auto-pick; blank applies only to workspace creation, so explicit agent chords still launch. */
export function resolveDefaultAgentForNewTab(args: {
  defaultTuiAgent: TuiAgent | 'blank' | null | undefined
  detectedAgentIds: readonly TuiAgent[] | null | undefined
  disabledTuiAgents: readonly TuiAgent[] | null | undefined
  pelagoEnabledExternalAgents?: readonly TuiAgent[] | null
  chatIn?: { store: AgentLaunchRouteStore; worktreeId: string }
}): TuiAgent | null {
  const { chatIn } = args
  return resolveDefaultAgentForWorkspace({
    ...args,
    defaultTuiAgent: args.defaultTuiAgent === 'blank' ? null : args.defaultTuiAgent,
    chatIn: chatIn && { store: chatIn.store, workspace: worktreeLaunchWorkspace(chatIn.worktreeId) }
  })
}

/** Workspace creation honors blank; a usable preferred chat need not have a detected CLI. */
export function resolveDefaultAgentForWorkspace(args: {
  defaultTuiAgent: TuiAgent | 'blank' | null | undefined
  detectedAgentIds: readonly TuiAgent[] | null | undefined
  disabledTuiAgents: readonly TuiAgent[] | null | undefined
  pelagoEnabledExternalAgents?: readonly TuiAgent[] | null
  chatIn?: { store: AgentLaunchRouteStore; workspace: ProspectiveWorkspace }
}): TuiAgent | null {
  const { chatIn } = args
  const isLocalNative = chatIn ? isLocalNativeWorkspaceForDirect(chatIn.store, chatIn.workspace) : false
  const chosenUsable = (agent: TuiAgent): boolean => {
    if (!chatIn) {
      return false
    }
    if (agent === 'pelago-direct' && !isLocalNative) {
      return false
    }
    return agentChoiceMayOpenAsChat(
      chatIn.store,
      agent,
      chatIn.workspace,
      args.detectedAgentIds ?? null
    )
  }
  const settingsExternal = (
    chatIn?.store.settings as { pelagoEnabledExternalAgents?: readonly TuiAgent[] } | null | undefined
  )?.pelagoEnabledExternalAgents
  const enabledExternalAgents =
    args.pelagoEnabledExternalAgents !== undefined
      ? args.pelagoEnabledExternalAgents
      : settingsExternal
  return pickTuiAgent(
    args.defaultTuiAgent,
    args.detectedAgentIds ?? [],
    args.disabledTuiAgents,
    chosenUsable,
    enabledExternalAgents
  )
}

export async function resolveDefaultAgentForWorktreeNewTab(
  getState: () => AppState,
  worktreeId: string
): Promise<TuiAgent | null> {
  const { detected: detectedAgentIds } = await acquireAgentLaunchChoices(
    worktreeLaunchWorkspace(worktreeId),
    () => loadDetectedAgentsForWorktree(getState(), worktreeId)
  )
  // Why: preferences may change while the host answers; pick with the current ones.
  const state = getState()
  return resolveDefaultAgentForNewTab({
    ...readAgentLaunchPreferencesForWorktree(state, worktreeId),
    detectedAgentIds,
    chatIn: { store: state, worktreeId }
  })
}

/** Workspace completion honors Blank and resolves against the captured workspace copy. */
export async function resolveDefaultAgentForWorktree(
  getState: () => AppState,
  worktreeId: string
): Promise<TuiAgent | null> {
  const workspace = worktreeLaunchWorkspace(worktreeId)
  const [{ detected: detectedAgentIds }, preferences] = await Promise.all([
    acquireAgentLaunchChoices(
      workspace,
      () => loadDetectedAgentsForWorktree(getState(), worktreeId),
      undefined,
      false,
      getState
    ),
    ensureAgentLaunchPreferences(getState(), workspace)
  ])
  return resolveDefaultAgentForWorkspace({
    ...preferences,
    detectedAgentIds,
    chatIn: { store: getState(), workspace }
  })
}
