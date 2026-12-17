import { toast } from 'sonner'
import { useAppStore } from '@/store/index'
import { translate } from '@/i18n/i18n'
import { resolveWorktreeDisplayName } from '@/lib/workspace/display/worktree-default-display-name'
import { workspaceNavigationToastAction } from '@/lib/workspace/activation/workspace-navigation-toast-action'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { resolveOwner } from '@/lib/workspace/ownership/resolve-owner'
import type { WorktreeOperationRouteState } from '@/lib/workspace/ownership/worktree-operation-route'
import type { TuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent'
import { authorityKey } from '../../../../../../shared/execution-host/host-authority'

/** Folder-nested Git repos run Pelago Direct as a structured chat in-place with directory context instead of forcing a CLI terminal. */
export function resolveNestedFolderDirectLaunch(args: {
  placementWorkspaceId?: string
  inPlace?: string
  initialCwd?: string
  agent: TuiAgent
  prompt: string
}): { isNestedFolderDirect: boolean; prompt: string; initialCwd?: string } {
  const isNestedFolderDirect = Boolean(args.placementWorkspaceId) && args.agent === 'pelago-direct'
  const prompt =
    isNestedFolderDirect && args.inPlace && args.initialCwd && !args.prompt.includes(args.initialCwd)
      ? `Repository directory: ${args.initialCwd}\n\n${args.prompt}`
      : args.prompt
  const initialCwd =
    (!args.placementWorkspaceId || args.inPlace) && args.initialCwd && !isNestedFolderDirect
      ? args.initialCwd
      : undefined
  return { isNestedFolderDirect, prompt, initialCwd }
}

/** Terminal content still belongs to its placement workspace; a cwd cannot move execution to another host. */
export function canLaunchSourceControlSectionAgentInPlace(
  state: WorktreeOperationRouteState,
  worktreeId: string,
  placementWorkspaceId: string
): boolean {
  const content = resolveOwner(state, { workspaceId: worktreeId })
  const placement = resolveOwner(state, { workspaceId: placementWorkspaceId })
  return (
    content.kind === 'resolved' &&
    placement.kind === 'resolved' &&
    authorityKey(content.owner) === authorityKey(placement.owner)
  )
}

export function resolveSourceControlActionLaunchGroupId(args: {
  activeGroupIdByWorktree: Readonly<Record<string, string | undefined>>
  worktreeId: string
  placementWorkspaceId?: string
  inPlace?: string
  groupId?: string | null
}): string {
  if (args.placementWorkspaceId && !args.inPlace) {
    return args.activeGroupIdByWorktree[args.worktreeId] ?? args.worktreeId
  }
  return (
    (args.inPlace ? args.activeGroupIdByWorktree[args.inPlace] : undefined) ??
    args.groupId ??
    args.placementWorkspaceId ??
    args.worktreeId
  )
}

export function persistSourceControlActionRecipeInBackground(
  save: () => void | Promise<void>
): void {
  void (async () => {
    try {
      await save()
    } catch (error) {
      console.error('onSaveAgentDefault failed', error)
      toast.error(
        translate(
          'sourceControl.actionSaveFailed',
          'Could not save this action. Try saving it again in Settings.'
        )
      )
    }
  })()
}

export function showSourceControlAgentStartedIn(
  worktreeId: string,
  executionHostId?: ExecutionHostId
): void {
  const worktree = useAppStore.getState().getKnownWorktreeById(worktreeId, executionHostId)
  const name = worktree
    ? resolveWorktreeDisplayName(worktree)
    : translate('auto.components.sidebar.WorktreeContextMenu.workspaceSection', 'Workspace')
  toast.success(
    translate('sourceControl.sectionAgentStarted', 'Started in {{value0}}', { value0: name }),
    {
      action: workspaceNavigationToastAction({ workspaceId: worktreeId, executionHostId })
    }
  )
}
