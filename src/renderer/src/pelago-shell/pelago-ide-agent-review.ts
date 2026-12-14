// Opens the first non-deleted changed file (preserving staged renames and conflicts) and reveals Source Control when multiple files changed.
import { openUncommittedEntry } from '@/components/right-sidebar/source-control/listing/open-uncommitted-entry'
import { useAppStore } from '@/store/index'
import type { GitStatusEntry } from '../../../shared/git/status/git-status-types'
import { setPelagoIdeLeftOpen, setPelagoIdeLeftTab } from './pelago-ide-layout-store'

export function openPelagoIdeReviewChanges({
  worktreeId,
  worktreePath,
  gitEntries
}: {
  worktreeId: string | null
  worktreePath: string | null
  gitEntries: readonly GitStatusEntry[]
}): void {
  if (!worktreeId) {
    return
  }
  const firstChanged = gitEntries.find((entry) => entry.status !== 'deleted')
  if (firstChanged && worktreePath) {
    const normalizedEntry: GitStatusEntry = {
      ...firstChanged,
      path: firstChanged.path.replaceAll('\\', '/'),
      ...(firstChanged.oldPath ? { oldPath: firstChanged.oldPath.replaceAll('\\', '/') } : {})
    }
    openUncommittedEntry(useAppStore.getState(), worktreeId, worktreePath, normalizedEntry)
    if (gitEntries.length > 1) {
      setPelagoIdeLeftOpen(true)
      setPelagoIdeLeftTab('source-control')
    }
    return
  }
  setPelagoIdeLeftOpen(true)
  setPelagoIdeLeftTab('source-control')
}
