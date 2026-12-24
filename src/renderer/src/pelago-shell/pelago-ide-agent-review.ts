// Opens the combined workspace diff view cleanly (or conflict editor for a single unresolved merge conflict), falling back to Source Control when no path is available.
import { openUncommittedEntry } from '@/components/right-sidebar/source-control/listing/open-uncommitted-entry'
import { useAppStore } from '@/store/index'
import type { GitStatusEntry } from '../../../shared/git/status/git-status-types'
import { setPelagoIdeLeftOpen, setPelagoIdeLeftTab } from './pelago-ide-layout-store'

export function openPelagoIdeReviewChanges({
  worktreeId,
  worktreePath,
  gitEntries,
  placementWorkspaceId
}: {
  worktreeId: string | null
  worktreePath: string | null
  gitEntries: readonly GitStatusEntry[]
  placementWorkspaceId?: string | null
}): void {
  if (!worktreeId) {
    return
  }
  const state = useAppStore.getState()
  const placementOptions =
    placementWorkspaceId && placementWorkspaceId !== worktreeId
      ? { placementWorkspaceId }
      : undefined
  if (worktreePath && gitEntries.length > 0) {
    if (gitEntries.length === 1 && gitEntries[0].conflictStatus === 'unresolved') {
      const onlyConflict = gitEntries[0]
      const normalizedEntry: GitStatusEntry = {
        ...onlyConflict,
        path: onlyConflict.path.replaceAll('\\', '/'),
        ...(onlyConflict.oldPath ? { oldPath: onlyConflict.oldPath.replaceAll('\\', '/') } : {})
      }
      openUncommittedEntry(state, worktreeId, worktreePath, normalizedEntry, placementOptions)
      return
    }
    if (placementOptions) {
      state.openAllDiffs(worktreeId, worktreePath, undefined, undefined, undefined, placementOptions)
    } else {
      state.openAllDiffs(worktreeId, worktreePath)
    }
    if (gitEntries.length > 1) {
      setPelagoIdeLeftOpen(true)
      setPelagoIdeLeftTab('source-control')
    }
    return
  }
  setPelagoIdeLeftOpen(true)
  setPelagoIdeLeftTab('source-control')
}
