import { toast } from 'sonner'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import { normalizeRuntimePathForComparison } from '../../../../../shared/file-access/cross-platform-path'
import { getFolderWorkspaceWorktreeHostId } from '../../../../../shared/folder-workspaces/folder-workspace-worktree'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { isWorktreeRetiredByRemoval } from '../../../../../shared/worktree/removal/removal-visibility'
import { translate } from '@/i18n/i18n'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { useAppStore } from '../../../store/index'

function findExistingLocalWorkspaceForFolder(folderPath: string): string | null {
  const targetKey = normalizeRuntimePathForComparison(folderPath)
  const state = useAppStore.getState()

  const worktrees = Object.values(selectWorktreesByRepo(state) ?? {}).flat()
  for (const worktree of worktrees) {
    const isLocal = worktree.hostId === undefined || worktree.hostId === LOCAL_EXECUTION_HOST_ID
    if (!isLocal || worktree.isArchived || isWorktreeRetiredByRemoval(worktree)) {
      continue
    }
    if (normalizeRuntimePathForComparison(worktree.path) === targetKey) {
      return worktree.id
    }
  }

  for (const folder of selectFolderWorkspaces(state) ?? []) {
    if (folder.isArchived) {
      continue
    }
    if (getFolderWorkspaceWorktreeHostId(folder) !== LOCAL_EXECUTION_HOST_ID) {
      continue
    }
    if (normalizeRuntimePathForComparison(folder.folderPath) === targetKey) {
      return folderWorkspaceKey(folder.id)
    }
  }

  return null
}

async function openSingleOsRequestedFolder(folderPath: string): Promise<void> {
  const state = useAppStore.getState()
  if (state.activeView === 'settings') {
    state.closeSettingsPage()
  }

  const existingWorkspaceId = findExistingLocalWorkspaceForFolder(folderPath)
  if (existingWorkspaceId) {
    activateAndRevealWorkspace(existingWorkspaceId, {
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      showWorkspaceList: true
    })
    return
  }

  // Try registering as a local Git repository first; if it is a regular folder, open it directly
  // as a local folder workspace without prompting the non-git confirmation dialog.
  const gitResult = await window.api.repos.add({ path: folderPath, kind: 'git' })
  if ('repo' in gitResult) {
    const latest = useAppStore.getState()
    await latest.fetchRepos({ runtimeEnvironmentId: null })
    await useAppStore
      .getState()
      .fetchWorktrees(gitResult.repo.id, { executionHostId: LOCAL_EXECUTION_HOST_ID })
    const targetKey = normalizeRuntimePathForComparison(folderPath)
    const repoWorktrees =
      selectWorktreesByRepo(useAppStore.getState())[gitResult.repo.id]?.filter(
        (wt) =>
          (wt.hostId === undefined || wt.hostId === LOCAL_EXECUTION_HOST_ID) &&
          !wt.isArchived &&
          !isWorktreeRetiredByRemoval(wt)
      ) ?? []
    const matched =
      repoWorktrees.find((wt) => normalizeRuntimePathForComparison(wt.path) === targetKey) ??
      repoWorktrees[0]
    if (matched) {
      activateAndRevealWorkspace(matched.id, {
        executionHostId: LOCAL_EXECUTION_HOST_ID,
        showWorkspaceList: true
      })
    }
    return
  }

  if (gitResult.error.includes('Not a valid git repository')) {
    await useAppStore.getState().addNonGitFolder(folderPath, { runtimeEnvironmentId: null })
    return
  }

  throw new Error(gitResult.error)
}

/** Open OS shell folder requests (e.g. Windows Explorer "Open with Pelago") as local workspaces. */
async function openOsRequestedFolders(folderPaths: string[]): Promise<void> {
  if (!Array.isArray(folderPaths) || folderPaths.length === 0) {
    return
  }
  for (const folderPath of folderPaths) {
    if (typeof folderPath !== 'string' || !folderPath.trim()) {
      continue
    }
    try {
      await openSingleOsRequestedFolder(folderPath)
    } catch (error) {
      reportOsRequestedFolderFailure(error)
    }
  }
}

function reportOsRequestedFolderFailure(error: unknown): void {
  console.error('Failed to open folder requested by the OS:', error)
  toast.error(
    translate('pelago.osFolderOpen.failed', 'Failed to open the folder in Pelago.'),
    error instanceof Error && error.message ? { description: error.message } : undefined
  )
}

export function registerOsFolderOpenBridge(unsubs: (() => void)[]): void {
  // Startup restoration replaces workspace selection; keep OS requests in main until it finishes.
  if (!useAppStore.getState().workspaceSessionReady) {
    const unsubscribe = useAppStore.subscribe((state) => {
      if (state.workspaceSessionReady) {
        unsubscribe()
        registerOsFolderOpenBridge(unsubs)
      }
    })
    unsubs.push(unsubscribe)
    return
  }

  const unsubscribe = window.api.ui.onOpenFolders?.((folderPaths) => {
    void openOsRequestedFolders(folderPaths).catch(reportOsRequestedFolderFailure)
  })
  if (unsubscribe) {
    unsubs.push(unsubscribe)
  }

  // Drain any cold-start Explorer "Open with Pelago" folder queued before renderer mounted.
  const pending = window.api.ui.consumePendingFolderOpens?.()
  if (pending && typeof pending.then === 'function') {
    void pending.then(openOsRequestedFolders).catch(reportOsRequestedFolderFailure)
  }
}
