// Host-qualified Code workspace switching from the AppRail (exiting Bot/Group chats cleanly with folder-workspace support).
import { findBotByWorkspace } from '@/components/bots/bot-workspace'
import { readBots, readBotsEnabled } from '@/lib/bot-catalog'
import { readBotGroups } from '@/lib/bot-group-catalog-snapshot'
import { activateWorktreeFromSidebar } from '@/lib/workspace/activation/sidebar-worktree-activation'
import { repoMatchesHostIdentity } from '@/store/repos/repo-host-identity'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import type { AppState } from '@/store/types'
import { botOfHomeWorkspace } from '../../../../shared/bots/bot-homes'
import {
  getWorktreeExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../../shared/execution-host/execution-host'
import { getFolderWorkspaceHostId } from '../../../../shared/folder-workspaces/folder-workspace-host-id'
import { isRepoHidden } from '../../../../shared/project/catalog/hidden-projects'
import { getRenderableFolderWorkspaces } from '../../../../shared/sidebar-list/folders/folder-workspace-lanes'
import {
  folderWorkspaceKey,
  parseWorkspaceKey
} from '../../../../shared/workspace/identity/workspace-scope'
import { isWorktreeRetiredByRemoval } from '../../../../shared/worktree/removal/removal-visibility'
import {
  activateListRailItem,
  returnToTerminalView,
  type RailNavigationStore
} from './app-rail-navigation'

export function isBotOrGroupHomeWorkspace(
  workspaceId: string | null,
  hostId: AppState['activeWorkspaceExecutionHostId']
): boolean {
  if (!workspaceId || !readBotsEnabled()) {
    return false
  }
  if (parseWorkspaceKey(workspaceId)?.type !== 'folder') {
    return false
  }
  if (findBotByWorkspace(readBots(), workspaceId, hostId ?? undefined)) {
    return true
  }
  const groups = readBotGroups()
  const scoped = hostId ? groups.filter((g) => g.hostId === hostId) : groups
  return botOfHomeWorkspace(scoped, workspaceId) !== null
}

/**
 * Click handler for the Code rail pillar: leaves Bot/Group workspaces cleanly regardless of activeView,
 * selects the first live Code worktree or renderable non-bot Folder workspace, or shows the empty Code state.
 */
export function openCodeWorkspaceFromRail(store: RailNavigationStore): void {
  const state = store.getState()
  const onBotWorkspace = isBotOrGroupHomeWorkspace(
    state.activeWorktreeId,
    state.activeWorkspaceExecutionHostId
  )
  if (!onBotWorkspace) {
    activateListRailItem(store, 'workspaces')
    return
  }

  returnToTerminalView(store)
  const nextState = store.getState()
  nextState.setSidebarBody('workspaces')
  if (!nextState.sidebarOpen) {
    nextState.setSidebarOpen(true)
  }

  const candidateWorktree = nextState.allWorktrees().find((wt) => {
    if (wt.isArchived || isWorktreeRetiredByRemoval(wt)) {
      return false
    }
    const wtHost = wt.hostId ?? LOCAL_EXECUTION_HOST_ID
    const repo = nextState.repos.find((r) => repoMatchesHostIdentity(r, wt.repoId, wtHost))
    return repo !== undefined && !isRepoHidden(repo)
  })
  if (candidateWorktree) {
    const wtHost = candidateWorktree.hostId ?? LOCAL_EXECUTION_HOST_ID
    const repo = nextState.repos.find((r) =>
      repoMatchesHostIdentity(r, candidateWorktree.repoId, wtHost)
    )
    void activateWorktreeFromSidebar(
      candidateWorktree.id,
      getWorktreeExecutionHostId(candidateWorktree, repo)
    )
    return
  }

  const projectGroups = nextState.projectGroups ?? []
  const renderableFolders = getRenderableFolderWorkspaces(
    selectFolderWorkspaces(nextState),
    projectGroups
  )
  const candidateFolder = renderableFolders.find(({ folderWorkspace }) => {
    if (folderWorkspace.isArchived || folderWorkspace.orcadRetained) {
      return false
    }
    const wsKey = folderWorkspaceKey(folderWorkspace.id)
    const hostId = getFolderWorkspaceHostId(folderWorkspace, projectGroups)
    return !isBotOrGroupHomeWorkspace(wsKey, hostId)
  })
  if (candidateFolder) {
    const wsKey = folderWorkspaceKey(candidateFolder.folderWorkspace.id)
    const hostId = getFolderWorkspaceHostId(candidateFolder.folderWorkspace, projectGroups)
    void activateWorktreeFromSidebar(wsKey, hostId)
    return
  }

  nextState.setActiveWorktree(null)
  nextState.setSidebarOpen(true)
}
