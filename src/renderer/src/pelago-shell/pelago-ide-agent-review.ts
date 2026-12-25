// Opens the combined workspace diff view cleanly (Git or non-Git folder snapshot), falling back to Source Control when no path is available.
import { openUncommittedEntry } from '@/components/right-sidebar/source-control/listing/open-uncommitted-entry'
import { joinPath } from '@/lib/path'
import { runtimeEnvironmentIdOrLocalUnlessTwin } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { getFolderSnapshotStatusDiff } from '@/runtime/filesystem/folder-snapshot-client'
import { useAppStore } from '@/store/index'
import { buildDiffEditorFileId } from '@/store/slices/editor/file-ids/editor-file-ids'
import { detectLanguage } from '../../../shared/editor-language/editor-language-detect'
import type { DiffSource } from '../../../shared/editor/views/editor-tab-view-types'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { GitStatusEntry } from '../../../shared/git/status/git-status-types'
import { setPelagoIdeLeftOpen, setPelagoIdeLeftTab } from './pelago-ide-layout-store'

export type FolderSnapshotReviewEntry = {
  path: string
  status: string
  sensitive?: boolean
  addedLines?: number
  removedLines?: number
}

export function openFolderSnapshotFileDiffTab(args: {
  worktreeId: string
  worktreePath: string
  entry: FolderSnapshotReviewEntry
  placementWorkspaceId?: string | null
  preview?: boolean
}): void {
  const state = useAppStore.getState()
  const normalizedPath = args.entry.path.replaceAll('\\', '/').replace(/^\/+/, '')
  if (!normalizedPath) {
    return
  }
  const runtimeEnvironmentId = runtimeEnvironmentIdOrLocalUnlessTwin(state, args.worktreeId)
  const diffSource: DiffSource =
    args.entry.status === 'deleted' || args.entry.sensitive ? 'branch' : 'unstaged'
  // Isolate non-Git snapshot diff tabs on a dedicated diff id + readOnly so they never collide with open edit buffers or Markdown preview tabs.
  const diffTabId = buildDiffEditorFileId(
    args.worktreeId,
    diffSource,
    normalizedPath,
    runtimeEnvironmentId
  )
  const placementOptions =
    args.placementWorkspaceId && args.placementWorkspaceId !== args.worktreeId
      ? { placementWorkspaceId: args.placementWorkspaceId }
      : {}
  state.openFile(
    {
      filePath: joinPath(args.worktreePath, normalizedPath),
      relativePath: normalizedPath,
      worktreeId: args.worktreeId,
      ...(runtimeEnvironmentId ? { runtimeEnvironmentId } : {}),
      language: detectLanguage(normalizedPath),
      mode: 'diff',
      diffSource,
      readOnly: true
    },
    { preview: args.preview ?? true, reopenId: diffTabId, ...placementOptions }
  )
}

function openFolderSnapshotDiffTabs(args: {
  worktreeId: string
  worktreePath: string
  entries: readonly FolderSnapshotReviewEntry[]
  placementWorkspaceId?: string | null
}): void {
  const toOpen = args.entries.slice(0, 5)
  for (let i = toOpen.length - 1; i >= 0; i -= 1) {
    const entry = toOpen[i]
    if (!entry) {
      continue
    }
    openFolderSnapshotFileDiffTab({
      worktreeId: args.worktreeId,
      worktreePath: args.worktreePath,
      entry,
      placementWorkspaceId: args.placementWorkspaceId,
      preview: toOpen.length === 1
    })
  }
  setPelagoIdeLeftOpen(true)
  setPelagoIdeLeftTab('source-control')
}

export function openPelagoIdeReviewChanges({
  worktreeId,
  worktreePath,
  gitEntries,
  placementWorkspaceId,
  isGitWorkspace = true,
  hostId,
  folderSnapshotEntries
}: {
  worktreeId: string | null
  worktreePath: string | null
  gitEntries: readonly GitStatusEntry[]
  placementWorkspaceId?: string | null
  isGitWorkspace?: boolean
  hostId?: ExecutionHostId
  folderSnapshotEntries?: readonly FolderSnapshotReviewEntry[]
}): void {
  if (!worktreeId) {
    return
  }
  if (!isGitWorkspace) {
    if (worktreePath && folderSnapshotEntries && folderSnapshotEntries.length > 0) {
      openFolderSnapshotDiffTabs({
        worktreeId,
        worktreePath,
        entries: folderSnapshotEntries,
        placementWorkspaceId
      })
      return
    }
    if (worktreePath) {
      void getFolderSnapshotStatusDiff({
        workspaceId: worktreeId,
        sourceDir: worktreePath,
        ...(hostId ? { executionHostId: hostId } : {})
      })
        .then((snap) => {
          if (snap.summary.available && snap.changes.length > 0) {
            openFolderSnapshotDiffTabs({
              worktreeId,
              worktreePath,
              entries: snap.changes,
              placementWorkspaceId
            })
            return
          }
          setPelagoIdeLeftOpen(true)
          setPelagoIdeLeftTab('source-control')
        })
        .catch(() => {
          setPelagoIdeLeftOpen(true)
          setPelagoIdeLeftTab('source-control')
        })
      return
    }
    setPelagoIdeLeftOpen(true)
    setPelagoIdeLeftTab('source-control')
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
