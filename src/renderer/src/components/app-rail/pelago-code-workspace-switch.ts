// Host-qualified Code workspace switching from the AppRail (exiting Bot/Group chats cleanly with folder-workspace support).
import { findBotByWorkspace } from '@/components/bots/bot-workspace'
import { readBots, readBotsEnabled } from '@/lib/bot-catalog'
import { readBotGroups } from '@/lib/bot-group-catalog-snapshot'
import { activateWorktreeFromSidebar } from '@/lib/workspace/activation/sidebar-worktree-activation'
import { useAppStore } from '@/store/index'
import { repoMatchesHostIdentity } from '@/store/repos/repo-host-identity'
import { findKnownWorktreeById } from '@/store/slices/worktrees/listing/detected-worktree-meta'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import type { AppState } from '@/store/types'
import { botOfHomeWorkspace } from '../../../../shared/bots/bot-homes'
import {
  getWorktreeExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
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

/** Resolves the execution host owning a workspace ID when store state did not carry an explicit host. */
export function resolveWorkspaceExecutionHostId(
  worktreeId: string,
  explicitHostId: ExecutionHostId | null
): ExecutionHostId | null {
  if (explicitHostId) {
    return explicitHostId
  }
  const state = useAppStore.getState()
  const parsed = parseWorkspaceKey(worktreeId)
  if (parsed?.type === 'folder') {
    const bot = findBotByWorkspace(readBots(), worktreeId)
    if (bot) {
      return bot.hostId
    }
    const group = botOfHomeWorkspace(readBotGroups(), worktreeId)
    if (group) {
      return group.hostId
    }
    const folder = selectFolderWorkspaces(state).find((f) => f.id === parsed.folderWorkspaceId)
    return folder ? getFolderWorkspaceHostId(folder, state.projectGroups ?? []) : null
  }
  const wt = findKnownWorktreeById(state, worktreeId)
  if (!wt) {
    return null
  }
  const wtHost = wt.hostId ?? LOCAL_EXECUTION_HOST_ID
  const repo = state.repos.find((r) => repoMatchesHostIdentity(r, wt.repoId, wtHost))
  return getWorktreeExecutionHostId(wt, repo)
}

/** Verifies a Git worktree or folder workspace still exists, is active (not archived/retired/hidden), and matches its host. */
export function isWorkspaceActiveOnHost(
  worktreeId: string,
  hostId: ExecutionHostId | null
): boolean {
  const state = useAppStore.getState()
  const parsed = parseWorkspaceKey(worktreeId)
  if (parsed?.type === 'folder') {
    const projectGroups = state.projectGroups ?? []
    return selectFolderWorkspaces(state).some(
      (folder) =>
        folder.id === parsed.folderWorkspaceId &&
        !folder.isArchived &&
        !folder.orcadRetained &&
        (!hostId || getFolderWorkspaceHostId(folder, projectGroups) === hostId)
    )
  }
  const wt = findKnownWorktreeById(state, worktreeId, hostId ?? undefined)
  if (!wt || wt.isArchived || isWorktreeRetiredByRemoval(wt)) {
    return false
  }
  const wtHost = wt.hostId ?? LOCAL_EXECUTION_HOST_ID
  const repo = state.repos.find((r) => repoMatchesHostIdentity(r, wt.repoId, wtHost))
  return repo !== undefined && !isRepoHidden(repo)
}

/**
 * Click handler for the Code rail pillar: leaves Bot/Group workspaces cleanly regardless of activeView,
 * selects the first live Code worktree or renderable non-bot Folder workspace, or shows the empty Code state.
 */
export async function openCodeWorkspaceFromRail(
  store: RailNavigationStore,
  options?: { ensureOpen?: boolean; preferProjectRepo?: boolean }
): Promise<void> {
  const state = store.getState()
  const onBotWorkspace = isBotOrGroupHomeWorkspace(
    state.activeWorktreeId,
    state.activeWorkspaceExecutionHostId
  )
  const activeWorktree = state.activeWorktreeId
    ? findKnownWorktreeById(
        state,
        state.activeWorktreeId,
        state.activeWorkspaceExecutionHostId ?? undefined
      )
    : null
  const activeRepo = activeWorktree
    ? state.repos.find((r) =>
        repoMatchesHostIdentity(
          r,
          activeWorktree.repoId,
          activeWorktree.hostId ?? LOCAL_EXECUTION_HOST_ID
        )
      )
    : null
  const onDefaultHomeRepo = activeRepo?.displayName === '~'
  const hasRealProjectWorktree =
    options?.preferProjectRepo === true &&
    state.allWorktrees().some((wt) => {
      if (wt.isArchived || isWorktreeRetiredByRemoval(wt)) {
        return false
      }
      const wtHost = wt.hostId ?? LOCAL_EXECUTION_HOST_ID
      const repo = state.repos.find((r) => repoMatchesHostIdentity(r, wt.repoId, wtHost))
      return repo !== undefined && !isRepoHidden(repo) && repo.displayName !== '~'
    })
  const hasValidCodeWorkspace =
    state.activeWorktreeId !== null &&
    !onBotWorkspace &&
    !(onDefaultHomeRepo && hasRealProjectWorktree) &&
    isWorkspaceActiveOnHost(state.activeWorktreeId, state.activeWorkspaceExecutionHostId)
  if (hasValidCodeWorkspace) {
    if (options?.ensureOpen) {
      returnToTerminalView(store)
      const next = store.getState()
      next.setSidebarBody('workspaces')
      if (!next.sidebarOpen) {
        next.setSidebarOpen(true)
      }
      return
    }
    activateListRailItem(store, 'workspaces')
    return
  }

  returnToTerminalView(store)
  const nextState = store.getState()
  nextState.setSidebarBody('workspaces')
  if (!nextState.sidebarOpen) {
    nextState.setSidebarOpen(true)
  }

  const liveWorktrees = nextState.allWorktrees().filter((wt) => {
    if (wt.isArchived || isWorktreeRetiredByRemoval(wt)) {
      return false
    }
    const wtHost = wt.hostId ?? LOCAL_EXECUTION_HOST_ID
    const repo = nextState.repos.find((r) => repoMatchesHostIdentity(r, wt.repoId, wtHost))
    return repo !== undefined && !isRepoHidden(repo)
  })
  const projectWorktree = liveWorktrees.find((wt) => {
    const wtHost = wt.hostId ?? LOCAL_EXECUTION_HOST_ID
    const repo = nextState.repos.find((r) => repoMatchesHostIdentity(r, wt.repoId, wtHost))
    return repo !== undefined && repo.displayName !== '~'
  })
  if (projectWorktree) {
    const wtHost = projectWorktree.hostId ?? LOCAL_EXECUTION_HOST_ID
    const repo = nextState.repos.find((r) =>
      repoMatchesHostIdentity(r, projectWorktree.repoId, wtHost)
    )
    await activateWorktreeFromSidebar(
      projectWorktree.id,
      getWorktreeExecutionHostId(projectWorktree, repo)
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
    await activateWorktreeFromSidebar(wsKey, hostId)
    return
  }

  const fallbackHomeWorktree = liveWorktrees[0]
  if (fallbackHomeWorktree) {
    const wtHost = fallbackHomeWorktree.hostId ?? LOCAL_EXECUTION_HOST_ID
    const repo = nextState.repos.find((r) =>
      repoMatchesHostIdentity(r, fallbackHomeWorktree.repoId, wtHost)
    )
    await activateWorktreeFromSidebar(
      fallbackHomeWorktree.id,
      getWorktreeExecutionHostId(fallbackHomeWorktree, repo)
    )
    return
  }

  nextState.setActiveWorktree(null)
  nextState.setSidebarOpen(true)
}
