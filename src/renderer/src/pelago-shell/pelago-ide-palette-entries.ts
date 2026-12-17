// Indexes Engineering Mode's dedicated open editor files into the Cmd+K / Cmd+J tab search list.
import { getEditorDisplayLabel } from '@/components/editor/panel/header/editor-labels'
import {
  getUnifiedTabPaletteExecutionHostId,
  hasOpenFileExecutionHostEvidence,
  isOpenFileOwnedByWorktree
} from '@/lib/workspace/ownership/unified-tab-host-ownership'
import type { WorkspaceTabBuildScope } from '@/lib/workspace/search/tabs/workspace-tab-palette-build-scope'
import type {
  BuildSearchableWorkspaceTabsOptions,
  SearchableWorkspaceTab,
  WorkspaceTabContentType
} from '@/lib/workspace/search/tabs/workspace-tab-search-types'
import { editorTabContentTypeForMode } from '@/store/slices/editor/tabs/editor-tab-content-type'
import type { Tab } from '../../../shared/workspace-layout/tab-groups/tab-types'
import type { Worktree } from '../../../shared/worktree/types'
import { isPelagoIdeDedicatedEditorActive } from './pelago-ide-layout-store'

export function appendDedicatedIdeOpenFileEntries(args: {
  worktree: Worktree
  options: BuildSearchableWorkspaceTabsOptions
  scope: WorkspaceTabBuildScope
  repoName: string
  worktreeName: string
  branch: string
  worktreeSortIndex: number
  isCurrentWorktree: boolean
  seenEditorFileIds: ReadonlySet<string>
  seenTabIdentities: Set<string>
  entries: SearchableWorkspaceTab[]
}): void {
  const {
    worktree,
    options,
    scope,
    repoName,
    worktreeName,
    branch,
    worktreeSortIndex,
    isCurrentWorktree,
    seenEditorFileIds,
    seenTabIdentities,
    entries
  } = args
  if (!isPelagoIdeDedicatedEditorActive(worktree.id)) {
    return
  }
  const groups = options.groupsByWorktree[worktree.id] ?? []
  const fallbackGroupId =
    options.activeGroupIdByWorktree[worktree.id] ?? groups[0]?.id ?? worktree.id
  const activeIdeFileId = options.activeFileIdByWorktree[worktree.id] ?? options.activeFileId
  let sortOrder = entries.length
  for (const file of options.openFiles) {
    if (file.worktreeId !== worktree.id || seenEditorFileIds.has(file.id)) {
      continue
    }
    const requiresOwnershipCheck =
      hasOpenFileExecutionHostEvidence(file) || scope.ambiguousWorktreeIds.has(worktree.id)
    if (requiresOwnershipCheck && !isOpenFileOwnedByWorktree(file, worktree)) {
      continue
    }
    const title = getEditorDisplayLabel(file)
    const contentType = editorTabContentTypeForMode(file.mode) as WorkspaceTabContentType
    const syntheticTab: Tab & { contentType: WorkspaceTabContentType } = {
      id: file.id,
      entityId: file.id,
      worktreeId: worktree.id,
      groupId: fallbackGroupId,
      contentType,
      label: title,
      customLabel: null,
      color: null,
      isPreview: file.isPreview === true,
      isPinned: false,
      sortOrder: sortOrder++,
      createdAt: 0
    }
    const tabIdentity = JSON.stringify([
      getUnifiedTabPaletteExecutionHostId(syntheticTab, worktree) ?? null,
      syntheticTab.id
    ])
    if (seenTabIdentities.has(tabIdentity)) {
      continue
    }
    seenTabIdentities.add(tabIdentity)
    entries.push({
      tab: syntheticTab,
      worktree,
      repoName,
      worktreeSortIndex,
      groupSortIndex: 0,
      tabSortIndex: syntheticTab.sortOrder,
      title,
      secondaryText: file.relativePath,
      titleSearchText: title,
      secondarySearchTexts: [file.relativePath, file.filePath],
      document: scope.documentFor(tabIdentity, {
        id: syntheticTab.id,
        title,
        secondaryTexts: [file.relativePath],
        containerSecondaryTexts: [file.filePath],
        worktreeName,
        branch,
        repoName
      }),
      agentMetadata: [],
      occupantAgent: null,
      isCurrentTab: isCurrentWorktree && activeIdeFileId === file.id,
      isCurrentWorktree
    })
  }
}
